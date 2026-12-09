import { readConfig } from "../src/config.mjs";
import { query } from "../src/db/client.mjs";

/**
 * 장이 닫힌 동안(주말·밤) 주식 토큰이 어디서 거래되고 있나: 마지막 정규장 종가 대비 지금 값과 그 사이 고저.
 *
 * 사용자(2026-12-09): "미국은 토큰증권이 연동되어 있다 보니 주말에도 거래가 가능", "주말에 미리
 * 가격대를 알기 위함". 물을 때만 돌리는 명령이고 저장하지 않습니다(텔레그램 금지 — chart-levels 와 같은 결).
 *
 * 소스 고른 이유(12/09 실측, 지난 주말 12/05~06 엔비디아 4시간봉 거래대금):
 *   하이퍼리퀴드 xyz 주식 무기한 선물  $3.2M~$61M / 4h, 154종목  ← 주 소스
 *   바이비트 선물(linear) NVDAUSDT     $2.6M~$43M / 4h            ← 교차 확인
 *   바이비트 현물 xStocks(NVDAX)       $5k~$210k / 4h             ← 너무 얇아 뺌
 * 키 없는 공개 시세입니다. 국내 토큰은 SMSN=삼성전자, SKHX=SK하이닉스, HYUNDAI=현대차
 * (달러 값 × 거래소 환율 xyz:KRW 이 12/09 국내 종가와 맞음). 선물이라 펀딩비만큼 현물과 어긋날 수 있고,
 * 주말 값이 월요일 시가를 얼마나 맞히는지는 아직 재지 않았습니다 -- 쌓이면 잴 것.
 * 휴장일은 따지지 않습니다(금요일이 휴장이면 기준이 하루 앞).
 *
 *   node scripts/weekend-tokens.mjs
 */

const hyper = "https://api.hyperliquid.xyz/info";
const us = [
  ["XYZ100", "나스닥100"], ["SP500", "S&P500"], ["NVDA", "엔비디아"], ["MU", "마이크론"], ["SOXL", "반도체 3배"],
  ["TSLA", "테슬라"], ["GOOGL", "구글"], ["META", "메타"], ["DRAM", "메모리 ETF"], ["EWY", "한국 ETF(EWY)"],
  ["CL", "WTI"], ["GOLD", "금"]
];
const kr = [["SMSN", "삼성전자", "005930"], ["SKHX", "SK하이닉스", "000660"], ["HYUNDAI", "현대차", "005380"], ["KR200", "코스피200", null]];
const crypto = ["KRW-BTC", "KRW-ETH", "KRW-XRP", "KRW-SOL"];

async function post(body) {
  const response = await fetch(hyper, { body: JSON.stringify(body), headers: { "content-type": "application/json" }, method: "POST" });

  if (!response.ok) throw new Error(`hyperliquid ${response.status}`);

  return response.json();
}

// 가장 최근 평일의 그 지역 시각(예: 뉴욕 16:00). 지금보다 앞이어야 합니다.
function lastClose(timeZone, hour, minute) {
  const now = Date.now();

  for (let back = 0; back < 8; back += 1) {
    const probe = new Date(now - back * 86_400_000);
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      day: "2-digit", hour12: false, month: "2-digit", timeZone, weekday: "short", year: "numeric"
    }).formatToParts(probe).map((part) => [part.type, part.value]));

    if (["Sat", "Sun"].includes(parts.weekday)) continue;

    const guess = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, minute);
    const local = new Date(new Date(guess).toLocaleString("en-US", { timeZone }));
    const utc = new Date(new Date(guess).toLocaleString("en-US", { timeZone: "UTC" }));
    const at = guess - (local - utc);

    if (at <= now) return at;
  }

  return null;
}

async function since(coin, from) {
  const candles = await post({ req: { coin: `xyz:${coin}`, endTime: Date.now(), interval: "1h", startTime: from - 2 * 3_600_000 }, type: "candleSnapshot" });

  if (!Array.isArray(candles) || !candles.length) return null;

  const before = candles.filter((candle) => candle.T <= from + 60_000).at(-1) ?? candles[0];
  const after = candles.filter((candle) => candle.t >= before.T - 60_000);

  return {
    base: Number(before.c),
    high: Math.max(...after.map((candle) => Number(candle.h))),
    low: Math.min(...after.map((candle) => Number(candle.l)))
  };
}

