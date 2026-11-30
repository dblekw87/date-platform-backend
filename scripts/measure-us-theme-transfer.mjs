import fs from "node:fs";
import path from "node:path";
import { fetchJson } from "../src/http.mjs";
import { query } from "../src/db/client.mjs";
import { readConfig } from "../src/config.mjs";
import { usMarketSymbol, usThemeBaskets } from "../src/providers/us-theme-baskets.mjs";

/**
 * 미국 테마 묶음이 시장보다 크게 오른 밤 → 다음 국내장에서 짝지은 국내 테마가 시장보다 나은가.
 *
 *   node scripts/measure-us-theme-transfer.mjs [--threshold 3] [--json out.json]
 *
 * 2026-11-30 사용자: "미국도 섹터를 전부 다 묶음으로 봐야 할 것 같은데". 반도체·전력·광통신·
 * BTC는 이미 쟀고(us-night-triggers.mjs) 나머지 테마는 잰 적이 없었습니다.
 *
 * 방아쇠는 **SPY 대비** 묶음 초과입니다. 미국 전체가 뛴 밤은 고베타 테마가 다 같이 뛰고 국내도
 * 고베타 테마가 다 같이 뛰므로, 절대 등락으로 걸면 테마가 아니라 시장을 재게 됩니다.
 *
 * 국내 쪽은 테마 종목 등락 중앙값 − 그날 전 종목 평균(open > 0, ±35% 넘는 행 제외 -- 측정 함정
 * 메모). 시가(갭)와 종가 둘 다 봅니다. 비교 기준은 **같은 테마의 방아쇠 없는 날** 중앙값이라,
 * 원래 시장보다 강하거나 약한 테마도 공정하게 잽니다.
 *
 * 살아남는 조건(여러 짝을 한꺼번에 재므로 엄격하게):
 *   방아쇠 10밤 이상 · 시가 또는 종가 차이 +1.0%p 이상 · 시장 상회 60% 이상 ·
 *   앞뒤 절반이 둘 다 플러스.
 */
const config = readConfig();
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);

  return index >= 0 ? args[index + 1] : fallback;
};
const threshold = Number(option("threshold", "3"));
/*
 * --sigma k: 묶음마다 문턱을 그 묶음 평소 변동(SPY 대비 일간 표준편차)의 k배로 둡니다.
 * 양자 소형주는 +3%p가 사흘에 한 번이고 방산은 몇 달에 한 번이라, 고정 문턱은 묶음마다
 * 다른 것을 잽니다. 문턱을 여러 개 돌려 보고 좋은 것을 고르면 우연을 고르게 되므로
 * 판정은 이 한 가지 기준으로만 합니다.
 */
const sigma = option("sigma", null) === null ? null : Number(option("sigma", null));
/*
 * --lag n: 가짜 측정. 미국 밤을 n거래일 뒤 국내장에 짝지어 같은 판정을 돌립니다. 66개 짝을
 * 한꺼번에 재면 우연히 통과하는 짝이 생기므로, 가짜에서 몇 개가 통과하는지가 잡음의 크기입니다.
 */
const lag = Number(option("lag", "0"));
const jsonOut = option("json", null);
const from = "2025-01-01";
const browserUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

