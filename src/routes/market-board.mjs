import { hasKisCredentials, hasTossCredentials } from "../config.mjs";
import { getLatestMarketBoardSnapshot, loadSymbolFlags, pruneMarketBoardSnapshots, saveMarketBoardSnapshot } from "../db/repositories.mjs";
import { hasDartCredentials, loadLeaderDisclosures } from "../providers/dart.mjs";
import { loadKrDisclosureBoard } from "../providers/kr-disclosures.mjs";
import { loadCloseBetCandidates } from "../providers/close-bet.mjs";
import { loadLimitPairCandidates } from "../providers/limit-pair.mjs";
import { loadHaltedStocks, loadKrNameIndex, loadUsTickerSet } from "../providers/kr-universe.mjs";
import { attachDayLeaderCatalysts } from "../providers/catalyst.mjs";
import { attachLeaderReasons } from "../providers/reasons.mjs";
import { resolveIndustryThemes } from "../providers/industry.mjs";
import { resolveUsIndustryThemes } from "../providers/us-industry.mjs";
import { loadKisMarketBoard } from "../providers/kis.mjs";
import { loadKrxCalendar } from "../providers/krx.mjs";
import { krAfterHoursOpenMinute, seoulMinuteNow, sessionDate } from "../providers/market-session.mjs";
import { rankDayLeaders } from "../providers/leadership.mjs";
import { attachPairCandidates, buildPairBoard } from "../providers/pairing.mjs";
import { attachKrUniverseTags, attachLeaderNewsTags, attachUsUniverseTags, loadLeaderNewsHeadlines, loadNewsHeadlines } from "../providers/news.mjs";
import { loadMarketData } from "../providers/market.mjs";
import { loadSecDisclosures } from "../providers/sec.mjs";
import { latestKrSessionDate, loadKrSessionUniverse, loadKrxDayMoney, loadLimitUpEvening, loadSessionChangeRates, loadThemeGroups, loadThemeStocks } from "../providers/theme-groups.mjs";
import { loadSymbolCalendarItems } from "../providers/symbol-news.mjs";
import { loadUsExtendedLeaders } from "../providers/us-extended-leaders.mjs";
import { loadUsOvernightGainers, usSectorRanking } from "../providers/market-brief-alert.mjs";
import { loadOffHoursMarks } from "../providers/hyperliquid.mjs";
import { loadEveningMaterial } from "../providers/material-alert.mjs";
import { loadMorningThemeBoard } from "../providers/morning-theme-alert.mjs";
import { loadUsPremarketMovers } from "../providers/premarket.mjs";
import { loadUsSectorMap } from "../providers/us-sector-map.mjs";
import { loadUsSurgeCandidateBoard } from "../providers/surge-candidates.mjs";
import { formatTradingAmount } from "../providers/format.mjs";
import { buildThemeBrief } from "../providers/themes.mjs";
import { readTurnoverBurst, recordTurnoverSample } from "../providers/turnover-history.mjs";
import { loadTossExchangeRate, loadTossLeaders } from "../providers/toss.mjs";

const focusCalendarItems = [
  {
    id: "focus-earnings-amd-2026-08-04",
    date: "2026-08-04",
    day: "화",
    type: "실적",
    title: "AMD 실적 발표",
    market: "미국",
    check: "미국 8월 4일 장마감 후 발표 · 한국은 8월 5일 새벽 확인",
    detail: "AMD IR 기준 fiscal Q2 2026 실적 발표입니다. 발표 후 시간외 반응, 반도체 ETF, 관련 AI 인프라 종목 반응을 함께 확인합니다.",
    source: "AMD IR",
    originalUrl: "https://ir.amd.com/news-events/press-releases/detail/1289/amd-to-report-fiscal-second-quarter-2026-financial-results",
    publishedAt: "2026-08-05T05:15:00+09:00"
  },
  {
    id: "focus-earnings-sndk-2026-08-06-kst",
    date: "2026-08-06",
    day: "목",
    type: "실적",
    title: "SanDisk 실적 발표",
    market: "미국",
    check: "미국 8월 5일 13:30 PT 컨퍼런스콜 · 한국은 8월 6일 05:30 확인",
    detail: "Sandisk IR 기준 fiscal Q4/FY 2026 실적 발표입니다. NAND/스토리지 가격, Western Digital 동반 반응, 반도체 수급을 함께 확인합니다.",
    source: "Sandisk IR",
    originalUrl: "https://www.sandisk.com/company/newsroom/press-releases/2026/2026-07-09-sandisk-report-fiscal-fourth-quarter-fiscal-year-2026-results-august-5",
    publishedAt: "2026-08-06T05:30:00+09:00"
  }
];

function baseMarketBoardData(providerStatuses) {
  return {
    tabs: [
      { id: "market", label: "시황", description: "미국 매크로와 국내 개장 기준점을 먼저 확인합니다." },
      { id: "trade", label: "매매참고", description: "주도주, 강세 테마, 짝꿍 후보, 급등 후보를 한 화면에서 봅니다." },
      { id: "news", label: "뉴스", description: "미국 뉴스, 국내 뉴스, 테마 흐름, 헤드라인 흐름을 확인합니다." },
      { id: "calendar", label: "일정", description: "공모주, 실적발표, FOMC, CPI처럼 날짜가 정해진 이벤트를 캘린더로 봅니다." },
      { id: "breaking", label: "속보·공시", description: "SEC, 인수합병, 매각, 금리, 정책 이벤트처럼 즉시 확인할 항목을 모읍니다." },
      { id: "flow", label: "수급·차트", description: "시황과 뉴스를 본 뒤 수급과 기술적 위치를 확인합니다." }
    ],
    disclosureTabs: [
      { id: "us", label: "미국 SEC", description: "SEC 공시, 인수합병, 지분 변동, 매각, 금리 이벤트를 미국장 기준으로 봅니다." },
      { id: "kr", label: "국내 DART", description: "DART 공시, 공급계약, 최대주주 변경, CB/BW, 유상증자, 테마주 재료를 국내장 기준으로 봅니다." }
    ],
    leaderTabs: [
      { id: "us", label: "미국 주도주" },
      { id: "kr", label: "국내 주도주" }
    ],
    adSlots: [
      { id: "top", label: "상단 광고 영역", reserved: true },
      { id: "middle", label: "중단 광고 영역", reserved: true },
      { id: "bottom", label: "하단 광고 영역", reserved: true }
    ],
    providerStatuses,
    macroSnapshot: [],
    marketBrief: [],
    headlineFlow: [],
    calendarItems: focusCalendarItems,
    usDisclosures: [],
    krDisclosures: [],
    flowItems: [],
    usLeadingStocks: [],
    krEtfLeaders: [],
    usEtfLeaders: [],
    krLeadingStocks: [],
    usDayLeaders: [],
    krDayLeaders: [],
    krAfterPairs: [],
    krPairTrades: [],
    usSurgeCandidates: [],
    usPremarketMovers: [],
    usOvernightGainers: [],
    offHoursMarks: null,
    usSectorMap: null,
    usSectorRanking: [],
    krEveningMaterial: [],
    krMorningThemes: [],
    krCloseBetCandidates: [],
    krLimitPairs: [],
    krHaltedStocks: [],
    krLimitUpEvening: [],
    krSessionThemeStocks: { after: [], regular: [] },
    smallCapScanner: []
  };
}

