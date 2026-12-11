import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

/**
 * 장이 닫힌 동안 미국 주식 토큰으로 본 섹터 순위: 마지막 미국 정규장 종가 대비 섹터 중앙값.
 *
 * 사용자(2026-12-09): "주말에 미국 주식하고 연동되어 있는 토큰증권을 통해서 섹터 파악이 되었으면",
 * "주말에도 컴퓨터를 켜 놓으려고". 알림이 아니라 물을 때 돌리는 명령입니다(텔레그램 금지 — 사용자가
 * 지저분해지는 걸 싫어함). 소스 고른 이유는 scripts/weekend-tokens.mjs 머리말.
 *
 * 기준가(마지막 미국 종가 무렵 값)는 종목마다 캔들 한 번이 필요해 처음 한 번만 받아
 * data/token-base/<기준시각>.json 에 둡니다. 하이퍼리퀴드 공개 API 는 분당 가중치 한도가 있어
 * (캔들 1회 ≈ 20) 1초에 하나씩 받습니다 -- 첫 실행만 2분쯤 걸리고, 그 뒤로는 한 번 호출이면 됩니다.
 *
 * 섹터는 손으로 묶었습니다(국내 전이를 볼 묶음 위주). 레버리지·인버스 상품은 중앙값에서 뺍니다.
 * 주말 값이 월요일 시가를 얼마나 맞히는지는 아직 재지 않았습니다.
 *
 *   node scripts/weekend-sectors.mjs
 *   node scripts/weekend-sectors.mjs --detail    (섹터마다 종목 전부)
 */

const hyper = "https://api.hyperliquid.xyz/info";
const detail = process.argv.includes("--detail");

// [섹터, 국내에서 볼 쪽, 종목들]
const sectors = [
  ["메모리", "삼성전자·하이닉스·메모리 소부장", ["MU", "SNDK", "WDC", "DRAM", "KIOXIA", "CXMT", "GIGADEV"]],
  ["AI 칩", "반도체 대형·HBM", ["NVDA", "AMD", "AVGO", "MRVL", "ARM", "QCOM", "CAMBRICON"]],
  ["반도체 장비·파운드리", "반도체 장비·소부장", ["AMAT", "LRCX", "ASML", "TSM", "UMC", "INTC", "SMH"]],
  ["광통신", "광통신(측정상 방아쇠 유효)", ["AAOI", "LITE", "GLW", "NOK", "CBRS"]],
  ["AI 서버·네오클라우드", "서버·데이터센터·냉각", ["SMCI", "DELL", "CRWV", "NBIS", "ORCL", "IREN", "WULF"]],
  ["전력·원전·희토류", "전력기기·원전·희토류", ["GEV", "BE", "URNM", "USAR"]],
  ["빅테크", "지수 대형주", ["AAPL", "MSFT", "GOOGL", "AMZN", "META", "NFLX", "MAGS"]],
  ["소프트웨어·보안", "AI 소프트웨어·보안", ["NOW", "SNOW", "PLTR", "CRWD", "PANW", "NET", "IBM", "ZM", "RDDT"]],
  ["비상장·중국 AI", "AI 테마 심리", ["ANT", "SPCX", "MINIMAX", "ZHIPU", "JIO", "SOFTBANK"]],
  ["코인", "코인주·스테이블코인", ["COIN", "MSTR", "HOOD", "CRCL", "BMNR", "STRC"]],
  ["우주·로봇", "우주항공·로봇", ["RKLB", "UNITREE", "BOT"]],
  ["바이오", "제약·바이오", ["LLY", "MRNA", "HIMS", "XBI", "TWST"]],
  ["자동차", "자동차·2차전지", ["TSLA", "RIVN"]],
  ["지수·국가", "시장 전체", ["XYZ100", "SP500", "EWY", "KR200", "EWT", "EWJ", "JP225", "EWZ", "NIFTY", "TLT"]],
  ["원자재", "정유·금·구리", ["CL", "BRENTOIL", "NATGAS", "HO", "GOLD", "SILVER", "COPPER", "PLATINUM", "PALLADIUM"]]
];
const leveraged = new Set(["SOXL", "SOXS", "TQQQ", "KORU", "MUU"]);

async function post(body) {
  const response = await fetch(hyper, { body: JSON.stringify(body), headers: { "content-type": "application/json" }, method: "POST" });

  if (!response.ok) throw new Error(`hyperliquid ${response.status}`);

  return response.json();
}

// 가장 최근 평일 뉴욕 16:00(지금보다 앞). 휴장일은 따지지 않습니다.
function lastUsClose() {
  const timeZone = "America/New_York";

  for (let back = 0; back < 8; back += 1) {
    const probe = new Date(Date.now() - back * 86_400_000);
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      day: "2-digit", month: "2-digit", timeZone, weekday: "short", year: "numeric"
    }).formatToParts(probe).map((part) => [part.type, part.value]));

    if (["Sat", "Sun"].includes(parts.weekday)) continue;

    const guess = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), 16, 0);
    const offset = new Date(new Date(guess).toLocaleString("en-US", { timeZone })) - new Date(new Date(guess).toLocaleString("en-US", { timeZone: "UTC" }));
    const at = guess - offset;

    if (at <= Date.now()) return at;
  }

  return null;
}

