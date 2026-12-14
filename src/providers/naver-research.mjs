import { query } from "../db/client.mjs";
import { fetchJson } from "../http.mjs";
import { loadAlertSent, markAlertSent } from "./alert-sent.mjs";
import { notify, notifyConfigured } from "./notify.mjs";
import { sessionDate } from "./market-session.mjs";

/**
 * 증권사 리포트 -- 네이버 증권 리서치 목록을 모으고, 아침에 한 통으로 알립니다.
 *
 * 2026-12-14 사용자: 증권사·해외 금융사 리포트를 볼 곳이 있나 → 네이버 리서치를 매일
 * 모아 아침 알림에 넣는 안에 "원한다". 계기는 같은 날 07:41 SK증권 "보안株, 산업의
 * 전환점" 리포트였습니다. 우리는 한투 뉴스 제목(-SK)으로만 봤고, 개장 뒤 보안 묶음에
 * 30분 만에 1천억이 몰렸습니다.
 *
 * 네이버 증권이 새 화면(Next.js)으로 바뀌어 예전 company_list.naver 표는 비었습니다.
 * 화면이 부르는 JSON 두 개를 씁니다(2026-12-14 확인).
 *   목록 m.stock.naver.com/front-api/research/list?category=…  (writeDate는 날짜만, 시각 없음)
 *   상세 m.stock.naver.com/api/research/{category}/{id}        (의견·목표가·작성일 주가·요약)
 * 목록의 조회수는 수집할 때마다 갱신합니다. 아침 알림은 그 조회수로 줄을 세웁니다 --
 * 무엇이 "테마성"인지 규칙으로 고르기보다 그 시각까지 사람들이 많이 연 순서가 정직합니다.
 */

const base = "https://m.stock.naver.com";
const headers = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", Referer: "https://m.stock.naver.com/research" };

// daily(시황)는 한 줄짜리 일일 시황이라 뺍니다. debenture(채권)는 주식 판단과 멀어 뺍니다.
export const researchCategories = ["company", "industry", "invest", "economy"];
const detailCategories = new Set(["company", "industry"]);

const collectIntervalMs = 20 * 60 * 1000;
const detailPaceMs = 400;
const detailLimit = 60;

let lastCollectAt = 0;
let collecting = false;

/** 20분마다, 06:00~19:00. 리포트는 아침에 몰리고 장중에도 띄엄띄엄 올라옵니다. */
export function startResearchCollect(config, minute) {
  if (collecting || minute < 6 * 60 || minute >= 19 * 60) return;
  if (Date.now() - lastCollectAt < collectIntervalMs) return;

  lastCollectAt = Date.now();
  collecting = true;
  collectNaverResearch(config)
    .then((saved) => { if (saved > 0) console.log(`collector: ${saved} new research reports`); })
    .catch((error) => console.warn("collector: research collect failed", error instanceof Error ? error.message : error))
    .finally(() => { collecting = false; });
}

export async function collectNaverResearch(config) {
  let inserted = 0;

  for (const category of researchCategories) {
    const data = await fetchJson(`${base}/front-api/research/list?category=${category}&page=1&pageSize=50`, { headers, timeoutMs: 8000 });
    const rows = Array.isArray(data?.result) ? data.result : [];

    for (const row of rows) {
      const parsed = parseListRow(category, row);

      if (!parsed) continue;

      // xmax = 0 이면 새로 들어간 줄, 아니면 조회수만 갱신된 줄입니다.
      const { rows: [result] } = await query(config, `
        INSERT INTO kr_research_reports (category, research_id, write_date, broker, title, item_code, item_name, read_count, read_count_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
        ON CONFLICT (category, research_id) DO UPDATE SET read_count = EXCLUDED.read_count, read_count_at = now()
        RETURNING (xmax = 0) AS inserted`,
      [parsed.category, parsed.researchId, parsed.writeDate, parsed.broker, parsed.title, parsed.itemCode, parsed.itemName, parsed.readCount]);

      if (result?.inserted) inserted += 1;
    }
  }

  await fillDetails(config);

  return inserted;
}