function mergeById(baseItems, payloadItems = []) {
  const byId = new Map(baseItems.map((item) => [item.id, item]));

  payloadItems.forEach((item) => byId.set(item.id, item));

  return [...byId.values()];
}

function mergeMarketBoardData(base, payload) {
  return {
    ...base,
    ...payload,
    tabs: base.tabs,
    disclosureTabs: base.disclosureTabs,
    leaderTabs: base.leaderTabs,
    adSlots: base.adSlots,
    providerStatuses: base.providerStatuses,
    macroSnapshot: mergeById(base.macroSnapshot, payload.macroSnapshot),
    marketBrief: mergeById(base.marketBrief, payload.marketBrief),
    headlineFlow: payload.headlineFlow ?? base.headlineFlow,
    calendarItems: mergeById(base.calendarItems, payload.calendarItems)
      .sort((left, right) => left.date.localeCompare(right.date) || left.type.localeCompare(right.type) || left.title.localeCompare(right.title)),
    usDisclosures: payload.usDisclosures ?? base.usDisclosures,
    krDisclosures: payload.krDisclosures ?? base.krDisclosures,
    flowItems: mergeById(base.flowItems, payload.flowItems),
    usLeadingStocks: payload.usLeadingStocks ?? base.usLeadingStocks,
    krEtfLeaders: payload.krEtfLeaders ?? base.krEtfLeaders,
    usEtfLeaders: payload.usEtfLeaders ?? base.usEtfLeaders,
    krLeadingStocks: payload.krLeadingStocks ?? base.krLeadingStocks,
    krCloseBetCandidates: payload.krCloseBetCandidates ?? base.krCloseBetCandidates,
    krLimitPairs: payload.krLimitPairs ?? base.krLimitPairs,
    krHaltedStocks: payload.krHaltedStocks ?? base.krHaltedStocks,
    krLimitUpEvening: payload.krLimitUpEvening ?? base.krLimitUpEvening,
    krSessionThemeStocks: payload.krSessionThemeStocks ?? base.krSessionThemeStocks,
    smallCapScanner: payload.smallCapScanner ?? base.smallCapScanner,
    usSurgeCandidates: payload.usSurgeCandidates ?? base.usSurgeCandidates,
    usPremarketMovers: payload.usPremarketMovers ?? base.usPremarketMovers
  };
}

function providerStatus(id, label, status, message, checkedAt) {
  return { id, label, status, message, checkedAt };
}

/**
 * Which provider owns each leader list, first that answered.
 *
 * Precedence used to fall out of the order adapters happened to sit in, with
 * the last writer winning the merge. That made Toss the domestic ruler purely
 * because it is declared second, and its turnover disagreed with KIS by orders
 * of magnitude outside the regular session — the board showed 삼성전자 at 739억
 * on a day KIS reported 5.9조. Two rulers also cannot be mixed: a theme's
 * strength is a sum of its members' turnover, so one figure from each source
 * produces a total that means nothing.
 *
 * KIS leads domestically because it is the licensed exchange feed and its
 * ranking is the full-market turnover order. Yahoo leads for the US because the
 * Toss ranking endpoint returns account quota errors there.
 */
const leaderPriority = {
  krLeadingStocks: ["kis", "toss"],
  usLeadingStocks: ["market", "toss"]
};

function preferredLeaders(payloadsById, field) {
  for (const providerId of leaderPriority[field]) {
    const leaders = payloadsById.get(providerId)?.[field];

    if (leaders?.length) return { leaders, providerId };
  }

  return { leaders: [], providerId: undefined };
}

/**
 * Says so when a provider answered but its leaders were not the ones used.
 * "ready" against a list it did not supply reads as though it did.
 */
function noteUnusedLeaders(statuses, chosen) {
  const owners = new Set(Object.values(chosen).filter(Boolean));
  const contenders = new Set(Object.values(leaderPriority).flat());

  return statuses.map((status) => (status.status === "ready" && contenders.has(status.id) && !owners.has(status.id)
    ? { ...status, message: `${status.message} · 주도주는 다른 provider 사용` }
    : status));
}

// The board must render even when the database is absent or unreachable, so a
// snapshot lookup failure degrades to live/base data instead of failing the request.
async function readSnapshot(config) {
  if (!config.databaseUrl) return null;

  try {
    return await getLatestMarketBoardSnapshot(config, "licensed-live");
  } catch (error) {
    console.warn("market-board snapshot read failed", error instanceof Error ? error.message : error);

    return null;
  }
}

async function writeSnapshot(config, board) {
  if (!config.databaseUrl) return;

  try {
    await saveMarketBoardSnapshot(config, {
      mode: "licensed-live",
      payload: board,
      ttlSeconds: 60
    });
    await pruneMarketBoardSnapshots(config);
  } catch (error) {
    console.warn("market-board snapshot write failed", error instanceof Error ? error.message : error);
  }
}

