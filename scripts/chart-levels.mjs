import { readConfig } from "../src/config.mjs";
import { query } from "../src/db/client.mjs";

/**
 * 한 종목의 차트 자리: 이평선, 기간별 전고점, 대량 거래일(물린 자리), 가격대별 거래량.
 *
 * 사용자(2026-12-09): "이평선이나 전고점… 어제 오늘 전고점이라던가 어디에 사람들이 물려 있는지",
 * "텔레그램이 지저분해질 수도 있으니 내가 요청할 때만 답해주면 될 것 같아". 그래서 알림이 아니라
 * 물을 때 돌리는 명령입니다. 일봉(kr_daily_bars, 2025-01~)만 씁니다 -- 장중이면 오늘 봉이
 * 아직 없을 수 있습니다.
 *
 * 측정 상태(memory close-bet-findings·round-number-verdict·pullback-verdict): 이평선·눌림·둥근 가격은
 * 다음날을 가르지 못했습니다. 대량 거래일 고가는 12/09에 쟀습니다(2025-01~, 재시험 7,650건 대 평범한
 * 20일 고점 7,473건): 5일 안 +2% 돌파 37% 대 45%, 5일 수익 중앙 −1.73 대 −0.26 -- 물린 자리는
 * 덜 뚫리고, 닿고 밀린 날은 더 나쁩니다(−1.57, 뒤에 뚫림 24% 대 35%). 변동성은 통제 안 함.
 *
 *   node scripts/chart-levels.mjs 금호전기
 *   node scripts/chart-levels.mjs 001210 --days=120
 */

const config = readConfig();
const target = process.argv[2];
const days = Number(process.argv.find((arg) => arg.startsWith("--days="))?.slice(7) ?? 120);

if (!target) {
  console.log("사용법: node scripts/chart-levels.mjs <종목명|코드> [--days=120]");
  process.exit(1);
}

const { rows: [stock] } = await query(config, `
  SELECT symbol, name FROM kr_daily_universe
   WHERE symbol = $1 OR name = $1
   ORDER BY session_date DESC LIMIT 1`, [target]);

if (!stock) {
  console.log(`'${target}' 종목을 찾지 못했습니다.`);
  process.exit(1);
}

const { rows: bars } = await query(config, `
  SELECT session_date::text AS day, high::float8 AS high, low::float8 AS low, close::float8 AS close, volume::float8 AS volume
    FROM kr_daily_bars
   WHERE symbol = $1 AND close > 0 AND high > 0
   ORDER BY session_date DESC LIMIT 260`, [stock.symbol]);

if (bars.length < 2) {
  console.log(`${stock.name} 일봉이 없습니다.`);
  process.exit(1);
}

const won = (value) => (value === null || value === undefined ? "-" : Math.round(value).toLocaleString("ko-KR"));
const average = (list) => (list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null);
const ma = (n) => (bars.length >= n ? average(bars.slice(0, n).map((bar) => bar.close)) : null);
const highOf = (from, to) => {
  const slice = bars.slice(from, to);

  if (!slice.length) return null;

  return slice.reduce((best, bar) => (bar.high > best.high ? bar : best));
};
const last = bars[0];
const gap = (level) => (level ? `${((last.close / level - 1) * 100).toFixed(1)}%` : "-");

console.log(`\n${stock.name} ${stock.symbol} · 마지막 일봉 ${last.day} · 종가 ${won(last.close)} (고 ${won(last.high)} · 저 ${won(last.low)})\n`);

console.log("이평선 (종가 대비)");
for (const n of [5, 20, 60, 120]) console.log(`  ${String(n).padStart(3)}일  ${won(ma(n)).padStart(8)}  ${gap(ma(n))}`);

console.log("\n전고점 (오늘 제외, 종가가 그 아래 몇 %)");
for (const [label, from, to] of [["어제", 1, 2], ["5일", 1, 6], ["20일", 1, 21], ["60일", 1, 61], ["52주", 0, 250]]) {
  const bar = highOf(from, to);

  if (bar) console.log(`  ${label.padEnd(4)} ${won(bar.high).padStart(8)}  ${bar.day}  ${gap(bar.high)}`);
}

// 물린 자리: 20일 평균의 3배 넘게 거래된 날. 그날 고가~종가 사이에서 산 사람이 많습니다.
const heavy = [];

for (let index = 0; index < Math.min(bars.length - 20, days); index += 1) {
  const base = average(bars.slice(index + 1, index + 21).map((bar) => bar.volume));
  const bar = bars[index];

  if (base > 0 && bar.volume >= 3 * base) heavy.push({ ...bar, ratio: bar.volume / base });
}

console.log(`\n대량 거래일 (최근 ${days}일, 20일 평균의 3배↑) — 이 날 산 사람이 물린 자리`);
if (!heavy.length) console.log("  없음");
for (const bar of heavy.slice(0, 8)) {
  console.log(`  ${bar.day}  고 ${won(bar.high).padStart(8)} · 종 ${won(bar.close).padStart(8)} · 평소 ${bar.ratio.toFixed(1)}배 · 지금 종가는 그날 종가 대비 ${gap(bar.close)}`);
}

// 가격대별 거래량: 일봉 종가 기준이라 근사입니다(분봉이 쌓이면 바꿀 것).
const window = bars.slice(0, days);
const lowest = Math.min(...window.map((bar) => bar.close));
const highest = Math.max(...window.map((bar) => bar.close));
const step = Math.max((highest - lowest) / 12, 1);
const buckets = new Map();
const total = window.reduce((sum, bar) => sum + bar.volume, 0);

for (const bar of window) {
  const key = Math.min(11, Math.floor((bar.close - lowest) / step));

  buckets.set(key, (buckets.get(key) ?? 0) + bar.volume);
}

console.log(`\n가격대별 거래량 (최근 ${window.length}일, 종가 기준 근사, 많은 순 5개)`);
for (const [key, volume] of [...buckets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
  const from = lowest + key * step;
  const where = last.close >= from + step ? "아래(받침)" : last.close < from ? "위(물림)" : "지금 자리";

  console.log(`  ${won(from).padStart(8)} ~ ${won(from + step).padStart(8)}  ${((volume / total) * 100).toFixed(0).padStart(3)}%  ${where}`);
}

console.log("\n참고: 이평선·눌림·둥근 가격은 다음날을 가르지 못했습니다. 대량 거래일 고가 재시험은 5일 안 돌파 37%(평범한 고점 45%),");
console.log("      5일 중앙 −1.73(평범한 고점 −0.26) — 물린 자리는 덜 뚫립니다(12/09 측정, 변동성 통제 안 함).\n");
process.exit(0);
