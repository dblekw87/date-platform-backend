import { kiwoomCall, kiwoomConfigured } from "./kiwoom.mjs";
import { query } from "../db/client.mjs";

/**
 * NXT 거래 가능 종목 목록 -- 하루 한 번, 07:35(NXT 프리 08:00 전).
 *
 * "이 종목 08시에 팔 수 있나"는 보유 종목마다 나오는 질문입니다. 12/10 우리 표본에 NXT 행이 있다는
 * 이유로 금호전기·AP위성을 NXT 종목이라 했다가 틀렸습니다(둘 다 N). 키움 ka10099 는 시장 전체를
 * 요청 하나로 주고 nxtEnable 이 KIS 종목정보(CTPF1002R)의 NXT 여부와 맞았습니다.
 */
export async function collectNxtEligibility(config, day, { log = () => {} } = {}) {
  if (!kiwoomConfigured(config)) return { saved: 0, skipped: "no kiwoom key" };

  const rows = [];

  for (const [market, mrktTp] of [["KOSPI", "0"], ["KOSDAQ", "10"]]) {
    const body = await kiwoomCall(config, "/api/dostk/stkinfo", "ka10099", { mrkt_tp: mrktTp });

    for (const row of body?.list ?? []) {
      if (/^[0-9A-Z]{6}$/.test(row.code ?? "")) rows.push([row.code, row.name, market, row.nxtEnable === "Y", row.orderWarning ?? null, row.auditInfo ?? null]);
    }

    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  // 한 시장이라도 비면 저장하지 않습니다. 반쪽 목록은 "NXT 아님"으로 읽혀 틀린 답을 냅니다.
  if (rows.length < 3000) {
    log(`nxt list · ${day} · ${rows.length}종목뿐이라 저장 안 함`);
    return { saved: 0 };
  }

  for (let start = 0; start < rows.length; start += 500) {
    const chunk = rows.slice(start, start + 500);
    const values = chunk.map((_, index) => `($1::date, $${index * 6 + 2}, $${index * 6 + 3}, $${index * 6 + 4}, $${index * 6 + 5}, $${index * 6 + 6}, $${index * 6 + 7})`).join(", ");

    await query(config, `
      INSERT INTO kr_nxt_eligibility (session_date, symbol, name, market, nxt_enable, order_warning, audit_info)
      VALUES ${values}
      ON CONFLICT (session_date, symbol) DO UPDATE SET
        name = EXCLUDED.name, market = EXCLUDED.market, nxt_enable = EXCLUDED.nxt_enable,
        order_warning = EXCLUDED.order_warning, audit_info = EXCLUDED.audit_info, fetched_at = now()`,
    [day, ...chunk.flat()]);
  }

  const enabled = rows.filter((row) => row[3]).length;

  log(`nxt list · ${day} · ${rows.length}종목 · NXT ${enabled}`);

  return { enabled, saved: rows.length };
}