async function loadTossMarketBoard(config) {
  const [krLeadingStocks, usLeadingStocks, usdKrw] = await Promise.all([
    loadTossLeaders(config, "KR"),
    loadTossLeaders(config, "US"),
    loadTossExchangeRate(config, "USD", "KRW").catch(() => null)
  ]);

  return {
    krLeadingStocks,
    usLeadingStocks,
    macroSnapshot: usdKrw ? [
      {
        id: "usd-krw",
        label: "원/달러 환율",
        market: "KR",
        instrumentType: "fx",
        symbol: "USD/KRW",
        value: usdKrw.rate ?? usdKrw.midRate ?? "확인 중",
        tone: "flat",
        note: "토스증권 참고 환율",
        timestamp: usdKrw.validFrom ?? usdKrw.timestamp,
        source: "toss"
      }
    ] : []
  };
}

/**
 * `licensed` marks providers whose live data may only be displayed once display
 * rights are cleared, so MARKET_DATA_MODE gates them. Public providers are not
 * gated. Providers still served by the frontend have no `load` yet.
 */
const providerAdapters = [
  {
    id: "kis",
    label: "한국투자증권 Open API",
    licensed: true,
    missingMessage: "KIS_APP_KEY, KIS_APP_SECRET 없음 · provider 비활성",
    hasCredentials: hasKisCredentials,
    load: loadKisMarketBoard,
    timeoutMs: 8000
  },
  {
    id: "toss",
    label: "토스증권 Open API",
    licensed: true,
    missingMessage: "TOSS_INVEST_CLIENT_ID, TOSS_INVEST_CLIENT_SECRET 없음 · provider 비활성",
    hasCredentials: hasTossCredentials,
    load: loadTossMarketBoard,
    // Requests are spaced out to stay under the rate limit, so this provider
    // takes longer than the others on a cold cache.
    timeoutMs: 20_000
  },
  {
    id: "market",
    label: "시장 데이터",
    hasCredentials: () => true,
    load: loadMarketData,
    timeoutMs: 6000
  },
  {
    id: "sec",
    label: "SEC EDGAR",
    hasCredentials: () => true,
    load: loadSecDisclosures,
    timeoutMs: 9000
  },
  {
    id: "dart",
    label: "DART Open API",
    missingMessage: "DART_API_KEY 없음 · provider 비활성",
    hasCredentials: hasDartCredentials,
    load: loadKrDisclosureBoard,
    timeoutMs: 7000
  },
  {
    id: "krx",
    label: "KRX Open API / KIND",
    hasCredentials: () => true,
    load: loadKrxCalendar,
    timeoutMs: 9000
  },
  {
    id: "news",
    label: "뉴스 공급자",
    // Google News RSS needs no key, so this provider always has something to load.
    hasCredentials: () => true,
    load: loadNewsHeadlines,
    timeoutMs: 12_000
  }
];

async function withTimeout(promise, timeoutMs) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`${timeoutMs}ms 초과`)), timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timeoutId);
  }
}

async function runAdapter(adapter, config, checkedAt, canUseLicensedLiveData) {
  const empty = { payload: {} };

  if (!adapter.load) {
    return { ...empty, status: providerStatus(adapter.id, adapter.label, "mock", "backend 이관 대기 · provider 비활성", checkedAt) };
  }

  if (adapter.licensed && !canUseLicensedLiveData) {
    return { ...empty, status: providerStatus(adapter.id, adapter.label, "mock", "MARKET_DATA_MODE=demo · 공개 live 데이터 차단", checkedAt) };
  }

  if (!adapter.hasCredentials(config)) {
    return { ...empty, status: providerStatus(adapter.id, adapter.label, "mock", adapter.missingMessage ?? "provider 비활성", checkedAt) };
  }

  try {
    return {
      payload: await withTimeout(adapter.load(config), adapter.timeoutMs ?? 6000),
      status: providerStatus(adapter.id, adapter.label, "ready", "backend adapter 활성화 · live 데이터 수신", checkedAt)
    };
  } catch (error) {
    const reason = error instanceof Error && error.message ? ` · ${error.message}` : "";

    return { ...empty, status: providerStatus(adapter.id, adapter.label, "error", `backend adapter 오류${reason}`, checkedAt) };
  }
}

/**
 * Adds "how much of this arrived recently" to each leader.
 *
 * Providers only report turnover accumulated since the open, so a stock that
 * spiked at 09:10 and went quiet reads the same as one trading steadily. The
 * difference against an earlier sample separates the two, and the share says
 * whether the move is happening now or already happened.
 */
async function attachTurnoverBurst(board) {
  const markets = [
    ["KR", "krLeadingStocks", "KRW"],
    ["US", "usLeadingStocks", "USD"]
  ];
  const result = { ...board };

  for (const [market, key, currency] of markets) {
    const leaders = board[key];

    if (leaders.length === 0) continue;

    await recordTurnoverSample(market, leaders);

    const burst = await readTurnoverBurst(market);

    if (!burst) continue;

    result[key] = leaders.map((leader) => {
      const previous = burst.values[leader.symbol];
      const turnover = Number(leader.turnoverValue);

      if (previous === undefined || !Number.isFinite(turnover) || turnover <= previous) return leader;

      const recent = turnover - previous;

      return {
        ...leader,
        recentTurnoverValue: recent,
        recentTurnover: formatTradingAmount(recent, currency),
        recentTurnoverShare: turnover > 0 ? recent / turnover : 0,
        recentWindowMinutes: burst.windowMinutes
      };
    });
  }

  return result;
}

