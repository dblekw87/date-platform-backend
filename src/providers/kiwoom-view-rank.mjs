import { kiwoomCall, kiwoomConfigured } from "./kiwoom.mjs";
import { query } from "../db/client.mjs";
import { seoulMinuteNow, sessionDate } from "./market-session.mjs";

/**
 * 키움 실시간 종목조회순위(ka00198)를 kr_view_rank 에 쌓습니다.
 *
 * 사용자(2026-12-07): "실시간 조회 순위 같은걸 하고 싶긴 한데 키움꺼." 한투 HTS조회상위20은 당일 누적이라
 * 18:00~18:28 2분 간격 15번 동안 구성이 한 번도 안 바뀌었고 ETF가 섞였습니다(memory hts-view-ranking).
 * 키움은 순위 변동(rank_chg)과 기준 시각(dt·tm)을 같이 주고 ETF가 없습니다.
 *
 * qry_tp 두 가지를 받습니다. 12/07 저녁 관찰: 5는 30초 단위로 기준 시각이 바뀌고(17:12:00→17:16:30),
 * 4는 30분 단위(17:00·17:30·18:00…)입니다. 17:1x 시험에서 5는 1위 코나아이(시간외 급등),
 * 4는 17:00 기준(1위 삼성전자)이었습니다. 정확한 뜻(30초·당일 누적 등)은 영웅문 화면과 대조해
 * 확정할 것 -- 그래서 query_type 에 숫자 그대로 남깁니다.
 *
 * 순위권(20개) 안만 보입니다. 처음 들어온 시각을 움직임의 시작으로 읽으면 안 됩니다
 * (memory ranking-keyhole-finding). 평일 08:00~20:00(NXT 포함)만 받습니다.
 */

const path = "/api/dostk/stkinfo";
const apiId = "ka00198";
const startMinute = 8 * 60;
const stopMinute = 20 * 60;
const schedules = [
  { everyMs: 60_000, type: "5" },
  { everyMs: 10 * 60_000, type: "4" }
];
const lastRunAt = new Map();

let running = false;
let failures = 0;

function sourceTime(dt, tm) {
  const d = String(dt ?? "");
  const t = String(tm ?? "").padStart(6, "0");

  if (!/^\d{8}$/.test(d) || !/^\d{6}$/.test(t)) return null;

  return new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}+09:00`);
}

const number = (text) => {
  const value = Number(String(text ?? "").replace(/[+,]/g, ""));

  return Number.isFinite(value) ? value : null;
};

export function viewRankRows(data) {
  const list = Object.values(data ?? {}).find((value) => Array.isArray(value)) ?? [];

  return list
    .map((row) => ({
      changeRate: number(row.base_comp_chgr),
      name: String(row.stk_nm ?? "").trim(),
      // 현재가는 부호(+/−)가 붙어 옵니다. 가격이라 절댓값으로 둡니다.
      price: number(row.past_curr_prc) === null ? null : Math.abs(number(row.past_curr_prc)),
      rank: Number(row.bigd_rank),
      rankChange: number(row.rank_chg),
      sourceTime: sourceTime(row.dt, row.tm),
      symbol: String(row.stk_cd ?? "").trim().replace(/^A/, "").replace(/_.*$/, "")
    }))
    .filter((row) => row.symbol && row.sourceTime && Number.isInteger(row.rank));
}

export function viewRankDue(type, everyMs, now = Date.now()) {
  const minute = seoulMinuteNow(new Date(now));
  const weekday = new Date(now + 9 * 3_600_000).getUTCDay();

  return weekday !== 0 && weekday !== 6 && minute >= startMinute && minute < stopMinute
    && now - (lastRunAt.get(type) ?? 0) >= everyMs;
}

export async function sampleKiwoomViewRank(config) {
  if (running || !kiwoomConfigured(config)) return 0;

  const due = schedules.filter((item) => viewRankDue(item.type, item.everyMs));

  if (!due.length) return 0;

  running = true;

  let saved = 0;

  try {
    for (const item of due) {
      lastRunAt.set(item.type, Date.now());

      const rows = viewRankRows(await kiwoomCall(config, path, apiId, { qry_tp: item.type }));

      if (!rows.length) continue;

      const day = sessionDate("KR");
      const values = [];
      const params = [];

      rows.forEach((row, index) => {
        const base = index * 9;

        values.push(`($${base + 1}::date, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9})`);
        params.push(day, item.type, row.sourceTime, row.rank, row.symbol, row.name, row.rankChange, row.price, row.changeRate);
      });

      const result = await query(config, `
        INSERT INTO kr_view_rank (session_date, query_type, source_time, rank, symbol, name, rank_change, price, change_rate)
        VALUES ${values.join(", ")}
        ON CONFLICT (query_type, source_time, rank) DO NOTHING`, params);

      saved += result.rowCount ?? 0;
    }

    failures = 0;

    return saved;
  } catch (error) {
    failures += 1;
    // 허용 IP·키가 틀리면 매분 같은 줄이 쌓입니다. 처음과 이후 30번마다만 남깁니다.
    if (failures === 1 || failures % 30 === 0) {
      console.warn(`kiwoom view rank failed (${failures}x)`, error instanceof Error ? error.message : error);
    }

    return saved;
  } finally {
    running = false;
  }
}
