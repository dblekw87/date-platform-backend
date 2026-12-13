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
