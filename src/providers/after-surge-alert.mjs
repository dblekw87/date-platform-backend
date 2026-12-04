import { isEtfLike } from "./themes.mjs";
import { loadAlertSent, markAlertSent } from "./alert-sent.mjs";
import { loadKrFluctuationRank, loadKrOvertimeRank } from "./kis.mjs";
import { notify, notifyConfigured } from "./notify.mjs";
import { query } from "../db/client.mjs";
import { sessionDate } from "./market-session.mjs";

/**
 * 저녁 NXT 애프터마켓 급등을 그때그때 알립니다 (2026-12-03).
 *
 * 12/02 17:42 "[속보] 코나아이, 애프터마켓서 돌연 급등 VI 발동" 기사가 나왔고 다음날 코나아이는
 * 상한가였습니다(재료: 지역화폐 예산 2.6조, 23:39 예산안 통과). 우리에겐 그 저녁 코나아이 표본이
 * 0건이었습니다 -- 저녁 표본(collector sampleAfterHours)은 **낮 순위에 든 종목만** 따라가고,
 * 17:10 저녁 재료 점검도 그 표본만 읽어서 낮에 조용하다 저녁에 뛴 종목은 구조적으로 안 보입니다.
 * 사용자(12/03): "코나아이는 상한가 찍었는데 그것도 단독 재료가 있었는데" → "응 진행해줘".
 *
 * 그래서 15:50~19:55에 3분마다 NXT 등락률 순위(코스피·코스닥 각 30)를 직접 묻고, 오늘 종가보다
 * 크게 오른 종목을 그 종목 이름이 든 오늘 기사와 함께 한 번씩 보냅니다.
 *
 * **사라는 알림이 아닙니다.** 애프터가 종가 +5% 위인 추격은 다음날 본전 이하였습니다(57건,
 * memory krx-after-market). 이 알림은 "무슨 재료가 저녁에 터졌나"를 아침 전에 보이려는 것입니다.
 */

const kind = "after_surge";
const startMinute = 15 * 60 + 50;
const stopMinute = 19 * 60 + 55;
const intervalMs = 3 * 60_000;
/*
 * 책마다 문턱이 다릅니다. NXT 애프터(15:40~20:00)는 종가 대비 상한이 없어 +8%·3억.
 * KRX 시간외 단일가(16:00~18:00)는 종가 ±10%가 한계라 +5%·1억 -- 12/03 한컴위드 +10.2·
 * 에스피소프트 +9.5가 이 책이었습니다(2026-12-04 추가).
 */
const books = {
  krx: { closeMinute: 18 * 60 + 5, label: "KRX 시간외", minRise: 5, minTurnover: 100_000_000, openMinute: 16 * 60 },
  nxt: { closeMinute: 19 * 60 + 55, label: "NXT 애프터", minRise: 8, minTurnover: 300_000_000, openMinute: 15 * 60 + 50 }
};
let keysLoggedOn = null;

let running = false;
let lastRunAt = 0;

export function afterSurgeDue(minute) {
  return minute >= startMinute && minute < stopMinute;
}

export async function notifyAfterSurges(config, { minute, url } = {}) {
  if (running || !notifyConfigured(config) || !afterSurgeDue(minute) || Date.now() - lastRunAt < intervalMs) return 0;

  running = true;
  lastRunAt = Date.now();

  try {
    const day = sessionDate("KR");
    const surges = await loadAfterSurges(config, day, minute);
    const sent = await loadAlertSent(config, kind, day);
    const fresh = surges.filter((row) => !sent.has(row.symbol));

    // 조용한 날에도 돌고 있는지 보이게 한 줄 남깁니다(12/03 첫날 0건이라 돌았는지 알 수 없었음).
    console.log(`collector: after surge check · ${surges.scanned ?? 0}종목 조회 · 후보 ${surges.length} · 새로 ${fresh.length}`);

    if (!fresh.length) return 0;

    const ok = await notify(config, { text: afterSurgeMessage(fresh), url });

    if (!ok) return 0;

    for (const row of fresh) {
      await markAlertSent(config, kind, day, row.symbol, { note: `${row.name} ${row.vsClose.toFixed(1)}%` });
    }

    console.log(`알림: 애프터 급등 · ${fresh.map((row) => row.name).join(", ")}`);

    return fresh.length;
  } catch (error) {
    console.warn("after surge alert failed", error instanceof Error ? error.message : error);

    return 0;
  } finally {
    running = false;
  }
}