/**
 * Gives a sector to the leaders the curated map does not cover.
 *
 * The map holds a few hundred symbols against markets of thousands, so leaders
 * arrive unclassified every day — a quarter of them domestically, half on the
 * US side, which had no registered-industry floor at all until SEC's SIC codes
 * were wired in. A real sector beats 개별 종목, and this only speaks where the
 * curated map stayed silent.
 *
 * It writes `industryTheme` and leaves `theme` at 미분류, which is the whole
 * design. Everything that groups on `theme` is answering a different question:
 * peerCount and pairTrade are what 짝꿍매매 reads, and two companies filed under
 * the same regulator's code have not thereby been observed moving together. A
 * 2등주 the board never measured is the one mistake this list cannot afford.
 *
 * So the label shows and the pairing does not follow from it. The screen stops
 * saying 개별 종목 about a semiconductor company; the 짝꿍 count stays measured.
 */
async function attachIndustryThemes(config, board, { key, resolve }) {
  const unclassified = board[key].filter((stock) => stock.theme === "미분류");

  if (unclassified.length === 0) return board;

  try {
    const themes = await resolve(config, unclassified.map((stock) => stock.symbol));

    if (Object.keys(themes).length === 0) return board;

    return {
      ...board,
      [key]: board[key].map((stock) => {
        const industryTheme = themes[stock.symbol];

        if (!industryTheme || stock.theme !== "미분류") return stock;

        // The reason string leads with the theme, and it is display text rather
        // than anything the ranking reads, so it can carry the industry.
        const [, ...rest] = stock.reason.split(" · ");

        return { ...stock, industryTheme, reason: [industryTheme, ...rest].join(" · ") };
      })
    };
  } catch (error) {
    console.warn(`industry lookup failed for ${key}`, error instanceof Error ? error.message : error);

    return board;
  }
}

function mergeHeadlines(baseItems, extraItems) {
  const byId = new Map(baseItems.map((item) => [item.id, item]));

  extraItems.forEach((item) => byId.set(item.id, item));

  return [...byId.values()].sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));
}

/**
 * Runs after the provider merge so leaders from any provider get their symbols
 * and themes tagged onto headlines, plus a targeted news search per leader.
 * A failure here leaves the untagged headlines in place.
 */
async function attachLeaderNews(config, board) {
  /*
   * 뉴스 검색 대상.
   *
   * 주도주만 넣고 있었습니다. 그런데 종가배팅 후보는 대개 주도주가 아니고 -- 시총
   * 수백억짜리가 대부분이라 -- 그 종목들이 왜 올랐는지가 정작 안 들어왔습니다.
   * 2026-08-28 기준 국내 뉴스에 종목이 붙은 것이 326개뿐인데, 전 종목은 4,300개입니다.
   *
   * 종가배팅과 짝꿍 후보를 같이 넣습니다. 그날 실제로 판단이 필요한 종목들이고,
   * 검색어는 회사 이름이라 주제 검색보다 훨씬 정확히 닿습니다.
   */
  const movers = await loadUsPremarketMovers(config).then((result) => result.movers ?? []).catch(() => []);
  const signalNames = [
    ...(board.krCloseBetCandidates ?? []).map((candidate) => ({
      market: "KR", name: candidate.name, symbol: candidate.symbol
    })),
    ...(board.krLimitPairs ?? []).flatMap((pair) => [
      { market: "KR", name: pair.leader.name, symbol: pair.leader.symbol },
      { market: "KR", name: pair.second.name, symbol: pair.second.symbol }
    ]),
    /*
     * 미국 급등주도 같은 자리에 넣습니다.
     *
     * 2026-08-28 FNGR이 프리마켓 +198%를 갔는데 뉴스가 한 건도 안 붙었습니다.
     * 거래대금 주도주가 아니어서 종목별 조회 대상에 없었기 때문입니다 -- 그런데
     * 이유를 알아야 하는 종목은 큰 종목이 아니라 **오늘 갑자기 움직인 종목**입니다.
     *
     * board에서 못 읽고 직접 부릅니다. 이 함수는 보드 조립 중간에 불리는데
     * usPremarketMovers는 그보다 **뒤에** 붙습니다 -- board.usPremarketMovers를
     * 읽으면 언제나 undefined입니다. loadUsPremarketMovers는 readThroughCache라
     * 뒤에서 또 불러도 값을 다시 만들지 않습니다.
     */
    ...movers.map((mover) => ({
      market: "US", name: mover.name ?? mover.symbol, symbol: mover.symbol
    })).filter((mover) => mover.symbol)
  ];
  const leaders = [...board.krLeadingStocks, ...board.usLeadingStocks];

  if (leaders.length === 0) return board;

  // 주도주로 못 채운 자리를 전 종목 이름으로 메웁니다. 목록에 없다는 이유로
  // 제목에 또렷이 적힌 회사가 아무 종목에도 안 붙던 기사가 국내분의 21%였습니다.
  const nameIndex = await loadKrNameIndex(config).catch(() => []);
  const usTickers = await loadUsTickerSet(config).catch(() => new Set());

  try {
    // Tagging runs after the merge, not before. Tagging first left the
    // per-leader headlines — the ones actually about these companies — with no
    // symbols at all, so anything reading relatedSymbols saw only the general
    // feed that happened to mention a name in passing.
    const perSymbol = await withTimeout(loadLeaderNewsHeadlines(config, [...signalNames, ...leaders]), 6000);

    /*
     * 화면에는 앞의 30건만, 저장에는 전부.
     *
     * 종목별 조회를 급등주까지 넓히면서 결과가 세 배가 됐습니다. 저장은 많을수록
     * 좋지만 화면 헤드라인이 249건이 되면 읽을 수가 없습니다. 넓힌 것이 화면을
     * 망치지 않도록 여기서 갈라 둡니다 -- 30은 넓히기 전 화면이 받던 양입니다.
     */
    const merged = mergeHeadlines(board.headlineFlow, perSymbol.slice(0, 30));

    return {
      ...board,
      headlineFlow: attachUsUniverseTags(attachKrUniverseTags(attachLeaderNewsTags(merged, leaders), nameIndex), usTickers),
      // 저장되는 쪽. 화면 한도(국내 45건)에 안 잘린 전량이고, 태깅은 같은
      // 이름 목록으로 받습니다 -- 여기가 갈리면 저장된 기사와 화면의 기사가
      // 서로 다른 종목에 붙습니다.
      /*
       * 종목별 기사는 **저장되는 쪽에도** 합칩니다.
       *
       * corpus를 화면과 분리하면서 여기를 빠뜨렸습니다. 종목 뉴스가 headlineFlow에만
       * 들어가는 바람에, 정작 '이 종목이 왜 올랐나'에 답하는 기사들이 화면에만
       * 스쳐 가고 저장은 안 됐습니다. FNGR 기사 두 건이 돌아왔는데 DB에 0건이었던
       * 것이 그 증상입니다.
       */
      ...(board.newsCorpus ? { newsCorpus: attachUsUniverseTags(attachKrUniverseTags(attachLeaderNewsTags(mergeHeadlines(board.newsCorpus, perSymbol), leaders), nameIndex), usTickers) } : {})
    };
  } catch (error) {
    console.warn("leader news lookup failed", error instanceof Error ? error.message : error);

    return {
      ...board,
      headlineFlow: attachUsUniverseTags(attachKrUniverseTags(attachLeaderNewsTags(board.headlineFlow, leaders), nameIndex), usTickers),
      ...(board.newsCorpus ? { newsCorpus: attachUsUniverseTags(attachKrUniverseTags(attachLeaderNewsTags(board.newsCorpus, leaders), nameIndex), usTickers) } : {})
    };
  }
}

