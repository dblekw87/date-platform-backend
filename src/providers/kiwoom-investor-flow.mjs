import { kiwoomCall, kiwoomConfigured } from "./kiwoom.mjs";
import { query } from "../db/client.mjs";

/**
 * 거래소별 투자자 순매수 -- 하루 한 번, NXT 애프터가 끝난 뒤(20:15).
 *
 * 2026-08-21에 "시간외 투자자별은 구조적으로 없다"고 판정했는데 KIS·KRX 경로만 본 것이었습니다.
 * 12/10 사용자가 HTS에서 15:40과 20시 뒤에도 수급이 뜬다고 짚었고, 같은 날 20:11 실측에서 키움
 * ka10059 가 KRX 코드와 _NX 코드에 다른 값을 주며 _AL 이 정확히 둘의 합이었습니다. _NX 거래량은
 * 우리 kis:nxt:after 20:01 거래량과 같았습니다(삼현 5,453,680) -- NXT 하루 전체입니다.
 * KRX 행도 KIS 16:10 값과 달랐습니다(금호건설 외국인 107,466 → 110,705). 16:10 은 잠정치입니다.
 *
 * 대상은 그날 우리가 본 종목 전부입니다. _NX 는 그날 NXT 표본이 있는 종목만 묻습니다 -- NXT
 * 비대상은 빈 목록이 오고(금호건설), 묻는 수가 절반 가까이 줍니다. _AL 은 합이라 저장하지 않습니다.
 *
 * 키움 종목정보(stkinfo) TR 은 초당 5회입니다. 낮의 조회순위(ka00198)와 같은 범주라 초당 3회로
 * 둡니다. 800종목이면 NXT 포함 1,300회쯤, 7분 남짓 걸립니다.
 */

const spacingMs = 340;

export function toNumber(value) {
  const text = String(value ?? "").replace(/,/g, "").trim();

  if (!text) return null;

  const number = Number(text);

  return Number.isFinite(number) ? number : null;
}

/* 한투 기준 외국인(= 키움 외국인 + 기타외국인 natfor). 2026-12-10 실측. */
export function foreignTotal(row) {
  const foreign = toNumber(row.frgnr_invsr);

  return foreign === null ? null : foreign + (toNumber(row.natfor) ?? 0);
}

async function fetchRow(config, code, day) {
  const body = await kiwoomCall(config, "/api/dostk/stkinfo", "ka10059", {
    amt_qty_tp: "2",
    dt: day.replace(/-/g, ""),
    stk_cd: code,
    trde_tp: "0",
    unit_tp: "1"
  });

  return (body?.stk_invsr_orgn ?? []).find((row) => row.dt === day.replace(/-/g, "")) ?? null;
}

async function loadTargets(config, day) {
  const { rows } = await query(config, `
    SELECT symbol, bool_or(source LIKE 'kis:nxt%') AS nxt
      FROM market_price_samples
     WHERE market = 'KR' AND session_date = $1::date AND symbol ~ '^[0-9A-Z]{6}$'
     GROUP BY symbol
     ORDER BY symbol`, [day]);

  return rows;
}

export async function collectVenueInvestorFlow(config, day, { log = () => {} } = {}) {
  if (!kiwoomConfigured(config)) return { saved: 0, skipped: "no kiwoom key" };

  const targets = await loadTargets(config, day);
  let saved = 0;
  let failed = 0;

  for (const { nxt, symbol } of targets) {
    for (const [venue, code] of nxt ? [["KRX", symbol], ["NXT", `${symbol}_NX`]] : [["KRX", symbol]]) {
      try {
        const row = await fetchRow(config, code, day);

        if (row) {
          await query(config, `
            INSERT INTO kr_investor_flow_venue
              (symbol, session_date, venue, close, volume, turnover_mil, individual_qty, foreign_qty, foreign_total_qty, institution_qty, raw, fetched_at)
            VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
            ON CONFLICT (symbol, session_date, venue) DO UPDATE SET
              close = EXCLUDED.close, volume = EXCLUDED.volume, turnover_mil = EXCLUDED.turnover_mil,
              individual_qty = EXCLUDED.individual_qty, foreign_qty = EXCLUDED.foreign_qty, foreign_total_qty = EXCLUDED.foreign_total_qty,
              institution_qty = EXCLUDED.institution_qty, raw = EXCLUDED.raw, fetched_at = now()`,
          [symbol, day, venue, Math.abs(toNumber(row.cur_prc) ?? 0) || null, toNumber(row.acc_trde_qty), toNumber(row.acc_trde_prica),
            toNumber(row.ind_invsr), toNumber(row.frgnr_invsr), foreignTotal(row), toNumber(row.orgn), row]);
          saved += 1;
        }
      } catch (error) {
        failed += 1;
        if (failed <= 3) log(`venue investor flow: ${code} ${error instanceof Error ? error.message : error}`);
      }

      await new Promise((resolve) => setTimeout(resolve, spacingMs));
    }
  }

  log(`venue investor flow · ${day} · ${targets.length}종목 · 저장 ${saved}행 · 실패 ${failed}`);

  return { failed, saved, targets: targets.length };
}
