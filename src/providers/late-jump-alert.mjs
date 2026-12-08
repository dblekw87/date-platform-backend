import { loadAlertSent, markAlertSent } from "./alert-sent.mjs";
import { notify, notifyConfigured } from "./notify.mjs";
import { query } from "../db/client.mjs";
import { sessionDate } from "./market-session.mjs";

/**
 * 장 막판 급등: 14:30~15:18에 몇 분 만에 크게 튄 종목을 기사 없이도 바로 알립니다.
 *
 * 2026-12-04 한국정보인증은 14:58 +4.0% → 15:02 +15.1%(4분, 거래대금 +126억)로 튀었고,
 * "양자내성암호 인증서 6종 상용화" 기사는 15:17에야 나왔습니다(우리 수집 15:22). 장중 특징주는
 * 15:20 묶음으로 가므로 사용자는 15:21에 받아 종가배팅 판단을 못 했습니다(사용자: "3시 21분에
 * 날라와서 정보를 캐치 못했다"). 15:02에 알렸다면 동시호가 전에 18분이 있었습니다.
 *
 * 문턱(11/03~12/04 재현, 한 달 5건): 6분 안에 등락률 +8%p 이상 올라 지금 +10% 이상, 그 사이
 * 거래대금이 20억 넘게 붙은 종목. AP위성·아시아나IDT·아리바이오랩·드림시큐리티·한국정보인증.
 * 다음날 시가는 +5.3·−9.3·+4.1·+0.4로 섞였습니다 -- **사라는 알림이 아니라 "지금 무슨 일이 있다"**
 * 입니다. 종목당 하루 한 번.
 */

const kind = "late_jump";
const startMinute = 14 * 60 + 30;
const stopMinute = 15 * 60 + 19;
const minJump = 8;
const minRate = 10;
const minAddedTurnover = 2_000_000_000;

let running = false;

export function lateJumpDue(minute) {
  return minute >= startMinute && minute < stopMinute;
}

export async function notifyLateJumps(config, { minute, url } = {}) {
  if (running || !notifyConfigured(config) || !lateJumpDue(minute)) return 0;

  running = true;

  try {
    const day = sessionDate("KR");
    const jumps = await loadLateJumps(config, day);
    const sent = await loadAlertSent(config, kind, day);
    const fresh = jumps.filter((row) => !sent.has(row.symbol));

    if (!fresh.length) return 0;

    const ok = await notify(config, { text: lateJumpMessage(fresh), url });

    if (!ok) return 0;

    for (const row of fresh) await markAlertSent(config, kind, day, row.symbol, { note: `${row.name} ${row.from.toFixed(1)}→${row.rate.toFixed(1)}` });

    console.log(`알림: 장 막판 급등 · ${fresh.map((row) => row.name).join(", ")}`);

    return fresh.length;
  } catch (error) {
    console.warn("late jump alert failed", error instanceof Error ? error.message : error);

    return 0;
  } finally {
    running = false;
  }
}

export async function loadLateJumps(config, day) {
  // 정규장 표본만(kis:krx*), 저녁 책(kis:krx:after는 없음 -- 저녁 J는 kis:after:krx) 제외.
  // 가져오는 창은 13분입니다. 6분 간격으로만 찍히는 종목은 최신 표본이 몇 분 전일 수 있어,
  // 7분만 가져오면 그 앞 6분의 기준가가 창 밖으로 빠졌습니다(12/08 한싹 14:53 +5.1 → 14:59 +16.4,
  // 윈스테크넷 14:37 +7.6 → 14:43 +19.5 둘 다 놓침). 기준 6분은 여전히 최신 표본 기준이고,
  // 최신 표본이 7분보다 오래된 종목은 latest 에서 걸러 옛 급등을 늦게 보내지 않습니다.
  const { rows } = await query(config, `
    WITH s AS (
      SELECT symbol, observed_at, change_rate::float8 AS cr, turnover::float8 AS tv
        FROM market_price_samples
       WHERE market = 'KR' AND session_date = $1::date AND source LIKE 'kis:krx%'
         AND observed_at >= now() - interval '13 minutes'),
    latest AS (
      SELECT DISTINCT ON (symbol) symbol, observed_at, cr, tv FROM s ORDER BY symbol, observed_at DESC),
    base AS (
      SELECT l.symbol, l.cr, l.tv,
             (SELECT min(b.cr) FROM s b WHERE b.symbol = l.symbol AND b.observed_at BETWEEN l.observed_at - interval '6 minutes' AND l.observed_at - interval '30 seconds') AS cr0,
             (SELECT min(b.tv) FROM s b WHERE b.symbol = l.symbol AND b.observed_at BETWEEN l.observed_at - interval '6 minutes' AND l.observed_at - interval '30 seconds') AS tv0
        FROM latest l WHERE l.cr >= $2 AND l.observed_at >= now() - interval '7 minutes')
    SELECT b.symbol, u.name, b.cr, b.cr0, b.tv - b.tv0 AS added, b.tv, u.market_cap::float8 AS market_cap
      FROM base b
      JOIN kr_daily_universe u ON u.symbol = b.symbol
       AND u.session_date = (SELECT max(session_date) FROM kr_daily_universe WHERE session_date < $1::date)
     WHERE b.cr0 IS NOT NULL AND b.cr - b.cr0 >= $3 AND b.tv - b.tv0 >= $4
     ORDER BY b.cr - b.cr0 DESC`, [day, minRate, minJump, minAddedTurnover]);

  const jumps = rows.map((row) => ({
    added: Number(row.added),
    from: Number(row.cr0),
    marketCap: Number(row.market_cap),
    name: row.name,
    rate: Number(row.cr),
    symbol: row.symbol,
    turnover: Number(row.tv)
  }));

  for (const row of jumps) {
    const [{ rows: news }, { rows: themes }] = await Promise.all([
      query(config, `
        SELECT published_at, headline FROM market_news_items
         WHERE published_at >= now() - interval '6 hours' AND position($1 in headline) > 0
         ORDER BY published_at DESC LIMIT 2`, [row.name]),
      query(config, `SELECT theme_name FROM kr_theme_members WHERE symbol = $1 LIMIT 3`, [row.symbol])
    ]);

    row.headlines = news;
    row.themes = themes.map((theme) => theme.theme_name);
  }

  return jumps;
}

