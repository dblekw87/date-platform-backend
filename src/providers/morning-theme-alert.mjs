import { eventWords, matchesEvent } from "./event-words.mjs";
import { customThemeGroups } from "./custom-theme-groups.mjs";
import { loadAlertSent, markAlertSent } from "./alert-sent.mjs";
import { notify, notifyConfigured } from "./notify.mjs";
import { query } from "../db/client.mjs";
import { seoulMinuteNow, sessionDate } from "./market-session.mjs";
import { sessionsAsOf, upcomingWindow } from "./overnight-window.mjs";
import { pickThemeMembers, themeMembersLine } from "./theme-members.mjs";
import { themeHits } from "./theme-spread.mjs";
import { usThemeBaskets, usThemeSurvivors } from "./us-theme-baskets.mjs";

/**
 * 07:35 아침 테마 재료: 밤사이 기사 중 **테마 전체를 가리키는 것**을 테마별로 묶어 한 통.
 *
 * 2026-11-26: 01:55 FCC가 스페이스X 위성 100만 기를 승인했고 04:56엔 "스페이스X 위성 100만기
 * 승인…한국항공우주·한화시스템 우주산업 날개"가 나왔습니다. 그날 우주주(미래에셋벤처투자 +21,
 * 나라스페이스 +17, 스피어 +15, AP위성 +10)가 장 시작부터 뛰었는데, 재료 알림은 종목 단위라
 * 05:00에 대형주 둘(C등급)만 갔습니다. 사용자: "나라스페이스는 수주 재료도 있었지만, 전체적으로
 * 우주가 오를 것이라는 판단을 할 수 있는 테마성 재료도 띄워 줘야 돼 … 아침 시황으로 알려 주면
 * 장 전에 판단이 가능하니까."
 *
 * 묶는 법:
 *   1. 직전 장 15:40 뒤 국내 기사 제목 전부("관련주" 같은 말이 없는 美 기업 소식 — "FCC, 스페이스X 위성
 *      100만기 승인" — 도 테마를 가리킵니다).
 *   2. 네이버 테마 사전(kr_theme_members)의 이름과 제목을 맞춥니다(theme-spread.mjs의 themeHits —
 *      종목명·그룹명·흔한 동사는 지움). **이름으로 테마를 추정하지 않습니다.**
 *   3. 매일 나오는 테마(반도체·2차전지)가 늘 맨 위를 차지하지 않도록, 직전 5일 같은 창의 평균
 *      건수를 빼서 **오늘 새로 늘어난 것** 순으로 세웁니다.
 *
 * 사라는 알림이 아닙니다. 성적은 아직 재 본 적이 없습니다.
 */

const kind = "morning_theme";
const startMinute = 7 * 60 + 35;
const stopMinute = 7 * 60 + 50;
const themeLimit = 5;
const memberLimit = 6;
const baselineNights = 5;

let running = false;

export function morningThemeDue(minute) {
  return minute >= startMinute && minute < stopMinute;
}

export async function notifyMorningThemes(config, { minute, url } = {}) {
  if (running || !notifyConfigured(config) || !morningThemeDue(minute)) return 0;

  const today = sessionDate("KR");
  const weekday = new Date(`${today}T12:00:00+09:00`).getUTCDay();

  if (weekday === 0 || weekday === 6) return 0;

  running = true;

  try {
    if ((await loadAlertSent(config, kind, today)).has("done")) return 0;

    const window = upcomingWindow(await sessionsAsOf(config));
    const usThemes = await loadUsThemeEvents(config, today).catch(() => []);
    const themes = await loadMorningThemes(config, { from: window.from, previous: window.previous, to: new Date(), usThemes });
    const carried = await loadYesterdayIntradayThemes(config, window.previous).catch(() => []);

    if (!themes.length && !carried.length) {
      await markAlertSent(config, kind, today, "done", { note: "테마 재료 없음" });

      return 0;
    }

    const ok = await notify(config, { text: morningThemeMessage(today, themes, carried), url });

    if (!ok) return 0;

    await markAlertSent(config, kind, today, "done", { note: themes.map((item) => item.theme).join(", ").slice(0, 200) });
    console.log(`알림: 아침 테마 재료 · ${themes.map((item) => item.theme).join(", ")}`);

    return themes.length;
  } catch (error) {
    console.warn("morning theme alert failed", error instanceof Error ? error.message : error);

    return 0;
  } finally {
    running = false;
  }
}

const dayMs = 86_400_000;
const eventLimit = 3;

