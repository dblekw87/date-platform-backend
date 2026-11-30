import { classifyUsThemeReason, reasonLabels } from "./us-theme-reason.mjs";
import { fetchJson } from "../http.mjs";
import { isKrMarketOpen } from "./kis.mjs";
import { loadAlertSent, markAlertSent } from "./alert-sent.mjs";
import { notify, notifyConfigured } from "./notify.mjs";
import { query } from "../db/client.mjs";
import { sessionDate } from "./market-session.mjs";
import { usMarketSymbol, usThemeBaskets, usThemeSurvivors } from "./us-theme-baskets.mjs";

/**
 * 07:20 한 통: 어젯밤 미국 테마 묶음 중 **측정에서 살아남은 것**이 크게 뛰었으면 짝지은 국내 테마를.
 *
 * 2026-11-30 사용자: "미국도 섹터를 전부 다 묶음으로 봐야 할 것 같은데 … 살아남은 테마섹터만
 * 묶어서 보내주고". 41개 묶음·66짝을 2025-01~2026-11로 쟀고 11짝이 살아남았습니다
 * (us-theme-baskets.mjs의 usThemeSurvivors, 가짜 측정 0개).
 *
 * 방아쇠는 묶음 평균 − SPY가 그 묶음 평소 변동의 2배(cut) 이상인 밤입니다. 아무것도 안 걸린
 * 날은 보내지 않습니다. 반도체(SOX)·전력·광통신·BTC는 기존 us-night-triggers가 맡습니다.
 *
 * 재료 분류(us-theme-reason.mjs)는 **참고로만** 붙입니다. 살아남은 짝의 2026-08~ 밤 25건을
 * 분류해 보니 '정책·업계'(15건 종가 +2.28)와 '묶음 동반'(9건 +3.82)이 둘 다 플러스였고
 * '회사 개별'은 0건이라, 분류로 거를 근거가 아직 없습니다.
 *
 * 한계(알림에도 적음): 11/30 양자처럼 **한 종목만** 뛴 밤(SEALSQ +22%, 묶음 평균은 cut 아래)은
 * 이 방아쇠가 못 잡습니다. 사라는 알림이 아닙니다.
 */
const kind = "us_theme";
const startMinute = 7 * 60 + 20;
const stopMinute = 7 * 60 + 35;
const browserUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

let running = false;

