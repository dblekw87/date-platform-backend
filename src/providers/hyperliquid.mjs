import { query } from "../db/client.mjs";
import { loadKospiNightFuture } from "./kis.mjs";

/**
 * 코스피200 야간선물 표본 -- 하이퍼리퀴드 표본과 같은 15분 칸에 같이 찍습니다(평일 밤만, 호출부가 시간을 거름).
 * 둘을 같은 시각에 남겨야 "토큰이 야간선물을 얼마나 따라가나"를 잴 수 있습니다.
 */
export async function sampleKospiNightFuture(config, { at = new Date() } = {}) {
  const quote = await loadKospiNightFuture(config);

  if (!quote) return { saved: 0 };

  await query(config, `
    INSERT INTO kr_night_futures (observed_at, name, price, base_price, change_rate, volume)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (observed_at) DO NOTHING`,
  [at.toISOString(), quote.name, quote.price, quote.basePrice, quote.changeRate, quote.volume]);

  return { saved: 1 };
}

/**
 * 하이퍼리퀴드 시세 표본 -- 15분마다, 주말·밤 포함.
 *
 * 주식 토큰(xyz 거래소: S&P500·코스피200·삼성·하이닉스·엔비디아 등)은 실물 장이 닫힌 주말·밤에도 거래돼서,
 * 금요일 밤부터 월요일 아침 사이 시장이 어느 쪽으로 기울었는지 보는 유일한 값입니다. 2026-12-13 실측에서 SP500
 * 토큰은 ES 선물과 1시간 수익률 상관 0.987, KR200 토큰은 주말 방향이 월요일 코스피200 시가 방향과 8주 중 7번
 * 같았습니다. 무료·무키 API(api.hyperliquid.xyz/info)이고 요청 두 번(xyz 전체, 메인의 BTC·ETH)입니다.
 *
 * 알림은 보내지 않습니다(사용자 규칙: 토큰 시세는 물을 때만). 쌓아 두는 것은 묻는 답과 측정을 위해서입니다.
 */

const endpoint = "https://api.hyperliquid.xyz/info";
const mainCoins = new Set(["BTC", "ETH"]);

async function post(body) {
  const response = await fetch(endpoint, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
    signal: AbortSignal.timeout(10_000)
  });

  if (!response.ok) throw new Error(`hyperliquid ${body.type}: HTTP ${response.status}`);

  return response.json();
}

const num = (value) => {
  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
};

function rowsFrom([meta, contexts], dex, keep = () => true) {
  return meta.universe
    .map((asset, index) => ({ asset, context: contexts[index] ?? {} }))
    .filter(({ asset }) => keep(asset.name))
    .map(({ asset, context }) => [
      asset.name.replace(/^xyz:/, ""), dex, num(context.markPx), num(context.oraclePx), num(context.prevDayPx),
      num(context.funding), num(context.openInterest), num(context.dayNtlVlm)
    ])
    .filter((row) => row[2] !== null);
}

export async function sampleHyperliquid(config, { at = new Date() } = {}) {
  const [xyz, main] = await Promise.all([
    post({ dex: "xyz", type: "metaAndAssetCtxs" }),
    post({ type: "metaAndAssetCtxs" })
  ]);
  const rows = [...rowsFrom(xyz, "xyz"), ...rowsFrom(main, "main", (name) => mainCoins.has(name))];

  if (rows.length === 0) return { saved: 0 };

  const values = rows.map((_, index) => `($1, $${index * 8 + 2}, $${index * 8 + 3}, $${index * 8 + 4}, $${index * 8 + 5}, $${index * 8 + 6}, $${index * 8 + 7}, $${index * 8 + 8}, $${index * 8 + 9})`).join(", ");

  await query(config, `
    INSERT INTO hl_token_samples (observed_at, coin, dex, mark, oracle, prev_day, funding, open_interest, day_volume)
    VALUES ${values}
    ON CONFLICT (coin, observed_at) DO NOTHING`,
  [at.toISOString(), ...rows.flat()]);

  return { saved: rows.length };
}

/**
 * 아침 브리핑용 "장 밖 시세" -- 마지막 국내 정규장 마감(15:30) 뒤로 토큰·야간선물이 얼마나 움직였나.
 *
 * 2026-12-13 사용자 승인: 07:30 클라우드 브리핑에 넣기. 클라우드는 DB 에 못 닿으니 스냅샷(board.json)
 * 키로 내보냅니다. 토큰 값은 달러라, 국내 종가 × (1 + 토큰 등락)으로 원화 가늠값을 같이 줍니다.
 * 실측(12/13): 주말 방향이 월요일 시가와 같았던 비율 KR200 7/8·삼성 8/8·하닉 7/8 -- 크기는 다를 수 있음.
 */
