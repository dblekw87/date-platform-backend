import { readConfig } from "../src/config.mjs";
import { query } from "../src/db/client.mjs";
import { kiwoomCall } from "../src/providers/kiwoom.mjs";
import { foreignTotal, toNumber } from "../src/providers/kiwoom-investor-flow.mjs";

/**
 * 거래소별 투자자 수급(kr_investor_flow_venue) 과거치 채우기. 2026-12-13 사용자 승인.
 *
 * 키움 ka10059 는 한 번에 기준일부터 거꾸로 100거래일을 줍니다. 그래서 종목·거래소당 요청 한두 번이면
 * 몇 달치가 찹니다. 대상은 7/20 이후 우리가 본 국내 종목 전부(KRX), NXT 는 지금 NXT 거래 가능인 종목만
 * (kr_nxt_eligibility 최신일). 이미 있는 행(20:15 수집분)은 덮지 않습니다.
 *
 *   node scripts/backfill-venue-flow.mjs [--before 2026-12-10] [--pages 2]
 *
 * 주의: 이 값은 "나중에 받은 확정치"입니다. 20:15 당일 수집분과 시점이 달라 섞어 잴 때는 fetched_at 을 볼 것.
 */

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);

  return index >= 0 ? args[index + 1] : fallback;
};
const before = option("before", "2026-12-10");
const pages = Number(option("pages", "2"));
const spacingMs = 340;
const config = readConfig();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const { rows: targets } = await query(config, `
  SELECT s.symbol, COALESCE(e.nxt_enable, false) AS nxt
    FROM (SELECT DISTINCT symbol FROM market_price_samples
           WHERE market = 'KR' AND session_date >= '2026-07-20' AND symbol ~ '^[0-9A-Z]{6}$') s
    LEFT JOIN kr_nxt_eligibility e
      ON e.symbol = s.symbol AND e.session_date = (SELECT max(session_date) FROM kr_nxt_eligibility)
   ORDER BY s.symbol`);
const startDt = (() => {
  const day = new Date(`${before}T00:00:00Z`);

  day.setUTCDate(day.getUTCDate() - 1);

  return day.toISOString().slice(0, 10).replace(/-/g, "");
})();
let saved = 0;
let failed = 0;
let done = 0;

for (const { nxt, symbol } of targets) {
  for (const [venue, code] of nxt ? [["KRX", symbol], ["NXT", `${symbol}_NX`]] : [["KRX", symbol]]) {
    let dt = startDt;

    for (let page = 0; page < pages; page += 1) {
      let list = [];

      try {
        const body = await kiwoomCall(config, "/api/dostk/stkinfo", "ka10059", { amt_qty_tp: "2", dt, stk_cd: code, trde_tp: "0", unit_tp: "1" });

        list = (body?.stk_invsr_orgn ?? []).filter((row) => /^\d{8}$/.test(row.dt ?? "") && row.dt <= startDt);
      } catch (error) {
        failed += 1;
        if (failed <= 5) console.warn(`${code} ${dt}: ${error instanceof Error ? error.message : error}`);
      }

      await sleep(spacingMs);

      const keep = list.filter((row) => (toNumber(row.acc_trde_qty) ?? 0) > 0);

      for (const row of keep) {
        const day = `${row.dt.slice(0, 4)}-${row.dt.slice(4, 6)}-${row.dt.slice(6, 8)}`;
        const result = await query(config, `
          INSERT INTO kr_investor_flow_venue
            (symbol, session_date, venue, close, volume, turnover_mil, individual_qty, foreign_qty, foreign_total_qty, institution_qty, raw, fetched_at)
          VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
          ON CONFLICT (symbol, session_date, venue) DO NOTHING`,
        [symbol, day, venue, Math.abs(toNumber(row.cur_prc) ?? 0) || null, toNumber(row.acc_trde_qty), toNumber(row.acc_trde_prica),
          toNumber(row.ind_invsr), toNumber(row.frgnr_invsr), foreignTotal(row), toNumber(row.orgn), row]);

        saved += result.rowCount ?? 0;
      }

      if (list.length < 100) break;

      const oldest = list.at(-1).dt;
      const next = new Date(`${oldest.slice(0, 4)}-${oldest.slice(4, 6)}-${oldest.slice(6, 8)}T00:00:00Z`);

      next.setUTCDate(next.getUTCDate() - 1);
      dt = next.toISOString().slice(0, 10).replace(/-/g, "");
    }
  }

  done += 1;
  if (done % 200 === 0) console.log(`${done}/${targets.length} 종목 · 저장 ${saved}행 · 실패 ${failed}`);
}

console.log(`끝 · ${targets.length}종목 · 저장 ${saved}행 · 실패 ${failed}`);
process.exit(0);