const pct = (value, base) => `${value >= base ? "+" : ""}${((value / base - 1) * 100).toFixed(2)}%`;
const clock = (ms) => new Date(ms).toLocaleString("ko-KR", { day: "numeric", hour: "2-digit", hour12: false, minute: "2-digit", month: "numeric", timeZone: "Asia/Seoul", weekday: "short" });

const [meta, contexts] = await post({ dex: "xyz", type: "metaAndAssetCtxs" });
const mark = new Map(meta.universe.map((asset, index) => [asset.name.replace(/^xyz:/, ""), Number(contexts[index].markPx)]));
const krw = mark.get("KRW");
const usClose = lastClose("America/New_York", 16, 0);
const krClose = lastClose("Asia/Seoul", 15, 30);

console.log(`\n장 밖 토큰 시세 · ${clock(Date.now())} KST · 하이퍼리퀴드 xyz(주식 무기한 선물)`);
console.log(`기준: 미국 ${clock(usClose)} 종가 무렵 · 국내 ${clock(krClose)} 종가 무렵 (휴장일 미반영)\n`);

console.log("미국");
for (const [coin, label] of us) {
  const now = mark.get(coin);
  const range = now ? await since(coin, usClose).catch(() => null) : null;

  if (!now || !range) { console.log(`  ${label.padEnd(10)} 시세 없음`); continue; }

  console.log(`  ${label.padEnd(10)} ${String(now).padStart(10)}  ${pct(now, range.base).padStart(8)}  (그 뒤 고 ${pct(range.high, range.base)} · 저 ${pct(range.low, range.base)})`);
}

let closes = new Map();

try {
  const config = readConfig();
  const { rows } = await query(config, `
    SELECT symbol, close_price::float8 AS close FROM kr_daily_universe
     WHERE session_date = (SELECT max(session_date) FROM kr_daily_universe) AND symbol = ANY($1)`, [kr.map((item) => item[2]).filter(Boolean)]);

  closes = new Map(rows.map((row) => [row.symbol, row.close]));
} catch {
  // DB 없이도 등락률은 보입니다.
}

console.log("\n국내 (원화 환산은 국내 종가 × 토큰 등락)");
for (const [coin, label, symbol] of kr) {
  const now = mark.get(coin);
  const range = now ? await since(coin, krClose).catch(() => null) : null;

  if (!now || !range) { console.log(`  ${label.padEnd(10)} 시세 없음`); continue; }

  const close = symbol ? closes.get(symbol) : null;
  const implied = close ? ` ≈ ${Math.round(close * now / range.base).toLocaleString("ko-KR")}원 (종가 ${close.toLocaleString("ko-KR")})` : "";

  console.log(`  ${label.padEnd(10)} ${pct(now, range.base).padStart(8)}${implied}  (그 뒤 고 ${pct(range.high, range.base)} · 저 ${pct(range.low, range.base)})`);
}

if (krw) console.log(`  거래소 환율(xyz:KRW) ${krw}`);

// 교차 확인: 바이비트 주식 선물. 두 곳이 크게 다르면 한쪽이 얇거나 튄 것입니다.
try {
  const response = await fetch("https://api.bybit.com/v5/market/tickers?category=linear&symbol=NVDAUSDT");
  const row = (await response.json())?.result?.list?.[0];

  if (row) console.log(`\n교차 확인 · 바이비트 NVDA 선물 ${row.lastPrice} (하이퍼리퀴드 ${mark.get("NVDA")})`);
} catch {
  // 교차 확인은 없어도 됩니다.
}

// 코인은 참고용(업비트 원화).
try {
  const response = await fetch(`https://api.upbit.com/v1/ticker?markets=${crypto.join(",")}`);
  const rows = await response.json();

  console.log(`\n코인 참고 (업비트, 24시간) ${rows.map((row) => `${row.market.slice(4)} ${Math.round(row.trade_price).toLocaleString("ko-KR")}원 ${(row.signed_change_rate * 100).toFixed(1)}%`).join(" · ")}`);
} catch {
  // 코인은 참고용이라 실패해도 넘어갑니다.
}

console.log("\n참고: 선물이라 펀딩비만큼 현물과 어긋날 수 있고, 주말 값이 월요일 시가를 얼마나 맞히는지는 아직 재지 않았습니다.\n");
process.exit(0);