const offHoursCoins = [
  { coin: "KR200", label: "코스피200 토큰" },
  { coin: "SMSN", krSymbol: "005930", label: "삼성전자 토큰" },
  { coin: "SKHX", krSymbol: "000660", label: "SK하이닉스 토큰" },
  { coin: "HYUNDAI", krSymbol: "005380", label: "현대차 토큰" },
  { coin: "SP500", label: "S&P500 토큰" },
  { coin: "XYZ100", label: "나스닥100 토큰" },
  { coin: "BTC", label: "비트코인" }
];

const closeOpenCache = new Map();

export async function loadOffHoursMarks(config) {
  const { rows: [session] } = await query(config, `
    SELECT max(session_date)::text AS day FROM kr_daily_bars WHERE close > 0`);

  if (!session?.day) return null;

  const closeAt = `${session.day} 15:30:00+09`;
  const { rows } = await query(config, `
    SELECT c.coin, base.mark::float8 AS base, last.mark::float8 AS last, last.observed_at
      FROM unnest($1::text[]) AS c(coin)
      CROSS JOIN LATERAL (SELECT mark FROM hl_token_samples WHERE coin = c.coin AND observed_at <= $2::timestamptz
                           ORDER BY observed_at DESC LIMIT 1) base
      CROSS JOIN LATERAL (SELECT mark, observed_at FROM hl_token_samples WHERE coin = c.coin
                           ORDER BY observed_at DESC LIMIT 1) last`, [offHoursCoins.map((item) => item.coin), closeAt]);
  const { rows: closes } = await query(config, `
    SELECT symbol, close::float8 AS close FROM kr_daily_bars
     WHERE session_date = $1::date AND symbol = ANY($2::text[])`,
  [session.day, offHoursCoins.flatMap((item) => (item.krSymbol ? [item.krSymbol] : []))]);
  const closeBy = new Map(closes.map((row) => [row.symbol, row.close]));

  // 마감 무렵 표본이 없으면(수집기가 꺼져 있었거나 첫 주) 거래소 15분봉의 15:30 시가로 메웁니다.
  if (rows.length < offHoursCoins.length) {
    const start = new Date(closeAt).getTime();

    for (const item of offHoursCoins.filter((candidate) => !rows.some((row) => row.coin === candidate.coin))) {
      const name = item.coin === "BTC" ? "BTC" : `xyz:${item.coin}`;
      const key = `${item.coin}@${start}`;

      // 보드는 틱마다 다시 만들어지므로 한 번 받은 시가는 기억해 둡니다.
      if (!closeOpenCache.has(key)) {
        const candles = await post({ req: { coin: name, endTime: start + 15 * 60_000, interval: "15m", startTime: start }, type: "candleSnapshot" })
          .catch(() => []);

        closeOpenCache.set(key, num(candles?.[0]?.o));
      }

      const { rows: [last] } = await query(config, `
        SELECT mark::float8 AS mark, observed_at FROM hl_token_samples WHERE coin = $1 ORDER BY observed_at DESC LIMIT 1`, [item.coin]);
      const base = closeOpenCache.get(key);

      if (base && last) rows.push({ base, coin: item.coin, last: last.mark, observed_at: last.observed_at });
    }
  }

  const { rows: [night] } = await query(config, `
    SELECT observed_at, price::float8 AS price, base_price::float8 AS base, change_rate::float8 AS rate
      FROM kr_night_futures WHERE observed_at > $1::timestamptz ORDER BY observed_at DESC LIMIT 1`, [closeAt]);

  return {
    krCloseDay: session.day,
    nightFuture: night
      ? { changeRate: night.rate, dayClose: night.base, observedAt: new Date(night.observed_at).toISOString(), price: night.price }
      : null,
    tokens: offHoursCoins.flatMap((item) => {
      const row = rows.find((candidate) => candidate.coin === item.coin);

      if (!row || !(row.base > 0)) return [];

      const changeRate = Number(((row.last / row.base - 1) * 100).toFixed(2));
      const krClose = item.krSymbol ? closeBy.get(item.krSymbol) ?? null : null;

      return [{
        changeRate,
        coin: item.coin,
        krClose,
        krEstimate: krClose ? Math.round(krClose * (1 + changeRate / 100)) : null,
        label: item.label,
        observedAt: new Date(row.observed_at).toISOString()
      }];
    })
  };
}