/**
 * Dated announcements the companies on the board made about themselves.
 *
 * The calendar knew about listings and earnings dates and nothing else, so a
 * readout, an investor day or a conference call never appeared. Asked only for
 * the names already being shown, so it is bounded by the board rather than by
 * the watchlist.
 */
async function withSymbolEvents(config, board) {
  // Biggest movers first, not list order. The leaders arrive ranked by turnover
  // and the cap took the first twenty of those, so YJ - up 203% in the premarket
  // and twenty-sixth by turnover - was never asked about. "Why did this move" is
  // a question about the movers.
  const symbols = [...board.usLeadingStocks, ...board.usDayLeaders]
    .filter((stock) => stock.symbol)
    .sort((left, right) => Math.abs(Number(right.changeRateValue) || 0) - Math.abs(Number(left.changeRateValue) || 0))
    .map((stock) => stock.symbol);
  const events = await loadSymbolCalendarItems(symbols, { today: sessionDate("US") }).catch((error) => {
    console.warn("symbol events unavailable", error instanceof Error ? error.message : error);

    return [];
  });

  if (events.length === 0) return board;

  const known = new Set(board.calendarItems.map((item) => item.id));

  return {
    ...board,
    calendarItems: [...board.calendarItems, ...events.filter((event) => !known.has(event.id))]
      .sort((left, right) => left.date.localeCompare(right.date)
        || left.type.localeCompare(right.type)
        || left.title.localeCompare(right.title))
  };
}

/**
 * The screener's leaders plus whichever extended session is open.
 *
 * Appended rather than merged over: a symbol the screener already named carries
 * its regular-session turnover and average-volume figures, which the extended
 * record does not have. Only names the screener never saw are added.
 */
async function withExtendedUsLeaders(config, leaders) {
  const extended = await loadUsExtendedLeaders(config).catch((error) => {
    console.warn("us extended leaders unavailable", error instanceof Error ? error.message : error);

    return [];
  });

  if (extended.length === 0) return leaders;

  const known = new Set(leaders.map((leader) => leader.symbol));

  return [...leaders, ...extended.filter((mover) => !known.has(mover.symbol))];
}

// 시장 지정 read back onto the names the board is about to show. The collector
// writes these from its own quotes, so the board pays nothing for them.
const warnLabels = { "01": "투자주의", "02": "투자경고", "03": "투자위험" };

function cautionLabels(flags) {
  if (!flags) return [];

  return [
    warnLabels[flags.market_warn],
    flags.managed ? "관리종목" : null,
    flags.halted ? "거래정지" : null,
    flags.liquidation ? "정리매매" : null,
    flags.short_overheated ? "단기과열" : null,
    flags.investment_caution ? "투자유의" : null
    // crdt_able_yn is deliberately not a label. It is margin eligibility rather
    // than a designation, and it is false for most small caps - it labelled 33
    // of 60 leaders and buried the six the exchange had actually designated.
  ].filter(Boolean);
}

async function attachSymbolFlags(config, leaders) {
  if (leaders.length === 0) return leaders;

  const flags = await loadSymbolFlags(config, {
    sessionDate: sessionDate("KR"),
    symbols: leaders.map((leader) => leader.symbol)
  }).catch((error) => {
    console.warn("symbol flags unavailable", error instanceof Error ? error.message : error);

    return new Map();
  });

  return leaders.map((leader) => {
    const labels = cautionLabels(flags.get(leader.symbol));

    return labels.length === 0 ? leader : { ...leader, cautionLabels: labels };
  });
}

/**
 * The two 짝꿍 panels, one per session, each true to the hours it names.
 *
 * The live leader board follows whichever book is open, so reading it as "the
 * regular session" is only right between 09:00 and 15:30 — before that it is
 * the NXT pre-market and after 15:40 it is the NXT evening. Outside those hours
 * the regular panel therefore comes out of the record rather than off the
 * screen, and the record is also what the whole evening panel is built from.
 *
 * The live board is still preferred while it is the right book, because its
 * candidate pool reaches the whole theme universe rather than only the symbols
 * sampled so far. The recorded themes are appended behind it for the themes it
 * never saw.
 */
/**
 * One continuous tape out of two books.
 *
 * The ranking the board reads describes whichever venue is open, so the whole
 * population is swapped at 15:40 for the 174 names NXT traded that evening.
 * Every stock that moved during the day and went quiet after it simply
 * vanishes: on 2026-08-21 the 상승률 tab opened at 코미코 +24.31% while 토스,
 * at the same minute, still led with 파라택시스이더리움 +29.96%, 이노메트리
 * +29.88% and 원풍물산 +29.85% — all limit-up in the regular session and none
 * of them traded that evening. 삼성전자 fell off 거래대금 the same way.
 *
 * A reader does not experience two books. They experience one day. So the
 * population is everything we saw today and each row carries the figures from
 * wherever it last traded, with the venue named.
 *
 * The live ranking still wins where it has a row, because it is seconds old
 * against the record's minutes.
 */