// 코인은 메인 무기한 선물이라 xyz: 접두가 없습니다.
async function baseAt(coin, at, prefix = "xyz:") {
  const candles = await post({ req: { coin: `${prefix}${coin}`, endTime: at + 3_600_000, interval: "1h", startTime: at - 3 * 3_600_000 }, type: "candleSnapshot" });
  const before = (candles ?? []).filter((candle) => candle.T <= at + 60_000).at(-1);

  return before ? Number(before.c) : null;
}

const base = lastUsClose();
const cacheDir = "data/token-base";
const cacheFile = `${cacheDir}/${base}.json`;
const [meta, contexts] = await post({ dex: "xyz", type: "metaAndAssetCtxs" });
const mark = new Map(meta.universe.map((asset, index) => [asset.name.replace(/^xyz:/, ""), Number(contexts[index].markPx)]));
const wanted = sectors.flatMap(([, , coins]) => coins).filter((coin) => mark.has(coin));
const cache = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};
const missing = wanted.filter((coin) => !(coin in cache));

if (missing.length) {
  console.log(`기준가 ${missing.length}개를 처음 받습니다(1초에 하나, 약 ${Math.ceil(missing.length / 60)}분)…`);
  mkdirSync(cacheDir, { recursive: true });

  for (const coin of missing) {
    cache[coin] = await baseAt(coin, base).catch(() => null);
    writeFileSync(cacheFile, JSON.stringify(cache));
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

const clock = (ms) => new Date(ms).toLocaleString("ko-KR", { day: "numeric", hour: "2-digit", hour12: false, minute: "2-digit", month: "numeric", timeZone: "Asia/Seoul", weekday: "short" });
const signed = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const rows = sectors.map(([name, korea, coins]) => {
  const moves = coins
    .filter((coin) => !leveraged.has(coin) && mark.has(coin) && cache[coin])
    .map((coin) => ({ change: (mark.get(coin) / cache[coin] - 1) * 100, coin }))
    .sort((a, b) => b.change - a.change);

  return { korea, median: moves.length ? median(moves.map((move) => move.change)) : null, moves, name };
}).filter((row) => row.median !== null).sort((a, b) => b.median - a.median);

console.log(`\n장 밖 미국 섹터 (주식 토큰, 하이퍼리퀴드) · ${clock(Date.now())} KST`);
console.log(`기준: 미국 ${clock(base)} 종가 무렵 대비 · 섹터 중앙값 순 (레버리지 상품 제외, 휴장일 미반영)\n`);

for (const row of rows) {
  const best = row.moves[0];
  const worst = row.moves.at(-1);
  const ends = row.moves.length > 1 ? `  최고 ${best.coin} ${signed(best.change)} · 최저 ${worst.coin} ${signed(worst.change)}` : `  ${best.coin}`;

  console.log(`${signed(row.median).padStart(8)}  ${row.name} (${row.moves.length})${ends}  → 국내: ${row.korea}`);
  if (detail) console.log(`          ${row.moves.map((move) => `${move.coin} ${signed(move.change)}`).join(" · ")}`);
}

// 12/10 사용자 승인: 같은 기준(금요일 미국 종가) 대비 BTC·ETH 한 줄. 12/11 BTC −6.6 같은 밤엔
// 코인주(us-to-kr-crypto: 미국 코인주보다 BTC 자체가 낫다)를 같이 봐야 합니다.
const coinMids = await post({ type: "allMids" }).catch(() => ({}));
const coins = [];

for (const coin of ["BTC", "ETH"]) {
  const now = Number(coinMids?.[coin]);
  const then = Number.isFinite(now) ? await baseAt(coin, base, "").catch(() => null) : null;

  if (then) coins.push(`${coin} ${Math.round(now).toLocaleString("en-US")} ${signed((now / then - 1) * 100)}`);
}

if (coins.length) console.log(`
코인(같은 기준 대비, 하이퍼리퀴드 무기한) ${coins.join(" · ")}  → 국내: 코인주(지분·발행 쪽)`);

const korea = ["SMSN", "SKHX", "HYUNDAI"].filter((coin) => mark.has(coin));

if (korea.length) console.log(`\n국내 토큰(국내 종가 기준은 weekend-tokens.mjs): ${korea.map((coin) => `${coin} ${mark.get(coin)}`).join(" · ")}`);

console.log("\n참고: 선물이라 펀딩비만큼 현물과 어긋날 수 있고, 주말 섹터 순위가 월요일 미국·국내를 얼마나 맞히는지는 아직 재지 않았습니다.\n");
process.exit(0);