/** '양자암호/양자컴퓨팅' → [양자암호, 양자컴퓨팅], '스테이블코인' → [스테이블코인]. 괄호 속 설명은 뺍니다. */
function themeNameTokens(theme) {
  // 두 글자 이름(안전·재난)은 아무 제목에나 걸려 뺍니다.
  const own = theme.replace(/\([^)]*\)/g, "").split(/[/·,]/).map((token) => token.trim()).filter((token) => token.length >= 3);

  return [...own, ...(themeAliases[theme] ?? [])];
}
// 정책·규제·정부·의회·당국 발표를 가리키는 낱말. 회사 개별 소식(실적·수주)은 일부러 뺐습니다 —
// 그런 건 테마 전체가 아니라 종목 재료라 아래 기준선 순위에서 이미 다룹니다.
// '발표'·'규제'는 뺐습니다: 첫 시험(12/03 07:35 재현)에서 '실적 발표'·'대형마트 규제'로
// 밸류업(…계획 발표)·日 수출 규제 테마가 걸려 스테이블코인을 밀어냈습니다.
const eventPattern = /공청회|국회|법안|입법|자산법|기본법|여야|의무화|권고|인가제|허가|승인|정부|당국|금융위|백악관|의회|행정명령|EU|NSA|FDA|FCC/;

/*
 * 법·정책 기사가 테마 이름 대신 쓰는 말. 12/03 스테이블코인 기사 24건 중 '스테이블코인'과 사건 낱말이
 * 같이 든 제목은 1건이었고 나머지는 '디지털자산(기본)법 공방'이라고만 썼습니다.
 */
const themeAliases = {
  "STO(토큰증권 발행)": ["토큰증권"],
  "가상화폐(비트코인 등)": ["가상자산", "디지털자산"],
  "스테이블코인": ["디지털자산", "원화 코인", "원화코인"],
  "양자암호/양자컴퓨팅": ["양자내성", "PQC"]
};