export function parseListRow(category, row) {
  const researchId = Number(row?.researchId);
  const writeDate = String(row?.writeDate ?? "");

  if (!Number.isInteger(researchId) || !/^\d{4}-\d{2}-\d{2}$/.test(writeDate) || !row?.title) return null;

  return {
    broker: String(row.brokerName ?? "").trim() || null,
    category,
    itemCode: row.itemCode ? String(row.itemCode) : null,
    itemName: row.itemName ? String(row.itemName).trim() : null,
    readCount: toInteger(row.readCount),
    researchId,
    title: String(row.title).trim(),
    writeDate
  };
}

async function fillDetails(config) {
  const { rows } = await query(config, `
    SELECT category, research_id FROM kr_research_reports
    WHERE NOT detail_fetched AND category = ANY($1) AND write_date >= current_date - 3
    ORDER BY write_date DESC, research_id DESC
    LIMIT ${detailLimit}`, [[...detailCategories]]);

  for (const row of rows) {
    try {
      const data = await fetchJson(`${base}/api/research/${row.category}/${row.research_id}`, { headers, timeoutMs: 8000 });
      const detail = parseDetail(data?.researchContent);

      await query(config, `
        UPDATE kr_research_reports SET opinion = $3, goal_price = $4, price_at_write = $5, summary = $6, attach_url = $7, sector = $8, detail_fetched = true
        WHERE category = $1 AND research_id = $2`,
      [row.category, row.research_id, detail.opinion, detail.goalPrice, detail.priceAtWrite, detail.summary, detail.attachUrl, detail.sector]);
    } catch (error) {
      // 하나가 막혀도 다음 틱에 다시 시도합니다. 계속 막히면 목록 줄만으로도 알림은 나갑니다.
      console.warn(`research detail ${row.category}/${row.research_id} failed`, error instanceof Error ? error.message : error);
      break;
    }

    await new Promise((wait) => setTimeout(wait, detailPaceMs));
  }
}

export function parseDetail(content) {
  const opinion = String(content?.opinion ?? "").trim();

  return {
    attachUrl: content?.attachUrl ? String(content.attachUrl) : null,
    goalPrice: toInteger(content?.goalPrice),
    opinion: opinion && opinion !== "없음" ? opinion : null,
    priceAtWrite: toInteger(content?.priceAtWriteDate),
    // 산업 리포트의 category는 '미디어'·'반도체' 같은 업종 이름입니다(목록에는 없음).
    sector: content?.category ? String(content.category).trim() : null,
    summary: stripHtml(content?.content).slice(0, 1500) || null
  };
}