export async function loadAfterSurges(config, day, minute = startMinute) {
  const rows = [];

  if (minute >= books.nxt.openMinute && minute < books.nxt.closeMinute) {
    const ranked = await loadKrFluctuationRank(config, "NX").catch(() => []);

    for (const item of ranked) {
      rows.push({
        book: "nxt",
        name: String(item.hts_kor_isnm ?? "").trim(),
        price: Number(item.stck_prpr),
        symbol: String(item.mksc_shrn_iscd ?? "").trim(),
        turnover: Number(item.acml_tr_pbmn)
      });
    }
  }

  if (minute >= books.krx.openMinute && minute < books.krx.closeMinute) {
    const ranked = await loadKrOvertimeRank(config).catch(() => []);

    if (ranked.length && keysLoggedOn !== day) {
      keysLoggedOn = day;
      console.log(`collector: KRX 시간외 순위 필드 · ${ranked[0].keys.join(",")}`);
    }

    for (const item of ranked) rows.push({ ...item, book: "krx" });

    /*
     * 순위 API가 비어 오므로 우리 표본으로 메웁니다 (2026-12-04). 첫날 16:00~17:11에 파라미터를
     * 여섯 가지로 바꿔 물어도 FHPST02340000은 '정상처리'에 output2 0행이었습니다. 수집기는 저녁마다
     * 낮 순위 종목·재료 감시 종목을 KRX 시간외로 따로 찍어 두므로(kis:after:krx, collector
     * sampleAfterHours) 그 최신값을 씁니다. 12/03 한컴위드·에스피소프트도 이 표본에 있었습니다.
     * 낮에 안 보인 종목은 여전히 못 봅니다. 표본의 등락률은 전일 종가 기준이라 오늘 종가 기준
     * 가격으로 바꿔 넣고, 거래대금은 낮 거래까지 누적이라 문턱(1억)은 사실상 걸리지 않습니다.
     */
    const { rows: samples } = await query(config, `
      SELECT DISTINCT ON (s.symbol) s.symbol, u.name, s.turnover::float8 AS turnover,
             u.close_price * (1 + s.change_rate / 100) / (1 + u.change_rate / 100) AS price
        FROM market_price_samples s
        JOIN kr_daily_universe u ON u.symbol = s.symbol AND u.session_date = s.session_date
       WHERE s.session_date = $1::date AND s.source = 'kis:after:krx'
         AND s.observed_at >= now() - interval '10 minutes' AND u.close_price > 0
       ORDER BY s.symbol, s.observed_at DESC`, [day]);

    for (const row of samples) {
      if (!ranked.some((item) => item.symbol === row.symbol)) {
        rows.push({ book: "krx", name: row.name, price: Number(row.price), symbol: row.symbol, turnover: Number(row.turnover) });
      }
    }
  }

  const usable = rows.filter((row) => row.symbol && row.price > 0 && row.name && !isEtfLike(row.name));

  if (!usable.length) return Object.assign([], { scanned: 0 });

  // 순위의 등락률은 전일 종가 기준이라 쓰지 않고, 오늘 KRX 종가와 직접 견줍니다. 잘못된 가격 필드를
  // 읽어도(예: 종가 그대로) 종가 대비 0%가 되어 알림이 나가지 않습니다.
  const { rows: closes } = await query(config, `
    SELECT symbol, close_price::float8 AS close_price, change_rate::float8 AS close_rate, market_cap::float8 AS market_cap
      FROM kr_daily_universe WHERE session_date = $1::date AND symbol = ANY($2)`, [day, [...new Set(usable.map((row) => row.symbol))]]);
  const closeOf = new Map(closes.map((row) => [row.symbol, row]));
  const best = new Map();

  for (const row of usable) {
    const close = closeOf.get(row.symbol);

    if (!(close?.close_price > 0)) continue;

    const rule = books[row.book];
    const vsClose = (row.price / close.close_price - 1) * 100;

    if (vsClose < rule.minRise || row.turnover < rule.minTurnover) continue;

    const entry = { ...row, bookLabel: rule.label, closeRate: close.close_rate, marketCap: close.market_cap, vsClose };

    if (!best.has(row.symbol) || best.get(row.symbol).vsClose < vsClose) best.set(row.symbol, entry);
  }

  const surges = [...best.values()].sort((a, b) => b.vsClose - a.vsClose);

  for (const row of surges) row.headlines = await loadTodayHeadlines(config, row.name, day);

  return Object.assign(surges, { scanned: usable.length });
}

async function loadTodayHeadlines(config, name, day) {
  const { rows } = await query(config, `
    SELECT published_at, headline FROM market_news_items
     WHERE published_at >= ($1::date - interval '1 day' + interval '15 hours 30 minutes') AT TIME ZONE 'Asia/Seoul'
       AND position($2 in headline) > 0
     ORDER BY published_at DESC LIMIT 3`, [day, name]);

  return rows;
}

const signed = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(1)}`;
const eok = (value) => `${Math.round((value ?? 0) / 1e8).toLocaleString("ko-KR")}억`;
const clock = (date) => new Date(date).toLocaleTimeString("ko-KR", { hour: "2-digit", hour12: false, minute: "2-digit", timeZone: "Asia/Seoul" });

export function afterSurgeMessage(rows) {
  const lines = [`[애프터 급등] ${clock(new Date())} · 장 마감 뒤 오늘 종가보다 크게 뛴 종목`, ""];

  for (const row of rows) {
    const cap = row.marketCap ? ` · 시총 ${eok(row.marketCap)}` : "";
    const close = row.closeRate == null ? "" : ` · 종가 ${signed(row.closeRate)}%`;

    lines.push(`${row.name} ${row.symbol}${cap}${close}`);
    lines.push(`   ${row.bookLabel ?? "NXT 애프터"} 종가 대비 ${signed(row.vsClose)}% · 거래 ${eok(row.turnover)}`);

    if (row.headlines.length) {
      for (const item of row.headlines) lines.push(`   ${clock(item.published_at)} ${String(item.headline).slice(0, 70)}`);
    } else {
      lines.push("   기사 아직 못 찾음 — 재료를 확인해 볼 자리");
    }

    lines.push("");
  }

  lines.push("사라는 알림이 아닙니다. 실측: 애프터가 종가 +5% 위인 추격은 다음날 본전 이하(57건). 저녁에 무슨 재료가 터졌는지 보려는 알림입니다.");

  return lines.join("\n");
}