export async function loadMorningThemes(config, { from, previous, to, usThemes = [] }) {
  const baselineFrom = new Date(from.getTime() - baselineNights * dayMs);
  const { rows: articles } = await query(config, `
    SELECT published_at, headline FROM market_news_items
     WHERE published_at >= $1 AND published_at <= $2
       AND headline ~ '[가-힣]'
     ORDER BY published_at`, [baselineFrom, to]);
  const { rows: themeRows } = await query(config, `SELECT DISTINCT theme_name FROM kr_theme_members`);
  // 제목에서 지울 종목 이름. 세 글자 미만은 낱말과 겹쳐(태양·대상) 지우지 않습니다.
  const { rows: nameRows } = await query(config, `
    SELECT DISTINCT name FROM kr_daily_universe
     WHERE session_date = (SELECT max(session_date) FROM kr_daily_universe WHERE session_date <= $1::date)
       AND length(name) >= 3`, [previous]);
  const names = nameRows.map((row) => row.name);
  const themeNames = themeRows.map((row) => row.theme_name);
  const seen = new Set();
  const tonight = new Map();
  const tonightAll = [];
  const baseline = new Map();

  for (const article of articles) {
    const key = article.headline.replace(/\s+/g, "").slice(0, 40);

    if (seen.has(key)) continue;
    seen.add(key);

    const present = names.filter((name) => article.headline.includes(name));
    const scored = themeNames
      .map((theme) => ({ hits: themeHits(theme, article.headline, present), theme }))
      .filter((item) => item.hits > 0);
    // 맞은 테마 전부에 셉니다. "스페이스X 위성"은 '스페이스X'와 '우주항공' 둘 다이고, 매일 걸리는
    // 테마는 기준선이 걸러 냅니다.
    const best = scored;

    const at = new Date(article.published_at);

    // 사건 테마는 사전에 안 걸린 제목('디지털자산법 공방')도 봐야 하므로 거르기 전에 모읍니다.
    if (at >= from) tonightAll.push({ at, headline: article.headline });

    if (!best.length) continue;

    for (const { theme } of best) {
      // 오늘 밤 창이 아니면 며칠 전 같은 시간대(15:40~지금 시각)에 든 것만 기준선으로 셉니다.
      if (at >= from) {
        if (!tonight.has(theme)) tonight.set(theme, []);
        tonight.get(theme).push({ at, headline: article.headline });
      } else {
        const offset = Math.ceil((from - at) / dayMs);
        const nightFrom = new Date(from.getTime() - offset * dayMs);
        const nightTo = new Date(to.getTime() - offset * dayMs);

        if (at >= nightFrom && at <= nightTo) baseline.set(theme, (baseline.get(theme) ?? 0) + 1);
      }
    }
  }

  const scoredAll = [...tonight.entries()]
    /* 평소 대비 몇 배인가. 더하기 2는 평소 0건인 테마가 기사 두 건으로 맨 위에 오르지 않게 하는 완충입니다. */
    .map(([theme, items]) => {
      const usual = (baseline.get(theme) ?? 0) / baselineNights;

      const rise = (items.length - usual) / (usual + 2);

      /* 배수만 보면 기사 몇 건짜리 낱말 우연(마이크로 LED → 마이크로바이옴)이 위로 옵니다.
         건수 × 배수로 세우고 바닥을 둡니다(11/26 시험: 스페이스X 30건×2.4, 우주태양광 27×1.7). */
      return { items, rise, score: items.length * rise, theme };
    });
  const ranked = scoredAll
    .filter((item) => item.items.length >= 5 && item.rise >= 1 && item.score >= 20)
    .sort((a, b) => b.score - a.score)
    .slice(0, themeLimit);
  const rankedThemes = new Set(ranked.map((item) => item.theme));

  /*
   * 사건이 붙은 테마는 평소 대비로 거르지 않습니다 (2026-12-03).
   *
   * 기준선은 매일 나오는 반도체·2차전지가 늘 맨 위를 차지하지 않게 하려는 것인데, 며칠째 이어지면서
   * 오늘 새 사건이 붙은 테마까지 같이 눌렀습니다. 12/03 아침 양자암호(새벽 美 NSA '양자내성암호
   * 즉시 전환' 권고)와 스테이블코인(당일 국회 디지털자산기본법 공청회)은 지난 5일 내내 기사가 많아
   * '늘어난 양'이 작았고, 07:35 알림은 수자원·SNS를 보냈습니다. 그날 국내는 양자(엑스게이트 +12.8%)와
   * 스테이블코인(코나아이 상한가)이 움직였습니다.
   *
   * 그래서 정책·규제·발표를 가리키는 제목이 있는 테마를 따로 최대 두 개 올리고, 07:20 美 테마 알림이
   * 걸린 짝의 국내 테마도 같이 올립니다. 순위는 사건 제목 수, 다음 기사 수입니다.
   */
  const events = themeNames
    // 테마 이름 자체에 사건 낱말이 든 테마(…계획 발표 등)는 제목의 그 낱말로 걸린 것이라 뺍니다.
    .filter((theme) => !rankedThemes.has(theme) && !eventPattern.test(theme))
    .map((theme) => {
      // 사전 매칭(themeHits)이 아니라 테마 이름·별칭이 제목에 그대로 든 사건 기사만 셉니다. 사전 매칭은
      // 낱말 일부로도 걸려 '시스템'으로 냉각시스템, 예산 기사로 폐기물처리가 올라왔고(12/03 재현),
      // 반대로 '디지털자산법 공방'처럼 테마 이름 없이 쓴 스테이블코인 기사는 못 잡았습니다.
      const tokens = themeNameTokens(theme);
      const words = eventWords.filter((entry) => entry.theme === theme);
      const eventItems = tonightAll.filter((article) =>
        (eventPattern.test(article.headline) && tokens.some((token) => article.headline.includes(token)))
        || words.some((entry) => matchesEvent(entry, article.headline)));
      const usual = (baseline.get(theme) ?? 0) / baselineNights;

      /* 사건 제목 수를 평소 기사량으로도 나눠 같은 건수끼리 순서를 정합니다. 그냥 세면 기사가 원래
         하루 90건인 데이터센터가 '인허가' 두 건으로 늘 이깁니다. */
      const companions = words.flatMap((entry) => entry.companions);

      return { companions, eventItems, eventScore: eventItems.length / (usual + 2), items: tonight.get(theme) ?? [], theme };
    })
    .filter((item) => item.eventItems.length >= 1)
    .sort((a, b) => b.eventItems.length - a.eventItems.length || b.eventScore - a.eventScore)
    // 같은 사건 기사로 걸린 쌍둥이 테마(전기차 / 전기차(충전소))는 하나만 둡니다.
    .filter((item, index, list) => list.findIndex((other) => other.eventItems[0]?.headline === item.eventItems[0]?.headline) === index)
    .slice(0, eventLimit);
  const usExtra = usThemes
    .filter((entry) => !rankedThemes.has(entry.theme) && !events.some((item) => item.theme === entry.theme))
    .map((entry) => ({ eventItems: [], items: tonight.get(entry.theme) ?? [], theme: entry.theme, usReason: entry.reason }));
  const picked = [...ranked, ...events.map((item) => ({ ...item, event: true })), ...usExtra.map((item) => ({ ...item, event: true }))];

  if (!picked.length) return [];

  const { rows: members } = await query(config, `
    SELECT m.theme_name, u.name, u.turnover::float8 AS turnover, u.change_rate::float8 AS change_rate, u.market_cap::float8 AS market_cap
      FROM kr_theme_members m
      JOIN kr_daily_universe u ON u.symbol = m.symbol
       AND u.session_date = (SELECT max(session_date) FROM kr_daily_universe WHERE session_date <= $2::date)
     WHERE m.theme_name = ANY($1) AND coalesce(u.trade_halted, false) = false
     ORDER BY u.turnover DESC NULLS LAST`, [picked.flatMap((item) => [item.theme, ...(item.companions ?? [])]), previous]);

  return picked.map((item) => ({
    ...item,
    baseline: (baseline.get(item.theme) ?? 0) / baselineNights,
    // 같이 움직인 테마는 중소형 대표 셋만. LNG는 조선·가스공사 같은 대형이 거래대금 위를 차지하는데
    // 12/16 움직인 건 디티에스 같은 소형이었습니다.
    companions: (item.companions ?? []).map((theme) => ({
      members: pickThemeMembers(members.filter((row) => row.theme_name === theme), { large: 0, total: 3 }).filter((row) => row.size !== "대형"),
      theme
    })),
    members: pickThemeMembers(members.filter((row) => row.theme_name === item.theme), { total: memberLimit })
  }));
}