export function stripHtml(html) {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function toInteger(value) {
  const number = Number(String(value ?? "").replace(/,/g, ""));

  return Number.isFinite(number) && number > 0 ? Math.round(number) : null;
}

/* ---------- 아침 알림 ---------- */

const kind = "kr_research";
const startMinute = 8 * 60 + 20;
const stopMinute = 8 * 60 + 45;
const companyLimit = 12;
const otherLimit = 8;

let alerting = false;

/**
 * 08:20 한 통. 사용자 첫 확인이 08:30이고, 리포트는 07~08시에 대부분 올라옵니다.
 * 07:30~08:00 알림들 뒤에 두어 오늘 아침 올라온 것이 충분히 쌓인 뒤 보냅니다.
 */
export async function notifyResearch(config, { minute, url } = {}) {
  if (alerting || !notifyConfigured(config) || minute < startMinute || minute >= stopMinute) return 0;

  const today = sessionDate("KR");
  const weekday = new Date(`${today}T12:00:00+09:00`).getUTCDay();

  if (weekday === 0 || weekday === 6) return 0;

  alerting = true;

  try {
    if ((await loadAlertSent(config, kind, today)).has("done")) return 0;

    // 알림 직전에 한 번 더 받아 조회수와 새 리포트를 맞춥니다.
    await collectNaverResearch(config).catch((error) => console.warn("research collect before alert failed", error instanceof Error ? error.message : error));

    const rows = await loadResearchOn(config, today);

    if (!rows.length) {
      await markAlertSent(config, kind, today, "done", { note: "리포트 없음" });

      return 0;
    }

    if (!await notify(config, { text: researchMessage(today, rows, { url }), url: null })) return 0;

    await markAlertSent(config, kind, today, "done", { note: `${rows.length}건` });
    console.log(`알림: 증권사 리포트 ${rows.length}건`);

    return rows.length;
  } catch (error) {
    console.warn("research alert failed", error instanceof Error ? error.message : error);

    return 0;
  } finally {
    alerting = false;
  }
}

export async function loadResearchOn(config, day) {
  const { rows } = await query(config, `
    SELECT category, research_id AS "researchId", broker, title, item_code AS "itemCode", item_name AS "itemName", sector,
           opinion, goal_price AS "goalPrice", price_at_write AS "priceAtWrite", read_count AS "readCount"
    FROM kr_research_reports
    WHERE write_date = $1
    ORDER BY read_count DESC NULLS LAST, research_id DESC`, [day]);

  return rows.map((row) => ({
    ...row,
    goalPrice: row.goalPrice === null ? null : Number(row.goalPrice),
    priceAtWrite: row.priceAtWrite === null ? null : Number(row.priceAtWrite)
  }));
}

const categoryLabels = { company: "종목", economy: "경제", industry: "산업", invest: "전략" };

/** 순수 함수. 줄은 이미 조회수 순으로 옵니다. */
export function researchMessage(day, rows, { url = null } = {}) {
  const weekday = new Date(`${day}T12:00:00+09:00`).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", weekday: "short" });
  const counts = Object.entries(categoryLabels)
    .map(([category, label]) => [label, rows.filter((row) => row.category === category).length])
    .filter(([, count]) => count > 0)
    .map(([label, count]) => `${label} ${count}`);
  const lines = [`[리포트] 오늘 증권사 리포트 · ${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} (${weekday}) · ${counts.join(" · ")}`, ""];
  const companies = rows.filter((row) => row.category === "company");
  const others = rows.filter((row) => row.category === "industry" || row.category === "invest");

  if (companies.length) {
    lines.push("📈 종목 (조회수 순)");

    for (const row of companies.slice(0, companyLimit)) lines.push(`• ${companyLine(row)}`);

    if (companies.length > companyLimit) lines.push(`  외 ${companies.length - companyLimit}건`);

    lines.push("");
  }

  if (others.length) {
    lines.push("🏭 산업·전략 (조회수 순)");

    for (const row of others.slice(0, otherLimit)) {
      lines.push(`• ${row.sector ? `[${row.sector}] ` : ""}${row.title} · ${shortBroker(row.broker)}`);
    }

    if (others.length > otherLimit) lines.push(`  외 ${others.length - otherLimit}건`);

    lines.push("");
  }

  lines.push("조회수는 알림 시각 기준. 목표가 괄호는 작성일 주가 대비. 리포트 = 매수 신호 아님.");
  lines.push("원문: m.stock.naver.com/research");

  if (url) lines.push(url);

  return lines.join("\n");
}

export function companyLine(row) {
  const parts = [`${row.itemName ?? row.itemCode ?? "?"} — ${row.title}`, shortBroker(row.broker)];

  if (row.opinion || row.goalPrice) {
    const upside = row.goalPrice && row.priceAtWrite ? ` (${formatSigned((row.goalPrice / row.priceAtWrite - 1) * 100)}%)` : "";

    parts.push([row.opinion, row.goalPrice ? `${row.goalPrice.toLocaleString("ko-KR")}${upside}` : null].filter(Boolean).join(" "));
  }

  return parts.join(" · ");
}

function shortBroker(broker) {
  return String(broker ?? "?").replace(/(투자)?증권$/, "").replace(/금융투자$/, "") || "?";
}

function formatSigned(value) {
  const rounded = Math.round(value);

  return `${rounded > 0 ? "+" : ""}${rounded}`;
}
