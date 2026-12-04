import { query } from "../src/db/client.mjs";
import { readConfig } from "../src/config.mjs";
import { collectKrMinuteBars, loadMinuteBarTargets } from "../src/providers/kr-minute-bars.mjs";

/**
 * 국내 1분 봉을 KIS에서 되받아 kr_minute_bars에 적습니다.
 *
 *   node scripts/backfill-kr-minute-bars.mjs <from YYYY-MM-DD> [to YYYY-MM-DD] [--symbols 005930,000660]
 *
 * 수집기는 매일 아침 일봉 되받기 뒤에 전날 하루를 자동으로 받습니다. 이 스크립트는
 * 그 앞의 날들(KIS는 1년 전까지 줌)이나 아침 되받기가 실패한 날을 메울 때 씁니다.
 * 종목을 안 주면 그날 표본을 찍은 종목 전부(보통 600개 남짓, 하루 약 15분)입니다.
 * 이미 있는 봉은 덮어쓰므로 같은 날을 다시 돌려도 됩니다.
 */

const args = process.argv.slice(2);
const symbolsFlag = args.indexOf("--symbols");
const symbolList = symbolsFlag >= 0 ? args[symbolsFlag + 1].split(",").map((symbol) => symbol.trim()).filter(Boolean) : null;
const dates = args.filter((arg, index) => /^\d{4}-\d{2}-\d{2}$/.test(arg) && (symbolsFlag < 0 || index !== symbolsFlag + 1));
const [from, to = from] = dates;

if (!from) {
  console.error("usage: node scripts/backfill-kr-minute-bars.mjs <from YYYY-MM-DD> [to YYYY-MM-DD] [--symbols a,b]");
  process.exit(1);
}

const config = readConfig();
// 거래일만. 일봉 유니버스가 있는 날이 장이 열린 날입니다.
const days = (await query(config, `
  SELECT DISTINCT session_date::text AS day
    FROM kr_daily_universe
   WHERE session_date BETWEEN $1::date AND $2::date
   ORDER BY 1
`, [from, to])).rows.map((row) => row.day);

console.log(`${days.length} session day(s) between ${from} and ${to}`);

for (const day of days) {
  const symbols = symbolList ?? await loadMinuteBarTargets(config, day);
  const started = Date.now();
  const { failed, saved } = await collectKrMinuteBars(config, symbols, { day, log: console.log });

  console.log(`${day} · ${symbols.length} symbols · ${saved} bars · ${failed} failed · ${Math.round((Date.now() - started) / 1000)}s`);
}

process.exit(0);