/*
 * 07:20 美 테마 전이 알림(us-theme-alert)이 오늘 걸렸으면 짝지은 국내 테마. 그 알림은
 * alert_sent 메모에 '양자 +12.4'처럼 묶음 이름을 남기므로 이름으로 짝을 찾습니다.
 */
export async function loadUsThemeEvents(config, day) {
  const sent = await loadAlertSent(config, "us_theme", day);
  const note = [...sent.values()].map((row) => row.note ?? "").join(" ");

  if (!note || note.includes("방아쇠 없음")) return [];

  return usThemeBaskets
    .filter((basket) => note.includes(basket.label))
    .flatMap((basket) => usThemeSurvivors
      .filter((survivor) => survivor.basket === basket.id)
      .map((survivor) => ({ reason: `美 ${basket.label} 묶음 방아쇠`, theme: survivor.theme })));
}

const clock = (date) => date.toLocaleTimeString("ko-KR", { hour: "2-digit", hour12: false, minute: "2-digit", timeZone: "Asia/Seoul" });

/*
 * 어제 장중에 보낸 테마 재료를 다시 적습니다.
 *
 * 사용자(11/26): "장중에 나왔는데 다음날 오른 것도 있어, 하락장이었을 때고." 같은 재료가
 * 상승장에선 묻혔다가 다음 하락장에 다시 켜지는 일이 있었습니다(화장품 한중 FTA: 11/24 상승장
 * 초과 +1.2뿐 → 11/25 하락장 쏠림 1위, memory trader-brain). 장중 알림은 하루 한 번이라 그 다음
 * 날엔 아무도 다시 말해 주지 않습니다. 어제 종가 등락을 같이 적어 "어제 얼마나 반영됐나"를 봅니다.
 */
export async function loadYesterdayIntradayThemes(config, previous) {
  const sent = await loadAlertSent(config, "intraday_theme", previous);

  if (!sent.size) return [];

  const themes = [...sent.keys()];
  const { rows } = await query(config, `
    SELECT theme_name, symbol FROM kr_theme_members WHERE theme_name = ANY($1)`, [themes]);
  const symbolsOf = new Map(themes.map((theme) => [theme, Array.isArray(customThemeGroups[theme]) ? [...customThemeGroups[theme]] : []]));

  for (const row of rows) symbolsOf.get(row.theme_name)?.push(row.symbol);

  const { rows: bars } = await query(config, `
    SELECT symbol, name, change_rate::float8 AS change_rate, turnover::float8 AS turnover, market_cap::float8 AS market_cap
      FROM kr_daily_universe WHERE session_date = $1::date AND symbol = ANY($2)`, [previous, [...new Set([...symbolsOf.values()].flat())]]);
  const barOf = new Map(bars.map((row) => [row.symbol, row]));

  return themes.map((theme) => {
    const members = (symbolsOf.get(theme) ?? []).map((symbol) => barOf.get(symbol)).filter(Boolean);

    return {
      at: sent.get(theme).sentAt,
      headline: sent.get(theme).note,
      members: pickThemeMembers(members, { large: 1, total: 4 }),
      theme
    };
  });
}