async function yahooCloses(symbol) {
  const period1 = Math.floor(new Date(`${from}T00:00:00Z`).getTime() / 1000) - 10 * 86400;
  const period2 = Math.floor(Date.now() / 1000);
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${period1}&period2=${period2}&interval=1d`;
  const data = await fetchJson(url, { headers: { "User-Agent": browserUserAgent }, timeoutMs: 15000 });
  const result = data?.chart?.result?.[0];
  const closes = result?.indicators?.adjclose?.[0]?.adjclose ?? result?.indicators?.quote?.[0]?.close ?? [];
  const stamps = result?.timestamp ?? [];
  const offset = result?.meta?.gmtoffset ?? -18000;
  const map = new Map();

  stamps.forEach((stamp, index) => {
    if (typeof closes[index] === "number" && closes[index] > 0) {
      map.set(new Date((stamp + offset) * 1000).toISOString().slice(0, 10), closes[index]);
    }
  });

  return map;
}

function returnsOf(closes) {
  const days = [...closes.keys()].sort();
  const out = new Map();

  for (let index = 1; index < days.length; index += 1) {
    out.set(days[index], (closes.get(days[index]) / closes.get(days[index - 1]) - 1) * 100);
  }

  return out;
}

function median(values) {
  if (!values.length) return null;

  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function loadKrThemeExcess(themeNames) {
  const { rows } = await query(config, `
    WITH b AS (
      SELECT symbol, session_date d, open::float8 o, close::float8 c,
             lag(close::float8) OVER (PARTITION BY symbol ORDER BY session_date) pc
        FROM kr_daily_bars WHERE session_date >= $1::date - 10
    ), r AS (
      SELECT symbol, d, (o / pc - 1) * 100 gap, (c / pc - 1) * 100 ret
        FROM b WHERE pc > 0 AND o > 0 AND c > 0 AND d >= $1::date
    ), clean AS (
      SELECT * FROM r WHERE abs(gap) <= 35 AND abs(ret) <= 35
    ), m AS (
      SELECT d, avg(gap) mg, avg(ret) mr, count(*) n FROM clean GROUP BY d HAVING count(*) >= 1000
    )
    SELECT t.theme_name, c.d::text d,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY c.gap) - m.mg gap_x,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY c.ret) - m.mr ret_x,
           count(*) members
      FROM clean c
      JOIN m USING (d)
      JOIN (SELECT DISTINCT symbol, theme_name FROM kr_theme_membership WHERE theme_name = ANY($2)) t USING (symbol)
     GROUP BY t.theme_name, c.d, m.mg, m.mr
    HAVING count(*) >= 3`, [from, themeNames]);
  const byTheme = new Map();

  for (const row of rows) {
    if (!byTheme.has(row.theme_name)) byTheme.set(row.theme_name, new Map());
    byTheme.get(row.theme_name).set(row.d, { gap: row.gap_x, ret: row.ret_x });
  }

  return byTheme;
}

function nextKrDay(krDays, usDay) {
  // US close (16:00 ET) lands at 05:00/06:00 KST the next calendar day, so the first KR
  // session strictly after the US date is the one that trades on it.
  let low = 0;
  let high = krDays.length;

  while (low < high) {
    const mid = (low + high) >> 1;

    if (krDays[mid] <= usDay) low = mid + 1;
    else high = mid;
  }

  return krDays[low + lag] ?? null;
}

function summarize(values) {
  const gaps = values.map((item) => item.gap);
  const rets = values.map((item) => item.ret);

  return {
    gapMedian: median(gaps),
    gapUp: gaps.filter((value) => value > 0).length / (gaps.length || 1),
    n: values.length,
    retMedian: median(rets),
    retUp: rets.filter((value) => value > 0).length / (rets.length || 1)
  };
}

const symbols = [...new Set([usMarketSymbol, ...usThemeBaskets.flatMap((basket) => basket.symbols)])];
const closes = new Map();

for (const symbol of symbols) {
  try {
    closes.set(symbol, returnsOf(await yahooCloses(symbol)));
  } catch (error) {
    console.warn(`yahoo ${symbol} failed: ${error instanceof Error ? error.message : error}`);
  }
}

const market = closes.get(usMarketSymbol) ?? new Map();
const themeNames = [...new Set(usThemeBaskets.flatMap((basket) => basket.kr))];
const krByTheme = await loadKrThemeExcess(themeNames);
const krDays = [...new Set([...krByTheme.values()].flatMap((map) => [...map.keys()]))].sort();
const results = [];

for (const basket of usThemeBaskets) {
  const available = basket.symbols.filter((symbol) => closes.get(symbol)?.size);
  const usDays = [...market.keys()].filter((day) => day >= from).sort();
  const nights = [];

  for (const day of usDays) {
    const changes = available.map((symbol) => closes.get(symbol).get(day)).filter((value) => typeof value === "number");

    if (changes.length < Math.min(2, available.length)) continue;

    const mean = changes.reduce((sum, value) => sum + value, 0) / changes.length;

    nights.push({ day, movers: available.filter((symbol) => (closes.get(symbol).get(day) ?? 0) >= 5), relative: mean - market.get(day) });
  }

  const spread = Math.sqrt(nights.reduce((sum, night) => sum + night.relative ** 2, 0) / (nights.length || 1));
  const cut = sigma === null ? threshold : sigma * spread;

  nights.forEach((night) => {
    night.fired = night.relative >= cut;
  });
  basket.cut = cut;

  for (const themeName of basket.kr) {
    const kr = krByTheme.get(themeName);

    if (!kr) {
      results.push({ basket: basket.id, label: basket.label, missing: true, theme: themeName });
      continue;
    }

    const fired = [];
    const quiet = [];

    for (const night of nights) {
      const krDay = nextKrDay(krDays, night.day);
      const outcome = krDay ? kr.get(krDay) : null;

      if (!outcome) continue;

      (night.fired ? fired : quiet).push({ ...outcome, day: night.day, krDay, movers: night.movers, relative: night.relative });
    }

    const half = Math.floor(fired.length / 2);
    const base = summarize(quiet);
    const hit = summarize(fired);
    const firstHalf = summarize(fired.slice(0, half));
    const secondHalf = summarize(fired.slice(half));
    const gapLift = hit.gapMedian === null ? null : hit.gapMedian - base.gapMedian;
    const retLift = hit.retMedian === null ? null : hit.retMedian - base.retMedian;
    const firstLift = (firstHalf.retMedian ?? -99) - base.retMedian;
    const secondLift = (secondHalf.retMedian ?? -99) - base.retMedian;
    const firstGapLift = (firstHalf.gapMedian ?? -99) - base.gapMedian;
    const secondGapLift = (secondHalf.gapMedian ?? -99) - base.gapMedian;
    const retOk = retLift >= 1 && hit.retUp >= 0.6 && firstLift > 0 && secondLift > 0;
    const gapOk = gapLift >= 1 && hit.gapUp >= 0.6 && firstGapLift > 0 && secondGapLift > 0;

    results.push({
      base,
      basket: basket.id,
      baseRet: base.retMedian,
      baseGap: base.gapMedian,
      fired,
      cut: basket.cut,
      firstLift,
      gapLift,
      gapOk,
      hit,
      label: basket.label,
      lastFired: fired.at(-1)?.day ?? null,
      retLift,
      retOk,
      secondLift,
      survived: hit.n >= 10 && (retOk || gapOk),
      theme: themeName
    });
  }
}

const fmt = (value) => (value === null || value === undefined ? "  —  " : `${value > 0 ? "+" : ""}${value.toFixed(2)}`);
const pct = (value) => `${Math.round(value * 100)}%`;

console.log(`미국 묶음 SPY 대비 ${sigma === null ? `+${threshold}%p` : `평소 변동 ${sigma}배`} 이상인 밤 → 다음 국내장, 테마 중앙 − 시장 (기준: 같은 테마 방아쇠 없는 날). ${from}~`);
console.log("묶음(문턱) | 국내 테마 | 밤 | 시가 차이(상회) | 종가 차이(상회) | 앞/뒤 절반 종가 | 판정");

for (const row of results.sort((a, b) => (b.retLift ?? -99) - (a.retLift ?? -99))) {
  if (row.missing) {
    console.log(`${row.label} | ${row.theme} | 국내 테마 데이터 없음`);
    continue;
  }

  const verdict = row.hit.n < 10 ? "표본 부족" : row.survived ? `살아남음(${[row.gapOk && "시가", row.retOk && "종가"].filter(Boolean).join("·")})` : "탈락";

  console.log(`${row.label}(+${row.cut.toFixed(1)}) | ${row.theme} | ${row.hit.n} | ${fmt(row.gapLift)} (${pct(row.hit.gapUp)}) | ${fmt(row.retLift)} (${pct(row.hit.retUp)}) | ${fmt(row.firstLift)}/${fmt(row.secondLift)} | ${verdict}`);
}

/*
 * --reasons: 살아남은 짝의 방아쇠 밤을 기사로 분류하고(us-theme-reason.mjs) 분류별 차이를 봅니다.
 * 미국 뉴스가 2026-08부터만 쌓여 있어 그 뒤 밤만 셉니다.
 */
if (args.includes("--reasons")) {
  const { classifyUsThemeReason, reasonLabels } = await import("../src/providers/us-theme-reason.mjs");
  const byKind = new Map();

  for (const row of results.filter((item) => item.survived)) {
    const basket = usThemeBaskets.find((item) => item.id === row.basket);

    for (const night of row.fired.filter((item) => item.day >= "2026-08-01")) {
      const from = new Date(`${night.day}T08:00:00Z`);
      const to = new Date(`${night.krDay}T00:00:00Z`);
      const reason = await classifyUsThemeReason(config, basket, { from, movers: night.movers, to });
      const list = byKind.get(reason.kind) ?? [];

      list.push({ gap: night.gap - row.baseGap, pair: `${row.label}→${row.theme}`, ret: night.ret - row.baseRet });
      byKind.set(reason.kind, list);
      console.log(`  ${night.day} ${row.label}→${row.theme} · ${reasonLabels[reason.kind]} · 시가 ${fmt(night.gap - row.baseGap)} 종가 ${fmt(night.ret - row.baseRet)} · ${reason.evidence[0]?.slice(0, 70) ?? ""}`);
    }
  }

  console.log("재료 분류별 (2026-08~, 기준 대비):");

  for (const [kind, list] of byKind) {
    console.log(`  ${reasonLabels[kind]}: ${list.length}건 · 시가 중앙 ${fmt(median(list.map((item) => item.gap)))} · 종가 중앙 ${fmt(median(list.map((item) => item.ret)))} · 종가 플러스 ${pct(list.filter((item) => item.ret > 0).length / list.length)}`);
  }
}

if (jsonOut) {
  fs.mkdirSync(path.dirname(path.resolve(jsonOut)), { recursive: true });
  fs.writeFileSync(path.resolve(jsonOut), JSON.stringify({ from, results, sigma, threshold }, null, 2));
}

process.exit(0);
