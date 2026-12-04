import { query } from "../db/client.mjs";
import { loadKrMinuteBarsFromKis } from "./kis.mjs";

/*
 * 국내 분봉 되받기(2026-12-04).
 *
 * 수집기 표본은 찍은 순간만 남아서, 컴퓨터가 꺼졌거나 KIS가 죽은 시간은 빈칸이었습니다.
 * KIS가 1년 전까지 1분 봉을 NXT 프리·애프터까지 다시 주는 것을 확인해서, 다음 날
 * 아침 일봉 되받기 뒤에 전날 하루를 kr_minute_bars로 받습니다. 대상은 그날 우리가
 * 표본을 하나라도 찍은 종목(순위·감시 종목, 보통 600개 남짓)입니다 -- 전 종목은
 * 하루 2만 6천 호출이라 아침 창에 안 들어갑니다.
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 그날 표본이 하나라도 있는 국내 종목. 저녁 애프터 감시 종목도 포함합니다. */
export async function loadMinuteBarTargets(config, day) {
  const result = await query(config, `
    SELECT DISTINCT symbol
      FROM market_price_samples
     WHERE market = 'KR' AND session_date = $1::date
     ORDER BY symbol
  `, [day]);

  return result.rows.map((row) => row.symbol);
}

export async function saveKrMinuteBars(config, bars) {
  if (!config.databaseUrl || bars.length === 0) return 0;

  const columns = 9;
  let saved = 0;

  // 한 종목 하루가 700줄 안팎이라 파라미터 한도(65,535) 아래로 잘라 넣습니다.
  for (let start = 0; start < bars.length; start += 500) {
    const chunk = bars.slice(start, start + 500);
    const values = chunk.flatMap((bar) => [
      bar.symbol, bar.venue, bar.sessionDate, bar.minute, bar.open, bar.high, bar.low, bar.close, bar.volume
    ]);
    const placeholders = chunk
      .map((_, index) => `(${Array.from({ length: columns }, (__, offset) => `$${index * columns + offset + 1}`).join(", ")})`)
      .join(", ");
    const result = await query(config, `
      INSERT INTO kr_minute_bars (symbol, venue, session_date, minute, open, high, low, close, volume)
      VALUES ${placeholders}
      ON CONFLICT (symbol, venue, minute) DO UPDATE SET
        close = EXCLUDED.close,
        high = EXCLUDED.high,
        low = EXCLUDED.low,
        observed_at = now(),
        open = EXCLUDED.open,
        volume = EXCLUDED.volume
    `, values);

    saved += result.rowCount;
  }

  return saved;
}

async function loadWithRetry(config, symbol, options) {
  try {
    return await loadKrMinuteBarsFromKis(config, symbol, options);
  } catch {
    // 초당 호출 한도(EGW00201)에 한 번 걸린 것이면 잠깐 쉬고 한 번만 다시.
    await sleep(1000);

    return loadKrMinuteBarsFromKis(config, symbol, options);
  }
}

export async function collectKrMinuteBars(config, symbols, { day, log = () => {}, spacingMs = 120, venue = "UN" }) {
  let failed = 0;
  let saved = 0;

  for (const [index, symbol] of symbols.entries()) {
    try {
      let bars = await loadWithRetry(config, symbol, { day, venue });

      // NXT에 없는 종목은 통합(UN)으로 물으면 한두 줄만 옵니다(12/04 셀리드: UN 1줄,
      // J 261줄). 통합이 비면 KRX로 다시 받아 venue 'J'로 적습니다.
      if (venue === "UN" && bars.length < 100) {
        await sleep(spacingMs);

        const krx = await loadWithRetry(config, symbol, { day, venue: "J" });

        if (krx.length > bars.length) bars = krx;
      }

      saved += await saveKrMinuteBars(config, bars);
    } catch (error) {
      failed += 1;
      if (failed <= 20) log(`kis minute bars ${symbol} failed: ${error instanceof Error ? error.message : error}`);
    }

    if ((index + 1) % 100 === 0) log(`kis minute bars · ${day} · ${index + 1}/${symbols.length} · ${saved} rows · ${failed} failed`);

    await sleep(spacingMs);
  }

  return { failed, saved };
}