async function attachSessionUniverse(config, stocks) {
  const day = await latestKrSessionDate(config, sessionDate("KR")).catch(() => sessionDate("KR"));
  const universe = await loadKrSessionUniverse(config, day).catch((error) => {
    console.warn("session universe unavailable", error instanceof Error ? error.message : error);

    return [];
  });

  if (universe.length === 0) return stocks;

  const live = new Set(stocks.map((stock) => stock.symbol));
  // Past the KRX close the ranking's money column is NXT's own accumulation,
  // which is not the day's turnover — 삼성전자 reads 10.9조 against a 7.68조
  // day. The price stays as it last traded; only the money goes back.
  const krxComplete = day < sessionDate("KR") || seoulMinuteNow() >= krAfterHoursOpenMinute;
  const money = krxComplete
    ? await loadKrxDayMoney(config, day).catch(() => new Map())
    : new Map();
  const withDayMoney = (stock) => {
    const figures = money.get(stock.symbol);

    return figures?.turnoverValue === undefined ? stock : { ...stock, ...figures };
  };

  return [...stocks.map(withDayMoney), ...universe.filter((stock) => !live.has(stock.symbol))];
}

/**
 * Both sessions' closing rates on every domestic row.
 *
 * The live figure describes whichever book is open, so past 20:02 the board
 * reverts to the KRX close and shows 쿠콘 at +23.17% while 토스, quoting the
 * 19:59 book, shows +19.03%. Neither is wrong; they are different sessions. So
 * the row carries both with their hours named rather than picking one, and the
 * difference between them is itself worth reading — a name that held its limit
 * into the evening and one that gave it back do not open the same way.
 */
async function attachSessionRates(config, stocks) {
  if (stocks.length === 0) return stocks;

  const day = await latestKrSessionDate(config, sessionDate("KR")).catch(() => sessionDate("KR"));
  const rates = await loadSessionChangeRates(config, day).catch((error) => {
    console.warn("session change rates unavailable", error instanceof Error ? error.message : error);

    return new Map();
  });

  return stocks.map((stock) => {
    const entry = rates.get(stock.symbol);

    return entry ? { ...stock, sessionChangeRates: entry } : stock;
  });
}

async function buildKrPairPanels(config, livePairs) {
  // 달력상 오늘이 아니라 표본이 있는 마지막 장입니다. 주말이나 개장 전에 오늘을
  // 읽으면 두 패널이 통째로 비고, 강세 테마가 같은 이유로 비었던 적이 있습니다.
  const day = await latestKrSessionDate(config, sessionDate("KR")).catch(() => sessionDate("KR"));
  const minute = seoulMinuteNow();
  const inRegularSession = minute >= 9 * 60 && minute <= 15 * 60 + 30;
  const read = (window, exclude) => loadThemeGroups(config, day, { exclude, window })
    .catch((error) => {
      console.warn(`${window} theme groups unavailable`, error instanceof Error ? error.message : error);

      return [];
    });
  const pairs = inRegularSession ? livePairs : [];
  const [recorded, after] = await Promise.all([
    read("regular", pairs.map((pair) => pair.theme)),
    read("after")
  ]);
  /*
   * Everything the theme moved with, negative gap included.
   *
   * A negative gap was dropped here as "the setup gone" — the follower had
   * overtaken the leader, so there was nothing left to wait for. Measured over
   * 186,726 pairs, that bucket is the best one in the panel: +1.161%p of excess
   * overnight gap against +0.460%p for the rest. The rule was throwing away its
   * strongest rows on the theory that a stock which has moved cannot move again.
   */
  return { after, regular: [...pairs, ...recorded] };
}

/**
 * Headlines carry the provider's original object so the collector can store it,
 * and the browser has no use for it: at 115 headlines it is about ninety
 * kilobytes of every board response.
 *
 * Dropped here rather than at the socket because this is the one function both
 * readers go through, and the default is the safe one — a new caller has to ask
 * for the payloads to get them.
 */
/*
 * 브라우저로 나가기 전에 떼는 것들.
 *
 * raw는 provider가 준 원본이고 화면은 안 씁니다. newsCorpus는 수집기 전용
 * 전량 목록이라 더더욱 나가면 안 됩니다 -- 화면이 쓰는 것보다 몇 배 큽니다.
 */
function withoutRawPayloads(board) {
  const { newsCorpus, ...rest } = board;

  if (!rest.headlineFlow) return rest;

  return {
    ...rest,
    headlineFlow: rest.headlineFlow.map(({ raw, ...headline }) => headline)
  };
}

/*
 * 보드 없이 뉴스만.
 *
 * 2026-12-04 19:51 재부팅 뒤 KIS(openapi.koreainvestment.com)가 응답하지 않자 보드
 * 빌드가 끝나지 않았고, 뉴스 저장이 보드 빌드 뒤에 붙어 있어서 RSS 17곳이 멀쩡한데도
 * 기사가 한 건도 안 들어왔습니다. 수집기가 보드를 못 받을 때 이것으로 corpus만
 * 저장합니다. 주도주가 없으니 태깅은 전 종목 이름·미국 티커로만 합니다.
 */
export async function loadNewsCorpusOnly(config) {
  const news = await loadNewsHeadlines(config);
  const corpus = news.newsCorpus ?? news.headlineFlow ?? [];
  const nameIndex = await loadKrNameIndex(config).catch(() => []);
  const usTickers = await loadUsTickerSet(config).catch(() => new Set());

  return attachUsUniverseTags(attachKrUniverseTags(attachLeaderNewsTags(corpus, []), nameIndex), usTickers);
}