export function morningThemeMessage(day, themes, carried = []) {
  const weekday = new Date(`${day}T12:00:00+09:00`).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", weekday: "short" });
  const lines = [`[아침 테마 재료] ${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}(${weekday}) · 밤사이 테마 전체를 가리킨 기사`, ""];

  themes.forEach((item, index) => {
    if (item.event) {
      // 며칠째 이어져 평소 대비로는 안 뜨지만 오늘 새 사건이 붙은 테마(12/03 양자·스테이블코인).
      const reason = item.usReason ? ` · ${item.usReason}` : "";

      lines.push(`${index + 1}. ⚡ ${item.theme} — 사건 붙은 테마 · 기사 ${item.items.length}건(평소 ${item.baseline.toFixed(1)})${reason}`);

      for (const article of (item.eventItems?.length ? item.eventItems : item.items).slice(-2)) {
        lines.push(`   ${clock(article.at)} ${article.headline.slice(0, 70)}`);
      }
    } else {
      lines.push(`${index + 1}. ${item.theme} — 기사 ${item.items.length}건(평소 ${item.baseline.toFixed(1)}) · 첫 ${clock(item.items[0].at)}`);

      for (const article of item.items.slice(-2)) lines.push(`   ${clock(article.at)} ${article.headline.slice(0, 70)}`);
    }

    if (item.members.length) {
      lines.push(`   종목(어제 거래대금 순): ${themeMembersLine(item.members)}`);
    }

    for (const companion of item.companions ?? []) {
      if (companion.members.length) lines.push(`   같이 묶인 ${companion.theme}: ${themeMembersLine(companion.members)}`);
    }

    lines.push("");
  });

  if (carried.length) {
    lines.push("어제 장중에 뜬 테마 재료(하락장엔 다음 날 다시 켜지는 일이 있었음):");

    for (const item of carried) {
      const moves = themeMembersLine(item.members);

      lines.push(`· ${item.theme} (${clock(new Date(item.at))})${moves ? ` — 어제 종가 ${moves}` : ""}`);
      if (item.headline) lines.push(`   ${String(item.headline).slice(0, 70)}`);
    }

    lines.push("");
  }

  lines.push("네이버 테마 사전과 기사 제목을 맞춘 것입니다(이름 추정 아님). 사라는 알림이 아니고, 성적은 아직 재 본 적이 없습니다.");

  return lines.join("\n");
}

/*
 * 밤사이 테마 재료를 스냅샷(board.json)에 싣습니다 (2026-12-03).
 *
 * 07:30 클라우드 아침 시황은 DB를 못 보고 스냅샷만 읽습니다. 사용자(12/03): "스테이블 코인뿐만 아니라
 * 다른 테마들에 대한 이슈들도 잘 떠서 분석해서 시황으로 내보내줘야돼." 07:35 알림이 고르는 것과 같은
 * 목록(평소보다 기사가 늘어난 테마 + ⚡ 사건 붙은 테마 + 美 테마 방아쇠 짝)을 넘겨, 시황이 테마마다
 * 기사 제목과 종목을 보고 이야기를 쓰게 합니다. 스냅샷이 10분마다 만들어지므로 9분 캐시.
 */
let boardCache = { at: 0, value: [] };

export async function loadMorningThemeBoard(config) {
  const now = new Date();
  const minute = seoulMinuteNow(now);
  // 한 번에 20초쯤 걸립니다(6일치 기사 × 테마 사전). 아침 시황 직전에만 자주 갱신합니다.
  const maxAge = minute >= 6 * 60 + 30 && minute < 7 * 60 + 40 ? 9 * 60_000 : 30 * 60_000;

  if (Date.now() - boardCache.at < maxAge) return boardCache.value;

  const window = upcomingWindow(await sessionsAsOf(config, now), now);
  const usThemes = await loadUsThemeEvents(config, sessionDate("KR", now)).catch(() => []);
  const themes = await loadMorningThemes(config, { from: window.from, previous: window.previous, to: now, usThemes });
  const value = themes.map((item) => ({
    articles: item.items.length,
    event: Boolean(item.event),
    headlines: (item.eventItems?.length ? item.eventItems : item.items).slice(-3)
      .map((article) => ({ at: article.at.toISOString(), headline: article.headline.slice(0, 120) })),
    members: item.members.map((row) => ({ changeRate: Number(row.change_rate), name: row.name, size: row.size })),
    theme: item.theme,
    usReason: item.usReason ?? null,
    usual: Number(item.baseline.toFixed(1))
  }));

  boardCache = { at: Date.now(), value };

  return value;
}