/*
 * 창이 끝나면(15:19~15:40) 하루 한 줄을 남깁니다. 12/07은 알림 0건이었는데 조건을 아무도 못 넘은
 * 건지 고장인지 로그로 구분이 안 됐습니다. 보낸 건수와 그날 가장 컸던 6분 상승을 같이 적습니다.
 */
let summaryDay = null;

export async function logLateJumpDay(config, minute) {
  if (minute < stopMinute || minute >= 15 * 60 + 40) return;

  const day = sessionDate("KR");

  if (summaryDay === day) return;

  summaryDay = day;

  const { rows } = await query(config, `
    WITH s AS (
      SELECT symbol, observed_at, change_rate::float8 AS cr, turnover::float8 AS tv,
             min(change_rate::float8) OVER w AS cr0, min(turnover::float8) OVER w AS tv0
        FROM market_price_samples
       WHERE market = 'KR' AND session_date = $1::date AND source LIKE 'kis:krx%'
         AND observed_at >= ($1::date + time '14:24') AT TIME ZONE 'Asia/Seoul'
         AND observed_at < ($1::date + time '15:19') AT TIME ZONE 'Asia/Seoul'
      WINDOW w AS (PARTITION BY symbol ORDER BY observed_at
                   RANGE BETWEEN interval '6 minutes' PRECEDING AND interval '30 seconds' PRECEDING))
    SELECT s.symbol, u.name, s.cr, s.cr0, s.tv - s.tv0 AS added, s.observed_at,
           (SELECT count(DISTINCT symbol) FROM s) AS scanned
      FROM s LEFT JOIN kr_daily_universe u ON u.symbol = s.symbol
       AND u.session_date = (SELECT max(session_date) FROM kr_daily_universe WHERE session_date < $1::date)
     WHERE s.cr0 IS NOT NULL AND s.tv - s.tv0 >= 500000000
       AND s.observed_at >= ($1::date + time '14:30') AT TIME ZONE 'Asia/Seoul'
     ORDER BY s.cr - s.cr0 DESC LIMIT 1`, [day]);
  const sent = await loadAlertSent(config, kind, day);
  const top = rows[0];
  const best = top
    ? `가장 큰 6분 상승(거래 5억↑) ${top.name ?? top.symbol} ${Number(top.cr0).toFixed(1)}→${Number(top.cr).toFixed(1)}% (+${eok(top.added)}, ${clock(top.observed_at)}) · 표본 ${top.scanned}종목`
    : "14:30 뒤 정규장 표본 없음 — 수집 확인";

  console.log(`late jump · ${day} 창 끝 · 보낸 ${sent.size}건 · ${best} · 문턱 +${minJump}%p·+${minRate}%·${eok(minAddedTurnover)}`);
}

const eok = (value) => `${Math.round((value ?? 0) / 1e8).toLocaleString("ko-KR")}억`;
const clock = (date) => new Date(date).toLocaleTimeString("ko-KR", { hour: "2-digit", hour12: false, minute: "2-digit", timeZone: "Asia/Seoul" });

export function lateJumpMessage(rows) {
  const lines = [`[장 막판 급등] ${clock(new Date())} · 몇 분 만에 크게 튄 종목 (기사보다 먼저일 수 있음)`, ""];

  for (const row of rows) {
    const cap = row.marketCap ? ` · 시총 ${eok(row.marketCap)}` : "";

    lines.push(`${row.name} ${row.symbol}${cap}`);
    lines.push(`   +${row.from.toFixed(1)}% → +${row.rate.toFixed(1)}% (6분 안) · 그 사이 거래 +${eok(row.added)}`);
    if (row.themes.length) lines.push(`   테마: ${row.themes.join(" · ")}`);

    if (row.headlines.length) {
      for (const item of row.headlines) lines.push(`   ${clock(item.published_at)} ${String(item.headline).slice(0, 70)}`);
    } else {
      lines.push("   기사 아직 없음 — 재료를 확인해 볼 자리");
    }

    lines.push("");
  }

  lines.push("사라는 알림이 아닙니다. 11/03~12/04 같은 조건 5건의 다음날 시가는 +5.3·−9.3·+4.1·+0.4로 섞였습니다.");

  return lines.join("\n");
}