async function lastSession(symbol) {
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10d&interval=1d`;
  const data = await fetchJson(url, { headers: { "User-Agent": browserUserAgent }, timeoutMs: 8000 });
  const result = data?.chart?.result?.[0];
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  const offset = result?.meta?.gmtoffset ?? -18000;
  const bars = (result?.timestamp ?? [])
    .map((stamp, index) => ({ close: closes[index], day: new Date((stamp + offset) * 1000).toISOString().slice(0, 10) }))
    .filter((bar) => typeof bar.close === "number" && bar.close > 0);

  if (bars.length < 2) return null;

  return { change: (bars.at(-1).close / bars.at(-2).close - 1) * 100, day: bars.at(-1).day, symbol };
}

/**
 * Last US night per surviving basket. Pure read -- no alert is sent, so the morning
 * learning cron and tests can call it safely.
 */
export async function loadUsThemeNight() {
  const basketIds = [...new Set(usThemeSurvivors.map((item) => item.basket))];
  const baskets = usThemeBaskets.filter((basket) => basketIds.includes(basket.id));
  const symbols = [...new Set([usMarketSymbol, ...baskets.flatMap((basket) => basket.symbols)])];
  const settled = await Promise.allSettled(symbols.map(lastSession));
  const quotes = new Map(settled.filter((item) => item.status === "fulfilled" && item.value).map((item) => [item.value.symbol, item.value]));
  const market = quotes.get(usMarketSymbol);

  if (!market) return { day: null, rows: [] };

  const rows = baskets.map((basket) => {
    const fresh = basket.symbols.map((symbol) => quotes.get(symbol)).filter((quote) => quote && quote.day === market.day);

    if (fresh.length < Math.min(2, basket.symbols.length)) return null;

    const mean = fresh.reduce((sum, quote) => sum + quote.change, 0) / fresh.length;
    const survivors = usThemeSurvivors.filter((item) => item.basket === basket.id);
    const cut = survivors[0].cut;

    return {
      basket,
      cut,
      fired: mean - market.change >= cut,
      mean,
      movers: fresh.filter((quote) => quote.change >= 5).sort((a, b) => b.change - a.change),
      relative: mean - market.change,
      survivors
    };
  }).filter(Boolean);

  return { day: market.day, market: market.change, rows };
}

async function krLeaders(config, themeName, limit = 3) {
  const { rows } = await query(config, `
    SELECT u.name, u.change_rate::float8 r, u.turnover::float8 t
      FROM kr_daily_universe u
     WHERE u.session_date = (SELECT max(session_date) FROM kr_daily_universe)
       AND u.symbol IN (SELECT symbol FROM kr_theme_membership WHERE theme_name = $1)
       AND NOT u.trade_halted
     ORDER BY u.turnover DESC NULLS LAST LIMIT $2`, [themeName, limit]);

  return rows.map((row) => row.name);
}

const signed = (value) => `${value > 0 ? "+" : ""}${value.toFixed(1)}`;

export async function usThemeMessage(config, night, today) {
  const lines = [`🇺🇸→🇰🇷 미국 테마 전이 · ${today} (미국 ${night.day} 밤, SPY ${signed(night.market)}%)`];

  for (const row of night.rows.filter((item) => item.fired)) {
    const movers = row.movers.slice(0, 4).map((quote) => `${quote.symbol} ${signed(quote.change)}`).join(", ");
    const reason = await classifyUsThemeReason(config, row.basket, {
      from: new Date(`${night.day}T08:00:00Z`),
      movers: row.movers.map((quote) => quote.symbol),
      to: new Date()
    }).catch(() => ({ evidence: [], kind: "none" }));

    lines.push("");
    lines.push(`▶ 美 ${row.basket.label} 묶음 ${signed(row.mean)}% (SPY 대비 ${signed(row.relative)}%p, 문턱 +${row.cut})${movers ? ` · ${movers}` : ""}`);

    for (const survivor of row.survivors) {
      const leaders = await krLeaders(config, survivor.theme).catch(() => []);
      const expect = [survivor.gap && `시가 ${survivor.gap}`, survivor.ret && `종가 ${survivor.ret}`].filter(Boolean).join(" · ");

      lines.push(`  → ${survivor.theme}: 과거 ${survivor.nights}밤 ${expect}${leaders.length ? ` · 어제 대금순 ${leaders.join("·")}` : ""}`);
    }

    lines.push(`  재료(참고): ${reasonLabels[reason.kind]}${reason.evidence[0] ? ` — ${reason.evidence[0].slice(0, 90)}` : ""}`);
  }

  lines.push("");
  lines.push("시장 대비 기대값(방아쇠 없는 날 대비)이지 매수 신호가 아닙니다. 문턱 아래 밤과 한 종목만 뛴 밤은 보내지 않습니다.");

  return lines.join("\n");
}

/** 절대 던지지 않습니다 -- 알림 때문에 수집 틱이 멈추면 그 분의 분봉을 잃습니다. */
export async function notifyUsThemes(config, { minute, url } = {}) {
  if (running || !notifyConfigured(config)) return 0;
  if (minute < startMinute || minute >= stopMinute) return 0;

  const today = sessionDate("KR");
  const weekday = new Date(`${today}T12:00:00+09:00`).getUTCDay();

  if (weekday === 0 || weekday === 6) return 0;

  running = true;

  try {
    if ((await loadAlertSent(config, kind, today)).has("done")) return 0;
    if (!await isKrMarketOpen(config)) {
      await markAlertSent(config, kind, today, "done", { note: "휴장" });

      return 0;
    }

    const night = await loadUsThemeNight();
    const fired = night.rows.filter((row) => row.fired);

    // The latest US bar must be from the night just past; a holiday leaves an old bar
    // that would otherwise fire on stale moves.
    const ageDays = night.day ? (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${night.day}T00:00:00Z`)) / 86_400_000 : 99;

    if (!fired.length || ageDays > 4) {
      await markAlertSent(config, kind, today, "done", { note: night.day ? `방아쇠 없음 (미국 ${night.day})` : "미국 시세 없음" });

      return 0;
    }

    const ok = await notify(config, { text: await usThemeMessage(config, night, today), url });

    if (!ok) return 0;

    await markAlertSent(config, kind, today, "done", { note: fired.map((row) => `${row.basket.label} ${signed(row.relative)}`).join(", ").slice(0, 200) });
    console.log(`알림: 미국 테마 전이 · ${fired.map((row) => row.basket.label).join(", ")}`);

    return fired.length;
  } catch (error) {
    console.warn("us theme alert failed", error instanceof Error ? error.message : error);

    return 0;
  } finally {
    running = false;
  }
}