export async function getMarketBoard(config, { includeRawPayloads = false } = {}) {
  const checkedAt = new Date().toISOString();
  const canUseLicensedLiveData = config.marketDataMode === "licensed-live";

  if (!canUseLicensedLiveData) {
    const snapshot = await readSnapshot(config);

    if (snapshot) {
      return {
        ...snapshot,
        // Snapshots written before day leaders existed carry neither field, and
        // the board reads them as lists.
        krDayLeaders: snapshot.krDayLeaders
          ?? attachDayLeaderCatalysts(rankDayLeaders(snapshot.krLeadingStocks ?? [], "KRW"), snapshot.headlineFlow),
        // Not rebuilt off a snapshot: the candidates are live quotes for stocks
        // the snapshot never held, so an old board shows the section empty
        // rather than showing yesterday's followers as today's.
        krEtfLeaders: snapshot.krEtfLeaders ?? [],
        usEtfLeaders: snapshot.usEtfLeaders ?? [],
        krPairTrades: snapshot.krPairTrades ?? [],
        usDayLeaders: snapshot.usDayLeaders
          ?? attachDayLeaderCatalysts(rankDayLeaders(snapshot.usLeadingStocks ?? [], "USD"), snapshot.headlineFlow),
        // Read live even off a snapshot. Candidates are derived from our own
        // history tables rather than from a licensed feed, so they neither go
        // stale with the snapshot nor need MARKET_DATA_MODE to be licensed.
        usSurgeCandidates: await loadUsSurgeCandidateBoard(config),
        // Extended-hours prices, which the snapshot never holds: the board can be
        // hours old while the stocks it names are moving.
        usPremarketMovers: (await loadUsPremarketMovers(config)).movers,
        usOvernightGainers: await loadUsOvernightGainers(config).catch(() => []),
    // Tokens and the KOSPI200 night future since the last KR close (12/13). The 07:30 cloud
    // briefing reads them from the snapshot; it cannot reach the DB.
    offHoursMarks: await loadOffHoursMarks(config).catch(() => null),
        offHoursMarks: await loadOffHoursMarks(config).catch(() => null),
        usSectorMap: await loadUsSectorMap().catch(() => null),
        usSectorRanking: await usSectorRanking(config).catch(() => []),
        krEveningMaterial: await loadEveningMaterial(config).catch(() => []),
        krMorningThemes: await loadMorningThemeBoard(config).catch(() => []),
        providerStatuses: (snapshot.providerStatuses ?? []).map((status) => ({
          ...status,
          status: status.status === "ready" ? "mock" : status.status,
          message: `DB snapshot · ${status.message}`
        }))
      };
    }
  }

  const results = await Promise.all(
    providerAdapters.map((adapter) => runAdapter(adapter, config, checkedAt, canUseLicensedLiveData))
  );
  const payloads = results.map((result) => result.payload);
  const payloadsById = new Map(results.map((result) => [result.status.id, result.payload]));
  const krLeaders = preferredLeaders(payloadsById, "krLeadingStocks");
  const usLeaders = preferredLeaders(payloadsById, "usLeadingStocks");
  const statuses = noteUnusedLeaders(
    results.map((result) => result.status),
    { kr: krLeaders.providerId, us: usLeaders.providerId }
  );
  // Leaders are chosen by declared precedence rather than left to the merge,
  // which keeps every downstream figure on one ruler.
  const combined = {
    ...payloads.reduce(mergeMarketBoardData, baseMarketBoardData(statuses)),
    krLeadingStocks: await attachSymbolFlags(config, krLeaders.leaders),
    usLeadingStocks: await withExtendedUsLeaders(config, usLeaders.leaders)
  };
  // Both markets fill in the same way and neither feeds the theme ranking below:
  // a registered industry names a stock without evidence that anything moved
  // alongside it, so it cannot invent a theme group or a 짝꿍 behind it.
  const withKrIndustry = await attachIndustryThemes(config, combined, { key: "krLeadingStocks", resolve: resolveIndustryThemes });
  const merged = await attachIndustryThemes(config, withKrIndustry, { key: "usLeadingStocks", resolve: resolveUsIndustryThemes });
  // Themes are scored after the merge so every provider's leaders count toward
  // the same turnover ranking.
  const themeBriefs = [
    buildThemeBrief("derived-kr-theme-leadership", "시황 · 국내 강세 테마", merged.krLeadingStocks, "KRW", checkedAt),
    buildThemeBrief("derived-us-theme-leadership", "시황 · 미국 강세 테마", merged.usLeadingStocks, "USD", checkedAt)
  ].filter(Boolean);
  const withThemes = themeBriefs.length > 0
    ? { ...merged, marketBrief: mergeById(merged.marketBrief, themeBriefs) }
    : merged;
  const burst = await attachTurnoverBurst(await attachLeaderNews(config, withThemes));
  // Both sessions' closing rates, so a row can say what it did in the regular
  // session and what it did in the evening rather than only naming the book
  // that happens to be open.
  const withBurst = {
    ...burst,
    krLeadingStocks: await attachSessionRates(config, await attachSessionUniverse(config, burst.krLeadingStocks ?? []))
  };
  // Day leaders are derived last so they can read the recent-window turnover the
  // burst step attaches — without it a leader that spiked at 09:10 and went
  // quiet would outrank one the money is arriving at right now.
  // The catalyst says why a leader rose, which the ranking cannot: turnover
  // concentration looks identical whether the reason is shared with the theme
  // or belongs to one balance sheet.
  // 짝꿍 후보 are attached after the ranking and read a wider universe than it
  // does: the follower is smaller than the leader, so it is never in the
  // turnover list the ranking is drawn from.
  // Reasons run after pairing because two of the five generators read what the
  // pairing found: a shared reason with no peer moving scores lower than one
  // the theme confirmed, which is the check that keeps an industry headline
  // from being asserted as this stock's reason on a day only this stock moved.
  const krDayLeaders = await attachLeaderReasons(
    config,
    await attachPairCandidates(
      config,
      attachDayLeaderCatalysts(rankDayLeaders(withBurst.krLeadingStocks, "KRW"), withBurst.headlineFlow),
      withBurst.krLeadingStocks
    ),
    {
      // Asked about these companies by name rather than taken off the
      // market-wide feed: the newest thirty filings overlapped the day's
      // leaders zero times out of three builds, so the 공시 path — the
      // strongest evidence the engine has — could not fire at all.
      disclosures: await withTimeout(
        loadLeaderDisclosures(config, withBurst.krLeadingStocks.map((stock) => stock.symbol)),
        6000
      ).catch(() => withBurst.krDisclosures),
      headlines: withBurst.headlineFlow,
      macroSnapshot: withBurst.macroSnapshot,
      market: "KR"
    }
  );
  const krPairTrades = await buildKrPairPanels(config, buildPairBoard(krDayLeaders));
  const board = {
    ...withBurst,
    krDayLeaders,
    // The evening on NXT, which the leader board cannot describe: after 15:40
    // the KRX book is closed and the ranking it produces is yesterday repeating
    // itself. Read out of the collector's own record instead.
    krAfterPairs: krPairTrades.after,
    // The same candidates again, grouped by theme, because that is the unit the
    // trade is read in — 반도체 moving, and what has not moved with it yet.
    krPairTrades: krPairTrades.regular,
    // No 짝꿍 pass on this side, so peerCount comes straight off the ranking —
    // which is all the regime generator needs to tell a rotation from one stock
    // having a good day.
    usDayLeaders: await attachLeaderReasons(
      config,
      attachDayLeaderCatalysts(rankDayLeaders(withBurst.usLeadingStocks, "USD"), withBurst.headlineFlow),
      {
        disclosures: withBurst.usDisclosures,
        headlines: withBurst.headlineFlow,
        macroSnapshot: withBurst.macroSnapshot,
        market: "US"
      }
    ),
    // Not from any adapter: these read the history we collected ourselves, and
    // then what that history's candidates are doing outside the bell.
    usSurgeCandidates: await loadUsSurgeCandidateBoard(config),
    usPremarketMovers: (await loadUsPremarketMovers(config)).movers,
    // The last US regular session's biggest gainers, off our own samples. The
    // 07:30 cloud briefing reads them from the snapshot; it cannot reach the DB.
    usOvernightGainers: await loadUsOvernightGainers(config).catch(() => []),
    // The sector map image the collector draws once per US session; null until
    // the first one exists.
    usSectorMap: await loadUsSectorMap().catch(() => null),
    // The same sector ranking as the 08:20 brief (median per sector, best
    // first), so the 07:30 cloud briefing can name the strong US sectors.
    usSectorRanking: await usSectorRanking(config).catch(() => []),
    // Stocks the exchange has stopped, largest first. Read from the daily
    // universe pass rather than a ranking, because a halted stock has no
    // turnover to be ranked by and so appears in none of them - which is why
    // the board could not show one at all until now.
    krHaltedStocks: await loadHaltedStocks(config).catch(() => []),
    // 마감 뒤 재료 후보와 애프터 시세. 18:00·19:30 클라우드 루틴이 공시 없이 기사로만
    // 나온 재료를 놓치지 않게 읽습니다(2026-10-27 빛과전자).
    krEveningMaterial: await loadEveningMaterial(config).catch(() => []),
    // 밤사이 테마 재료(07:35 알림 목록 + ⚡ 사건 붙은 테마). 07:30 클라우드 아침 시황이
    // 스테이블코인 같은 사건 테마를 놓치지 않게 읽습니다(2026-12-03).
    krMorningThemes: await loadMorningThemeBoard(config).catch(() => []),
    // 종가배팅 후보. 조건도 성적표도 kr_daily_bars에서 나오므로 provider가
    // 응답하지 않아도 비어 있을 뿐 화면이 깨지지 않습니다.
    // 짝꿍매매 후보 -- 같은 테마 1등주가 상한가에 잠겼을 때의 2등주. 장중 분봉에서
    // 계산하므로 보드 빌드마다 갱신됩니다.
    krLimitPairs: await loadLimitPairCandidates(config).catch((error) => {
      console.warn("limit pair candidates unavailable", error instanceof Error ? error.message : error);

      return [];
    }),
    krCloseBetCandidates: await loadCloseBetCandidates(config).catch((error) => {
      console.warn("close bet candidates unavailable", error instanceof Error ? error.message : error);

      return [];
    }),
    // The ETF list has the same hole the leaders had: it comes off the live
    // ranking, and NXT's evening book carries no funds, so after 15:40 the tab
    // was empty. Read from the record like everything else.
    krEtfLeaders: await (async () => {
      const live = burst.krEtfLeaders ?? [];

      if (live.length > 0) return live;

      const day = await latestKrSessionDate(config, sessionDate("KR")).catch(() => sessionDate("KR"));

      return loadKrSessionUniverse(config, day, { etf: true }).catch(() => []);
    })(),
    // 강세 테마, one list per session. The live leader board follows whichever
    // book is open, so after 15:40 the panel headed 국내 강세 테마 was quietly
    // describing the NXT evening and the regular session had no panel at all.
    // Both come out of the record so each is true to the hours it names.
    // 저녁 패널이 구조적으로 못 보여주는 것 -- 잠긴 채 끝난 종목.
    krLimitUpEvening: await (async () => {
      const day = await latestKrSessionDate(config, sessionDate("KR")).catch(() => sessionDate("KR"));

      return loadLimitUpEvening(config, day).catch(() => []);
    })(),
    krSessionThemeStocks: await (async () => {
      const day = await latestKrSessionDate(config, sessionDate("KR")).catch(() => sessionDate("KR"));

      return {
        after: await loadThemeStocks(config, day, { window: "after" }).catch(() => []),
        regular: await loadThemeStocks(config, day, { window: "regular" }).catch(() => [])
      };
    })()
  };

  const dated = await withSymbolEvents(config, board);

  // The snapshot is a board to render later, not a record of what the feeds
  // said, so it keeps the browser's shape rather than the collector's.
  if (canUseLicensedLiveData) {
    await writeSnapshot(config, withoutRawPayloads(dated));
  }

  return includeRawPayloads ? dated : withoutRawPayloads(dated);
}
