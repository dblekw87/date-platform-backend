import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { buildThemeCandidates, formatThemeCandidates } from "./providers/theme-candidates.mjs";
import { collectProgramTrade, saveProgramTrade } from "./providers/program-trade.mjs";
import { collectListingBrokers } from "./providers/listing-brokers.mjs";
import { collectInvestorFlow } from "./providers/investor-flow.mjs";
import { collectShortLending } from "./providers/short-lending.mjs";
import { collectGeoNews } from "./providers/geo-news.mjs";
import { notifyGeoNews } from "./providers/geo-news-alert.mjs";
import { notifyMacroCalendar } from "./providers/macro-calendar-alert.mjs";
import { collectForeignEstimate, saveForeignEstimate } from "./providers/foreign-estimate.mjs";
import { collectKrDisclosures } from "./providers/kr-disclosures.mjs";
import { loadOvernightHoldSymbols, loadRecordedNames, loadSessionSymbols, saveMacroSamples, saveMarketNewsItems, saveMarketPriceSamples, saveSymbolFlags } from "./db/repositories.mjs";
import { calibrateCloseBet, calibrateLimitPair } from "./providers/calibration.mjs";
import { collectKrDailyBars, collectKrDailyBarsFromKis } from "./providers/kr-daily-bars.mjs";
import { recordKrListings } from "./providers/kr-listings.mjs";
import { loadKrUniverse, saveKrUniverse } from "./providers/kr-universe.mjs";
import { loadSymbolThemes, refreshThemes, themeDictionaryAgeMs } from "./providers/naver-themes.mjs";
import { getAccessToken, isKrMarketOpen, loadKisMarketBoard, loadKrQuotes } from "./providers/kis.mjs";
import { loadNaverMoverSymbols } from "./providers/naver-movers.mjs";
import { classifyTheme, naverThemeMap, naverThemeOf, setNaverThemes } from "./providers/themes.mjs";
import { notifyNewPairs } from "./providers/pair-alert.mjs";
import { notifyOpenSignals } from "./providers/open-signal-alert.mjs";
import { notifyUsSurges } from "./providers/us-surge-alert.mjs";
import { notifyUsPremarketSurges } from "./providers/us-premarket-alert.mjs";
import { notifyCautionWatch } from "./providers/caution-watch.mjs";
import { notifyContracts } from "./providers/contract-alert.mjs";
import { notifyCloseBet } from "./providers/close-bet-alert.mjs";
import { notifyEveningMaterial } from "./providers/evening-material-alert.mjs";
import { notifyAfterSurges } from "./providers/after-surge-alert.mjs";
import { logLateJumpDay, notifyLateJumps } from "./providers/late-jump-alert.mjs";
import { notifyMorningThemes } from "./providers/morning-theme-alert.mjs";
import { notifyUsThemes } from "./providers/us-theme-alert.mjs";
import { notifyIntradayThemes } from "./providers/intraday-theme-alert.mjs";
import { sampleKisNews } from "./providers/kis-news.mjs";
import { sampleKiwoomViewRank } from "./providers/kiwoom-view-rank.mjs";
import { collectVenueInvestorFlow } from "./providers/kiwoom-investor-flow.mjs";
import { collectNxtEligibility } from "./providers/kiwoom-nxt-list.mjs";
import { sampleHyperliquid, sampleKospiNightFuture } from "./providers/hyperliquid.mjs";
import { runShadowTrades } from "./shadow/shadow-trades.mjs";
import { notifySectorFollowers } from "./providers/sector-follower.mjs";
import { notifyOffHighCloseBet } from "./providers/offhigh-close-bet.mjs";
import { notifyIntradayDigest, notifyNightDigest } from "./providers/alert-digest.mjs";
import { featuredAlertDue, notifyFeatured } from "./providers/featured-alert.mjs";
import { notifyLeaders } from "./providers/leader-alert.mjs";
import { loadAfterHoursWatchlist } from "./providers/after-hours-watch.mjs";
import { notifyLimitUps, recordLimitUps } from "./providers/limit-up-alert.mjs";
import { notifyPreMarketSurges } from "./providers/premarket-surge-alert.mjs";
import { notifySangttaWatch } from "./providers/sangtta-watch.mjs";
import { notifyKrListings } from "./providers/kr-listing-alert.mjs";
import { notifyResearch, startResearchCollect } from "./providers/naver-research.mjs";
import { notifyMarketBrief } from "./providers/market-brief-alert.mjs";
import { notifyNewDelistNotices } from "./providers/us-delist-notice-alert.mjs";
import { notifyMorningFeedback } from "./providers/morning-feedback.mjs";
import { notifyWeekendBrief } from "./providers/weekend-brief.mjs";
import { materialAlertDue, notifyNewMaterial } from "./providers/material-alert.mjs";
import { loadCorpIndex } from "./providers/industry.mjs";
import { publishBoardSnapshot } from "./snapshot.mjs";
import { refreshUsSectorMap } from "./providers/us-sector-map.mjs";
import { rankDayLeaders } from "./providers/leadership.mjs";
import { loadPairQuotes } from "./providers/pairing.mjs";
import { isKrFineWindow, isRegularSession, krAfterHoursOpenMinute, krAfterHoursSettleMinute, krFineWindows, krNoPreMarket, krPreMarketCloseMinute, krSessionMinute, krTradingVenue, krxAfterMarketOpenMinute, sessionDate } from "./providers/market-session.mjs";
import { loadMarketData } from "./providers/market.mjs";
import { loadUsExtendedSamples, usMarketPhase } from "./providers/premarket.mjs";
import { getMarketBoard, loadNewsCorpusOnly } from "./routes/market-board.mjs";
import { collectKrMinuteBars, loadMinuteBarTargets } from "./providers/kr-minute-bars.mjs";
import { query } from "./db/client.mjs";

/**
 * Records the market to disk while the session runs.
 *
 * Until now a sample existed only if somebody happened to load the board, so
 * the record of any given day was whatever the browser tabs of that day
 * produced. Nothing can be learned from a series with holes wherever nobody was
 * watching, and the holes fall exactly on the mornings when the screen is busy
 * being traded rather than read.
 *
 * Sampling reads KIS directly rather than the assembled board. The board merges
 * every provider and the last writer wins, so what it reports as domestic
 * leadership can change source between two ticks; a stored series has to come
 * from one ruler.
 */

// Collection opens with the NXT pre-market rather than the KRX bell, because
// the leadership that matters at 09:10 is often already forming at 08:30.
const openMinute = 8 * 60;
const openBellMinute = 9 * 60;
const timeZone = "Asia/Seoul";

/*
 * 뉴스 수집 주기.
 *
 * 10분·45분이었습니다. 45분은 쿼터 계산이었는데 -- 한 번 받을 때마다 NewsAPI를
 * 한 번 부르고 무료 티어가 하루 100회 -- 그 계산은 이제 틀렸습니다. NewsAPI는
 * news.mjs 안에서 **자기 시계(2시간)**로 따로 돌아 수집 주기와 무관하고, 나머지
 * 소스(구글 RSS·네이버 API Hub·언론사 피드)는 한도가 없습니다.
 *
 * 당긴 이유는 알림입니다. 기사가 들어와야 재료·특징주 알림이 그것을 보는데,
 * 10분 주기면 09:04 기사를 09:10에 받아 09:1x에 보냅니다 -- 그 사이에 소형주는
 * 상한가에 잠깁니다(24%에서 잠기기까지 중앙값 5분). 장 밖 10분은 아침 프리마켓
 * 전(08:00 이전)과 밤에 나온 재료를 놓치지 않을 만큼입니다.
 *
 * 한 번 받는 데 피드 열두 개를 부르므로 3분 아래로는 내리지 않습니다 -- 같은
 * 헤드라인을 다시 읽는 데 하루를 쓰게 됩니다.
 */
const newsIntervalMs = 3 * 60_000;
/* 한 틱에 시세를 새로 물을 종목 수의 상한. KIS는 두 개씩 묶어 200ms를 쉬므로 40이면
   4초쯤입니다. 2026-09-29 기준 10% 이상 오른 종목이 하루 37개라 상한에 잘 안 닿습니다. */
const moverSampleCap = 40;
const offHoursNewsIntervalMs = 10 * 60_000;
const idleIntervalMs = 60_000;

/*
 * 로그에 찍는 시각은 **항상 한국시간**입니다.
 *
 * 국내장과 미국장을 함께 다루지만 읽는 사람은 한 명이고 한국에 있습니다. 미국
 * 구간을 동부시각으로 적으면 읽을 때마다 열세 시간을 머릿속에서 더해야 하고,
 * ISO(...Z)로 적으면 아홉 시간을 빼야 합니다. 둘 다 실수를 부릅니다.
 *
 * 장 판정은 각 거래소의 시간대로 하되(서머타임이 있으니 그래야 맞습니다) 사람이
 * 보는 자리에서는 전부 KST로 바꿔 적습니다. 기계의 시간대 설정과 무관하게
 * Intl에 Asia/Seoul을 직접 넘기므로 재부팅하거나 PC 시간대를 바꿔도 같습니다.
 */
function seoulStamp(at = new Date()) {
  const when = at instanceof Date ? at : new Date(at);

  if (Number.isNaN(when.getTime())) return String(at);

  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(when).replace(",", "") + " KST";
}
function seoulMinute(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(now);
  const value = (type) => parts.find((part) => part.type === type)?.value ?? "";

  const date = `${value("year")}-${value("month")}-${value("day")}`;

  // 수능일처럼 장이 통째로 늦는 날은 시계를 당겨 읽습니다(market-session.mjs krSessionMinute).
  return {
    date,
    minute: krSessionMinute(date, (Number(value("hour")) % 24) * 60 + Number(value("minute"))),
    second: Number(value("second")),
    weekday: value("weekday")
  };
}

function isCollecting(now = new Date()) {
  const { date, minute, weekday } = seoulMinute(now);

  if (weekday === "Sat" || weekday === "Sun") return false;
  // 수능일엔 NXT 프리마켓이 없습니다 -- 당긴 시계의 08:00~09:00(실제 09:00~10:00)은 거래가 없는 시간.
  if (krNoPreMarket(date) && minute < openBellMinute) return false;
  // Nothing trades between the NXT pre-market and the KRX bell. Measured
  // 2026-08-18: the 08:54 and 08:59 samples carried identical turnover across
  // all 39 names, to the won - a book with no trades in it, recorded twice as
  // though it were moving.
  if (minute >= krPreMarketCloseMinute && minute < openBellMinute) return false;

  return minute >= openMinute && minute < krAfterHoursSettleMinute;
}

/**
 * 15:40 to 20:00, when NXT is the only book trading.
 *
 * A leader that ran at 15:00 has followers that often do not move until the
 * next morning, and the tape between those two points was blank: the collector
 * stopped at 15:40 and did not start again until 08:00. Measured on 2026-08-18,
 * KRX repeats its close all evening while NXT traded 109 billion won in twenty
 * minutes, so the evening is real and it is only visible on one venue.
 */
function isAfterHours(minute) {
  return minute >= krAfterHoursOpenMinute && minute < krAfterHoursSettleMinute;
}

// 분 단위로 훑는 구간은 market-session.mjs가 정의합니다. 여기서 따로 들고 있었을
// 때 미국 파이프라인이 그 존재를 몰라 08:04·08:05를 밀어냈습니다.
const [preMarketFine, openBellFine] = krFineWindows;
const preMarketFineFrom = preMarketFine.from;
const preMarketFineTo = preMarketFine.to;

/**
 * How often to sample, by where the session is.
 *
 * The first half hour after the bell is sampled every minute because that is
 * the window the whole exercise is for: telling which stock is leading while
 * there is still time to trade the one behind it. A five minute tick would put
 * three readings across the entire decision.
 *
 * 08:00~08:15도 같은 이유로 1분입니다. 애프터마켓 종가배팅은 프리마켓이 열리고
 * 1~2분 안에 나오는 매매인데 5분 간격으로는 그 자리를 잴 수가 없습니다 --
 * 2026-08-21 틱이 08:01 / 08:06 / 08:12였습니다. 진입 쪽(19:30~20:00)은 5분으로
 * 둡니다. 들어갈 자리를 고르는 데는 몇 분의 여유가 있고 나올 때는 없습니다.
 *
 * 프리마켓은 백 종목 남짓이라 이미 1분으로 도는 09:00~09:30(568종목)보다 가벼운
 * 패스입니다.
 */
function intervalMsFor(minute) {
  if (minute >= preMarketFineFrom && minute < preMarketFineTo) return 60_000;
  if (minute < openBellFine.from) return 5 * 60_000;
  if (minute < openBellFine.to) return 60_000;
  if (minute < 10 * 60) return 2 * 60_000;

  return 5 * 60_000;
}

// 15:40 is both the end of the KRX pass and the start of the NXT one, so it is
// a single boundary. The others are cadence changes inside the morning.
const cadenceBoundaries = [
  preMarketFineFrom, preMarketFineTo, krPreMarketCloseMinute, openBellMinute,
  openBellFine.to, 10 * 60, krAfterHoursOpenMinute
];

/**
 * Never sleep across a change of cadence.
 *
 * The interval is chosen from the minute the tick runs in, but it decides when
 * the next one happens, so a tick at 08:59 books itself five minutes out and
 * wakes at 09:04 — inside the window that is supposed to be sampled every
 * minute, having skipped its first five. Measured on the first collection day:
 * 08:59:42, then nothing until 09:04:49.
 *
 * Those five minutes are the ones the whole feature is for. Waking exactly on
 * the boundary instead costs one extra sample a day at worst.
 */
export function delayMsFrom(minute, second) {
  const nextBoundary = cadenceBoundaries.find((boundary) => boundary > minute);

  if (nextBoundary === undefined) return intervalMsFor(minute);

  const untilBoundary = (nextBoundary - minute) * 60_000 - second * 1000;

  return Math.max(1_000, Math.min(intervalMsFor(minute), untilBoundary));
}

/**
 * The leaders, and then the stocks that could follow them.
 *
 * Recording only the leaders would have reproduced one layer down the exact
 * flaw the 짝꿍 work had to fix in peerCounts: a leader list can only show
 * lead-lag between leaders, and the stock that follows one is smaller by
 * definition and never in it. 삼화콘덴서 has to be in the record before anything
 * can be learned about it following 삼성전기.
 *
 * The follower pass costs the same KIS calls a board build was paying at
 * request time, moved onto this tick — so it is also what warms the per-symbol
 * quote cache the board reads. The cold build was thirteen seconds of calls for
 * exactly these names.
 */
async function samplePrices(config) {
  const payload = await loadKisMarketBoard(config);
  const stocks = payload?.krLeadingStocks ?? [];

  if (stocks.length === 0) return 0;

  // Pre-market rows come from NXT and the rest from KRX. Recorded rather than
  // merged: the two books have separate turnover, and a series that silently
  // switched venue at 09:00 would show a break that was never a trade.
  const venue = stocks[0]?.venue === "NXT" ? "kis:nxt" : "kis:krx";
  const observedAt = new Date().toISOString();
  const day = sessionDate("KR");
  let saved = await saveMarketPriceSamples(config, {
    market: "KR",
    observedAt,
    sessionDate: day,
    source: venue,
    stocks
  });

  try {
    const followers = await loadPairQuotes(config, rankDayLeaders(stocks, "KRW"), stocks);

    if (followers.length > 0) {
      // A separate source, because the two populations answer different
      // questions and must not be read as one ranking: these carry no
      // leader_rank worth reading, they are simply the names in the same theme.
      saved += await saveMarketPriceSamples(config, {
        market: "KR",
        observedAt,
        ranked: false,
        sessionDate: day,
        source: `${venue}:pair`,
        stocks: followers
      });
    }
  } catch (error) {
    // The leaders are already written. A follower pass that fails costs the
    // followers for one tick, not the tick.
    console.warn("collector: follower sample failed", error instanceof Error ? error.message : error);
  }

  /*
   * 많이 올랐는데 KIS 랭킹에 없는 종목.
   *
   * 랭킹은 60종목이고 거래대금 순입니다. 오늘 크게 오른 작은 종목이 그 안에 못 들면
   * 표본이 한 줄도 안 쌓이고, 표본이 없으면 상따 감시가 그 종목을 못 봅니다 --
   * 2026-09-29 테라뷰가 +30% 상한가로 마감했는데 우리 표본은 0건이었고, 사용자가
   * 그것을 직접 잡는 동안 우리 알림은 나갈 수가 없었습니다.
   *
   * 네이버 상승률 목록에서 **코드만** 얻고 시세는 KIS에 다시 물어 채웁니다. 네이버
   * 숫자를 그대로 넣으면 같은 표에 두 자로 잰 값이 섞입니다.
   *
   * 앞의 두 무리와 source를 나눕니다. 이쪽은 거래대금 순위가 아니라 등락률로 뽑은
   * 것이라 leader_rank가 없고, 셋을 한 모집단으로 읽으면 순위가 뜻을 잃습니다.
   */
  try {
    const seen = new Set(stocks.map((stock) => stock.symbol));
    const movers = await loadNaverMoverSymbols();
    const missing = movers.filter((mover) => !seen.has(mover.symbol)).slice(0, moverSampleCap);

    if (missing.length > 0) {
      const quotes = await loadKrQuotes(config, missing.map((mover) => mover.symbol), venue === "kis:nxt" ? "NX" : "J");
      /*
       * 이름은 네이버 것을 씁니다.
       *
       * 종목 지정 조회(inquire-price)는 한글 이름을 안 돌려줍니다 -- name 자리에
       * 코드가 그대로 들어옵니다. 그대로 저장하면 알림에 "950250 +29.1%"처럼 찍히고,
       * 코드만 온 알림은 그 순간 무엇인지 알 수 없습니다. 랭킹 쪽은 hts_kor_isnm이
       * 같이 와서 이 문제가 없었습니다.
       */
      const names = new Map(missing.map((mover) => [mover.symbol, mover.name]));
      const named = quotes.map((quote) => ({ ...quote, name: names.get(quote.symbol) ?? quote.name }));

      if (named.length > 0) {
        saved += await saveMarketPriceSamples(config, {
          market: "KR",
          observedAt,
          ranked: false,
          sessionDate: day,
          source: `${venue}:up`,
          stocks: named
        });
      }
    }
  } catch (error) {
    console.warn("collector: mover sample failed", error instanceof Error ? error.message : error);
  }

  /*
   * 많이 오른 우선주. 2026-11-06 폭락장에서 상한가권 대부분이 우선주였는데 표본에 하나도
   * 없었습니다 -- 순위도 네이버 목록도 우선주를 일부러 빼고 있었습니다(재료는 본주에 붙으니까).
   *
   * source를 `kis-pref:`로 따로 둡니다. `kis:krx%`로 읽는 곳이 상한가 감지·상따 감시·
   * 종가배팅 등 열 곳이 넘어서, 거기 섞으면 알림에 우선주가 끼어듭니다. 이쪽은 기록만이고
   * 알림은 그대로입니다.
   */
  try {
    const preferred = (await loadNaverMoverSymbols({ preferred: true })).slice(0, moverSampleCap);

    if (preferred.length > 0) {
      const quotes = await loadKrQuotes(config, preferred.map((mover) => mover.symbol), venue === "kis:nxt" ? "NX" : "J");
      const names = new Map(preferred.map((mover) => [mover.symbol, mover.name]));
      const named = quotes.map((quote) => ({ ...quote, name: names.get(quote.symbol) ?? quote.name }));

      if (named.length > 0) {
        saved += await saveMarketPriceSamples(config, {
          market: "KR",
          observedAt,
          ranked: false,
          sessionDate: day,
          source: venue === "kis:nxt" ? "kis-pref:nxt" : "kis-pref:krx",
          stocks: named
        });
      }
    }
  } catch (error) {
    console.warn("collector: preferred sample failed", error instanceof Error ? error.message : error);
  }

  return saved;
}

/**
 * The day's unexplained groups, written once when the KRX session closes.
 *
 * 남북경협 was found on 2026-08-18 because somebody looked at the board and
 * asked why the top three leaders had no theme. Nothing in the system would
 * have raised it, and the six names were out of the leader list by 09:20 - the
 * evidence is gone from the screen long before anyone reads it, and only the
 * stored series still holds it.
 *
 * Written to a file rather than logged, because it is read the next morning
 * rather than watched, and the server log is a stream of collector ticks by
 * then. Failing to write a report is never a reason to interrupt collecting.
 *
 * Finding the group is the automatable half. Naming it is not: the same run
 * that surfaced 남북경협 also grouped 파두 and 후성 with the semiconductor names,
 * and they belong to neither.
 */
/*
 * 하락장 사례집(scripts/down-day-catalog.mjs)을 하락일마다 남깁니다. 11/06 사용자가
 * "하락장마다 수집해 줬으면"이라고 했는데 스크립트만 있고 아무도 부르지 않아, 11/20까지
 * 세션에서 손으로 돌렸습니다(11/22 사용자 "하락장일 때 어떤 테마로 또 어떤 개별주들이
 * 올랐는지 수집해줘"). 하락장 판정(전 종목 중앙 −1.2% 이하)은 스크립트가 하고, 아닌 날은
 * 한 줄만 찍으니 파일을 만들지 않습니다. 재료 분류는 여전히 사람·Claude 몫입니다.
 */
const runScript = promisify(execFile);

async function writeDownDayCatalog(day) {
  try {
    const { stdout } = await runScript(process.execPath, ["scripts/down-day-catalog.mjs", day], {
      maxBuffer: 4 * 1024 * 1024,
      timeout: 120_000
    });

    if (!stdout.includes("하락장 사례")) {
      console.log(`collector: down-day catalog · ${stdout.trim().split("\n")[0]}`);

      return;
    }

    await mkdir("logs", { recursive: true });
    await writeFile(`logs/down-day-${day}.log`, stdout, "utf8");

    console.log(`collector: down-day catalog written · logs/down-day-${day}.log`);
  } catch (error) {
    console.warn("collector: down-day catalog failed", error instanceof Error ? error.message : error);
  }
}

async function writeThemeReport(config, day) {
  try {
    const report = await buildThemeCandidates(config, day);

    if (report.symbols === 0) return;

    // Written whole rather than appended: the report is a view of stored rows,
    // so regenerating it after a restart should replace the day rather than
    // leave two copies for someone to diff in the morning.
    await mkdir("logs", { recursive: true });
    await writeFile(`logs/theme-candidates-${day}.log`, `${formatThemeCandidates(report)}
`, "utf8");

    console.log(`collector: theme report written · ${report.groups.length} groups · logs/theme-candidates-${day}.log`);
  } catch (error) {
    console.warn("collector: theme report failed", error instanceof Error ? error.message : error);
  }
}

/**
 * Symbols NXT does not answer for, remembered so the evening pass stops asking.
 *
 * Measured on the first NXT evening: of 312 names, the same 188 returned nothing
 * on two consecutive passes - zero random failures - and all 188 answered on
 * KRX. That is a listing gap, not a rate limit, and re-asking cost a retry pass
 * over 188 symbols every five minutes plus a warning line that made a normal
 * evening look broken.
 *
 * An hour rather than the whole session, because tonight's silence is not proof
 * of tomorrow's: a stock NXT lists can simply have no evening interest at 19:49
 * and quotes at 16:30. Forgetting periodically costs one wasted request an hour
 * and cannot strand a symbol that comes back.
 */
const nxtSilenceMs = 60 * 60_000;
const nxtSilentUntil = new Map();

// A pass over everything seen today costs about 24 seconds for 237 names, so it
// runs at five minutes and never on the tick's critical path.
const seenIntervalMs = 5 * 60_000;

let seenRunning = false;

/**
 * The name and theme a bare quote does not carry.
 *
 * loadKisMarketBoard classifies as it builds, but loadKrQuotes answers with a
 * price and nothing else, so the two widest passes - the seen sweep and the
 * evening follow - stored 30,963 rows on 2026-08-19 without a single theme on
 * them. That is the whole population the theme panel is meant to read, so it
 * was grouping the 251 ranked names and calling it the market.
 *
 * The name is missing for a reason worth writing down: KIS inquire-price simply
 * does not return one. Probed on 064550, the only name-ish fields in the
 * response are the market (KOSDAQ) and the industry (제약), so the quote falls
 * back to its own code and 바이오니아 was recorded as "064550". DART's
 * corporation index already maps code to name and is cached on disk for the
 * industry lookup, so it is read once and kept.
 *
 * Both lookups are in memory after that, so this is free on every tick. The
 * name is resolved first because classifyTheme reads it.
 */
let symbolNames = null;

async function withThemes(config, quotes) {
  if (symbolNames === null) {
    try {
      const index = await loadCorpIndex(config);

      symbolNames = new Map(Object.entries(index).map(([symbol, entry]) => [symbol, entry.corpName]));
    } catch (error) {
      console.warn("collector: corp index unavailable", error instanceof Error ? error.message : error);
      symbolNames = new Map();
    }

    // DART does not list every symbol the exchange ranks. 950260 is
    // 인제니아테라퓨틱스(Reg.S), a foreign Reg.S listing absent from the
    // corporation index, so the sweep stored its code and the 짝꿍 panel showed
    // "950260" as a theme's leader — while the ranking rows had carried the name
    // all along. Whatever the ranking already named, the sweep can reuse.
    try {
      const seen = await loadRecordedNames(config);

      for (const [symbol, name] of seen) {
        if (!symbolNames.has(symbol)) symbolNames.set(symbol, name);
      }
    } catch (error) {
      console.warn("collector: recorded names unavailable", error instanceof Error ? error.message : error);
    }
  }

  return quotes.map((quote) => {
    // A quote whose name is its own code is a quote KIS did not name.
    const name = quote.name && quote.name !== quote.symbol
      ? quote.name
      : symbolNames.get(quote.symbol) ?? quote.name;

    return { ...quote, name, theme: quote.theme ?? classifyTheme(quote.symbol, name) };
  });
}

/**
 * Every stock the day has already shown us, whether or not it is ranked now.
 *
 * The turnover ranking is a keyhole: a stock is visible only while it is inside
 * the top of it, so the record holds the middle of a move and neither end. On
 * 2026-08-19 this cost four separate things before lunch - 대화제약 first
 * appeared already up 11.38%, 바이오니아 was recorded once at 09:03 and then
 * vanished for eleven minutes during which it fell to about 14% and came back
 * to 26%, and SHD's first tick of the day was its limit-up. The eleven minutes
 * are the ones a 짝꿍 sets up or fails in, and none of it was written down.
 *
 * So once a symbol has been seen, it keeps being sampled. Unranked and under
 * its own source, because these are not a leader list and must not be read as
 * one.
 *
 * Started rather than awaited. The 09:00-09:30 leaders are sampled every minute
 * and that cadence is the entire point of the exercise; a 24 second pass in the
 * middle of the tick would push it out. Guarded so a slow pass cannot overlap
 * itself.
 */
function startSeenSample(config) {
  if (seenRunning) return;

  seenRunning = true;

  (async () => {
    const day = sessionDate("KR");
    const venue = krTradingVenue();
    const recorded = await loadSessionSymbols(config, { market: "KR", sessionDate: day });
    // 프리마켓에는 어제 신호 종목도 묻습니다 -- 오늘 팔 것들이라 순위에 없어도
    // 08시 가격이 있어야 "08시 매도 vs 09:05 매도"를 잴 수 있습니다. 한 번 찍히면
    // 위 목록에 들어가 정규장에도 계속 따라갑니다. NXT에 없는 종목은 프리에 답이 없어
    // 목록에 못 들어갔고, 그래서 정규장에서도 묻지 않았습니다(12/09 금호전기 — 사용자 보유인데
    // 장중 표본 0, 7,100 고점을 못 봄; 어제 신호 204종목 중 33개가 하루 종일 빠짐).
    // 그래서 정규장에도 묻습니다. 한 번 찍히면 recorded 에 들어가니 늘어나는 건 첫 회뿐입니다.
    const holds = await loadOvernightHoldSymbols(config, { sessionDate: day }).catch(() => []);
    const symbols = [...new Set([...recorded, ...holds])];

    if (symbols.length === 0) return;

    const quotes = await loadKrQuotes(config, symbols, venue);

    if (quotes.length === 0) return;

    const saved = await saveMarketPriceSamples(config, {
      market: "KR",
      observedAt: new Date().toISOString(),
      ranked: false,
      sessionDate: day,
      source: `kis:${venue === "NX" ? "nxt" : "krx"}:seen`,
      stocks: await withThemes(config, quotes)
    });
    // Designations ride along on the same quotes, so this is free. Written from
    // the widest pass because it is the one that sees every symbol.
    const flagged = await saveSymbolFlags(config, { sessionDate: day, stocks: quotes })
      .catch((error) => {
        console.warn("collector: symbol flags failed", error instanceof Error ? error.message : error);

        return 0;
      });

    if (saved > 0) console.log(`collector: ${saved} seen-symbol samples · ${flagged} flags`);
  })()
    .catch((error) => console.warn("collector: seen sample failed", error instanceof Error ? error.message : error))
    .finally(() => {
      seenRunning = false;
    });
}

/**
 * The evening, following the day's names rather than ranking the evening book.
 *
 * Not a second leader ranking. NXT after 15:40 is thin enough that a few
 * hundred million won tops a turnover list, which would return a different cast
 * every tick and none of it the cast the day was about. The question worth
 * answering after the close is narrower: the stocks that led today, and the
 * ones that were supposed to follow them, where did they end up before tomorrow
 * opens.
 *
 * Stored with no rank and under its own source, so nothing downstream can read
 * an evening print as a leader or sum its turnover into the KRX day.
 */
async function sampleAfterHours(config) {
  const day = sessionDate("KR");
  const recorded = await loadSessionSymbols(config, { market: "KR", sessionDate: day });
  // 낮 순위에 없어도 저녁 재료가 붙은 종목과 그 가족은 봅니다. after-hours-watch.mjs 참고.
  const watched = await loadAfterHoursWatchlist(config, day).catch(() => []);
  const symbols = [...new Set([...recorded, ...watched])]
    .filter((symbol) => (nxtSilentUntil.get(symbol) ?? 0) < Date.now());

  if (symbols.length === 0) return 0;

  const quotes = await loadKrQuotes(config, symbols, "NX");
  const answered = new Set(quotes.map((quote) => quote.symbol));

  for (const symbol of symbols) {
    if (!answered.has(symbol)) nxtSilentUntil.set(symbol, Date.now() + nxtSilenceMs);
  }

  const observedAt = new Date().toISOString();
  let saved = 0;

  if (quotes.length > 0) {
    saved += await saveMarketPriceSamples(config, {
      market: "KR",
      observedAt,
      ranked: false,
      sessionDate: day,
      source: "kis:nxt:after",
      stocks: await withThemes(config, quotes)
    });
  }

  /*
   * 16:00부터는 KRX 책도 다시 열립니다(2026-09-14 애프터마켓 신설). 같은 종목을
   * `J`로 한 번 더 물어 **따로** 저장합니다 -- 두 시장의 값을 합치지도, 화면에
   * 올리지도 않습니다. 질문은 셋입니다: J가 저녁에 실제로 움직이는가, NXT와 가격이
   * 다른가, 거래대금은 어느 책이 두꺼운가. 첫날 값을 안 찍으면 첫날은 영영 없습니다.
   *
   * 이름이 `kis:krx:after`가 아닌 것은 `LIKE 'kis:krx%'`가 열 곳 넘게 "정규장"의 뜻으로
   * 쓰이기 때문입니다 -- 그 접두사면 종가배팅·상한가 감지·테마 판정이 저녁 J 값을
   * 낮 값으로 읽습니다. `kis:after:krx`는 어느 패턴에도 안 걸립니다.
   *
   * 16:00 전에는 묻지 않습니다. 그 시간의 J는 15:30 종가로 얼어 있어 죽은 값입니다.
   * NX처럼 침묵 기억을 두지 않는 것은, J는 전 종목을 답하므로 "안 답한다"가 아니라
   * "움직이지 않는다"가 질문이기 때문입니다. 움직이지 않는 값도 그 자체가 답입니다.
   */
  if (seoulMinute().minute >= krxAfterMarketOpenMinute) {
    const krx = await loadKrQuotes(config, [...new Set([...recorded, ...watched])], "J");

    if (krx.length > 0) {
      saved += await saveMarketPriceSamples(config, {
        market: "KR",
        observedAt,
        ranked: false,
        sessionDate: day,
        source: "kis:after:krx",
        stocks: await withThemes(config, krx)
      });
    }
  }

  return saved;
}

/*
 * 24%↑ 종목만 독립된 1분 타이머로.
 *
 * 메인 루프는 setTimeout으로 자기 자신을 다시 예약하는 구조라, 10:00~15:30 내내
 * 그 간격이 5분입니다. `sangtta-watch.mjs`·`limit-up-alert.mjs` 안의 "1분마다
 * 확인"은 **그 함수가 실제로 불려야** 의미가 있는데, 메인 루프 자체가 5분에 한 번만
 * 부르니 안의 1분 체크는 장식이었습니다 -- 09:00~09:30(개장 30분)에만 진짜
 * 1분이었습니다. 2026-09-17 코닉오토메이션이 10:01 +23.9%에서 10:06 +30.0%로
 * 5분 표본 사이를 그대로 건너뛴 것이 증거입니다.
 *
 * 메인 루프 전체를 1분으로 당기면 순위 종목 전부(500종목 안팎)를 하루 종일 매분
 * 물어야 해서 비용이 너무 큽니다. 대신 **이미 24% 위인 종목만** 별도 setInterval로
 * 매분 다시 묻습니다 -- 후보가 없으면 이 타이머는 쿼리 한 번으로 끝납니다.
 *
 * source는 `kis:krx:hot`, `LIKE 'kis:krx%'`에 걸립니다(의도한 것). 상한가 감지·
 * 짝꿍·종가배팅·테마 판정이 전부 "최신 표본"을 찾는 패턴이라 더 잦은 값이 끼어도
 * 안전하고, 오히려 limit-up-detect의 "3분 연속 확인" 조건이 더 빨리 채워집니다.
 * 저녁 애프터마켓의 `kis:after:krx`와 달리 이건 정규장 값 그 자체라 구분해 둘
 * 이유가 없습니다.
 *
 * 표본을 쓴 뒤에 상한가·상따 감시를 직접 부릅니다 -- 새 표본이 있어야 볼 게
 * 생기고, 두 함수 다 자기 안의 lastRunAt로 중복 발송을 막으므로 메인 루프가
 * 같은 틱에 또 불러도 안전합니다.
 */
let hotWatchRunning = false;

async function startHotSymbolWatch(config) {
  if (hotWatchRunning) return;

  const now = new Date();

  if (!isCollecting(now) || !isRegularSession("KR", now)) return;
  if (!(await isKrMarketOpen(config, now).catch(() => false))) return;

  const { minute } = seoulMinute(now);

  // 메인 루프가 이미 1분인 구간(개장 30분)에서는 할 일이 없습니다.
  if (intervalMsFor(minute) <= 60_000) return;

  hotWatchRunning = true;

  try {
    const day = sessionDate("KR");
    const { rows } = await query(config, `
      SELECT DISTINCT ON (symbol) symbol
        FROM market_price_samples
       WHERE market = 'KR' AND session_date = $1::date AND source LIKE 'kis:krx%'
         AND change_rate >= 24 AND change_rate < 29.5
         AND observed_at >= now() - interval '10 minutes'
       ORDER BY symbol, observed_at DESC`, [day]);
    const symbols = rows.map((row) => row.symbol);

    if (symbols.length === 0) return;

    const quotes = await loadKrQuotes(config, symbols, "J");

    if (quotes.length === 0) return;

    const saved = await saveMarketPriceSamples(config, {
      market: "KR",
      observedAt: new Date().toISOString(),
      ranked: false,
      sessionDate: day,
      source: "kis:krx:hot",
      stocks: await withThemes(config, quotes)
    });

    if (saved > 0) console.log(`collector: ${saved} hot-symbol price samples (24%+, ${symbols.length} watched)`);

    await notifySangttaWatch(config, { url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: hot-watch sangtta failed", error instanceof Error ? error.message : error));
    await notifyLimitUps(config, { url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: hot-watch limit-up failed", error instanceof Error ? error.message : error));
  } catch (error) {
    console.warn("collector: hot symbol watch failed", error instanceof Error ? error.message : error);
  } finally {
    hotWatchRunning = false;
  }
}

// One screener call a tick, and the whole US session is six and a half hours,
// so there is nothing to gain from the minute cadence the Korean open needs.
const usIntervalMs = 5 * 60_000;
const usExtendedIntervalMs = 10 * 60_000;

/**
 * The US leaders, while the US session is actually open.
 *
 * Only during the regular session, and that is measured rather than assumed.
 * At 20:26 KST - the middle of the US pre-market - Yahoo's screener returned
 * AXTI +17.5527, CBRS +15.0699 and SNDK +8.88057, which are Monday's closes to
 * the second decimal. It reports the last completed session and does not move
 * outside one, so sampling it before the open (22:30 KST in US daylight time,
 * 23:30 outside it) would write yesterday's numbers over
 * and over, the same trap as asking KRX in the evening.
 *
 * The pre-market and after-market need the per-symbol chart against a
 * watchlist, which is a different mechanism and a separate decision about who
 * is on that list.
 */
async function sampleUsPrices(config) {
  const payload = await loadMarketData(config);
  const stocks = payload?.usLeadingStocks ?? [];

  if (stocks.length === 0) return 0;

  return saveMarketPriceSamples(config, {
    market: "US",
    observedAt: new Date().toISOString(),
    // The screener ranks by turnover, which is the same question the domestic
    // ranking answers, so the rank is worth keeping.
    sessionDate: sessionDate("US"),
    source: "yahoo:us:regular",
    stocks
  });
}

/**
 * The whole watchlist during the session, beside the screener's thirty.
 *
 * The screener is the only US ranking there is and it answers with thirty
 * names, so from the bell to the close everything else was invisible. Measured
 * 2026-08-19 at 22:48 against a broker's list of the day's risers: of eighteen
 * names above +20%, the board had one. The others were not missing from the
 * market, they were missing from the question.
 *
 * Started rather than awaited, and guarded, exactly as the domestic sweep is: a
 * 1,200-name pass takes about three minutes and must not delay the five-minute
 * screener tick behind it.
 */
let usSeenRunning = false;

function startUsSeenSample(config) {
  if (usSeenRunning) return;

  usSeenRunning = true;

  (async () => {
    const { stocks } = await loadUsExtendedSamples(config, { allowRegular: true });

    if (stocks.length === 0) return;

    const saved = await saveMarketPriceSamples(config, {
      market: "US",
      observedAt: new Date().toISOString(),
      ranked: false,
      sessionDate: sessionDate("US"),
      source: "yahoo:us:regular:seen",
      stocks
    });

    if (saved > 0) console.log(`collector: ${saved} US session-wide samples`);
  })()
    .catch((error) => console.warn("collector: US seen sample failed", error instanceof Error ? error.message : error))
    .finally(() => {
      usSeenRunning = false;
    });
}

/**
 * The US pre-market and after-market, which the screener cannot see.
 *
 * A different mechanism from the session pass and not a choice: the screener is
 * frozen outside the bell, so these hours have to be read one symbol at a time
 * against a list decided in advance. Measured live at 20:18 KST - 431 of a 475
 * name watchlist answered in 25 seconds, with PFSA +113% and WETO +44%, both
 * matching what a broker's screen showed for the same minute.
 *
 * Stored unranked. There is no turnover to rank on out here, and the watchlist
 * is not the market - a stock missing from it is missing from this entirely,
 * which is a limit of the free data rather than a fact about the day.
 */
async function sampleUsExtended(config) {
  const { phase, stocks } = await loadUsExtendedSamples(config);

  if (stocks.length === 0) return 0;

  return saveMarketPriceSamples(config, {
    market: "US",
    observedAt: new Date().toISOString(),
    ranked: false,
    sessionDate: sessionDate("US"),
    source: `yahoo:us:${phase}`,
    stocks
  });
}

// 16:10, not 15:40. KIS leaves today's row blank until the session settles, and
// a pass run at the handover stores nothing while looking like it worked.
const investorFlowMinute = 16 * 60 + 10;
let investorFlowDay = null;
let investorFlowRunning = false;

/**
 * 투자자별 매매동향 — 하루 한 번, 정산된 뒤에.
 *
 * 개인·외국인·기관 순매수는 프로그램매매가 답하지 못하는 "누가"를 말합니다. 손으로
 * 한 번 돌려 8/19치를 넣어둔 뒤 자동화가 없어서 이틀치가 비었습니다.
 *
 * 종목당 요청 하나이고 그날 본 전 종목을 훑으므로 1분 가까이 걸립니다. 저녁 표본
 * 틱을 붙잡지 않도록 await 하지 않습니다.
 */
function startInvestorFlow(config, minute) {
  const day = sessionDate("KR");

  if (investorFlowRunning || investorFlowDay === day || minute < investorFlowMinute) return;

  investorFlowDay = day;
  investorFlowRunning = true;

  (async () => {
    const symbols = await loadSessionSymbols(config, { market: "KR", sessionDate: day });

    if (symbols.length === 0) return;

    const { answered, saved } = await collectInvestorFlow(config, symbols, {
      log: (message) => console.log(`collector: ${message}`)
    });

    if (saved === 0) console.warn(`collector: investor flow stored nothing for ${day} (${answered} answered)`);
  })()
    .catch((error) => {
      // Let tomorrow try again rather than losing the day to one bad evening.
      investorFlowDay = null;
      console.warn("collector: investor flow failed", error instanceof Error ? error.message : error);
    })
    .finally(() => {
      investorFlowRunning = false;
    });
}


// 16:20, after the investor-flow pass so the two do not share KIS's burst limit.
const shortLendingMinute = 16 * 60 + 20;
let shortLendingDay = null;
let shortLendingRunning = false;

/**
 * 공매도·대차 — 하루 한 번, 그날 본 종목만.
 *
 * 2026-10-23 사용자 가설("소형주는 공매도·대차로 예측 가능")을 재려고 과거치는
 * backfill-kr-short-lending으로 채웠고, 이것은 그 뒤로 끊기지 않게 잇는 몫입니다.
 * 종목당 두 요청이라 몇 분 걸리므로 await 하지 않습니다.
 */
function startShortLending(config, minute) {
  const day = sessionDate("KR");

  if (shortLendingRunning || shortLendingDay === day || minute < shortLendingMinute) return;

  shortLendingDay = day;
  shortLendingRunning = true;

  (async () => {
    const symbols = await loadSessionSymbols(config, { market: "KR", sessionDate: day });

    if (symbols.length === 0) return;

    const to = day.replace(/-/g, "");
    const from = new Date(Date.parse(`${day}T00:00:00Z`) - 10 * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
    const token = await getAccessToken(config);
    const { failed, saved } = await collectShortLending(config, token, symbols, { from, to });

    console.log(`collector: short/lending ${symbols.length} symbols, ${saved} rows, ${failed} failed`);
  })()
    .catch((error) => {
      shortLendingDay = null;
      console.warn("collector: short/lending failed", error instanceof Error ? error.message : error);
    })
    .finally(() => {
      shortLendingRunning = false;
    });
}

// 15:50. 종가가 확정된 직후이고, 투자자별 매매동향(16:10)과 겹치지 않습니다.
const universeMinute = 15 * 60 + 50;
/*
 * 테마 사전을 장중에 다시 읽습니다.
 *
 * 라벨은 분봉을 저장할 때 그 표본에 **함께 찍힙니다**. 그래서 사전이 낡으면 그날
 * 하루치 표본 전부가 낡은 라벨을 달고, 보드는 그걸 되읽습니다 -- 나중에 사전을
 * 고쳐도 이미 저장된 표본은 바뀌지 않습니다.
 *
 * 서버 시작 때와 15:50 전 종목 훑기 때만 읽고 있었습니다. 08:00에 뜬 서버는 장이
 * 열리기 전 상태(어제 일봉)로 하루를 보냅니다. 2026-08-25에 아이티센글로벌과
 * 비트플래닛의 08:00~15:36 표본 350개가 전부 "SI(시스템통합)"를 달고 나온 것이
 * 그것입니다.
 *
 * 10분입니다. 사전 한 번이 전 종목 테마 편입과 그날 표본의 평균을 훑으므로 매 틱은
 * 비싸고, 테마가 10분 안에 뒤바뀌는 일은 드뭅니다.
 */
/*
 * 짝꿍 알림.
 *
 * 2분입니다. 이 매매는 1등주가 상한가에 잠기는 순간을 사는 것이라 10분은 늦고,
 * 매 틱은 짝꿍 질의를 분마다 도는 셈이라 비쌉니다. 새 짝이 없으면 아무것도 안
 * 보내므로 대부분의 호출은 질의 한 번으로 끝납니다.
 *
 * 정규장에만 돕니다. 애프터마켓은 상한가가 없어 조건 자체가 성립하지 않습니다.
 */
/*
 * 미국 개장 신호 알림.
 *
 * 조건이 정해지는 건 첫 5분봉이 닫히는 22:35(서머타임 밖에서는 23:35) 한 번뿐이라 자주 볼 이유가 없습니다.
 * 다만 프리마켓 상승 폭은 개장 직전까지 움직이므로 개장 전후 한 시간만 3분마다
 * 봅니다. 그 바깥에서는 조건이 바뀌지 않습니다.
 */
/*
 * 거래대금 주도주 알림.
 *
 * 09:20부터, 5분마다 확인하되 상위 3위 구성이 바뀔 때만 보냅니다. 주도주는 하루
 * 종일 서서히 바뀌므로 매번 보내면 수십 통이 되고, 한 번만 보내면 뒤늦게 올라온
 * 종목을 놓칩니다.
 */
const leaderAlertIntervalMs = 5 * 60_000;
let leaderAlertAt = 0;

function startLeaderAlert(config, minute) {
  if (!isRegularSession("KR") || Date.now() - leaderAlertAt < leaderAlertIntervalMs) return;

  leaderAlertAt = Date.now();

  notifyLeaders(config, { day: sessionDate("KR"), minute, url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: leader alert failed", error instanceof Error ? error.message : error));
}

const openSignalIntervalMs = 3 * 60_000;
let openSignalAt = 0;

function startOpenSignalAlert(config) {
  if (usMarketPhase() !== "regular" || Date.now() - openSignalAt < openSignalIntervalMs) return;

  openSignalAt = Date.now();

  notifyOpenSignals(config, { day: sessionDate("US"), url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: open signal alert failed", error instanceof Error ? error.message : error));
}

/*
 * 미국 장중 급등 알림.
 *
 * 개장 신호(3분)보다 느리게 돕니다. 이쪽은 시장 전체 스크리너 한 번이라
 * 감시 목록을 훑는 것보다 싸지만, 야후 무료 티어라 아껴 부르는 편이 낫습니다.
 * 급등은 몇 분 안에 끝나는 사건이 아니므로 5분이면 놓치지 않습니다.
 */
const usSurgeIntervalMs = 5 * 60_000;
let usSurgeAt = 0;

function startUsSurgeAlert(config) {
  if (usMarketPhase() !== "regular" || Date.now() - usSurgeAt < usSurgeIntervalMs) return;

  usSurgeAt = Date.now();

  notifyUsSurges(config, { day: sessionDate("US"), url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: us surge alert failed", error instanceof Error ? error.message : error));
}

/*
 * 미국 프리마켓 급등 알림(us-premarket-alert.mjs). 시장 전체 스캐너 한 번이라 싸고,
 * await 하지 않아 국내 분봉 창을 잡아먹지 않습니다. 프리마켓 구간에서만 보냅니다.
 */
const usPremarketIntervalMs = 5 * 60_000;
let usPremarketAt = 0;

function startUsPremarketAlert(config) {
  if (usMarketPhase() !== "pre" || Date.now() - usPremarketAt < usPremarketIntervalMs) return;

  usPremarketAt = Date.now();

  notifyUsPremarketSurges(config, { day: sessionDate("US"), url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: us premarket alert failed", error instanceof Error ? error.message : error));
}

/*
 * 재료 알림.
 *
 * 다른 알림들과 달리 시각을 가리지 않습니다 -- 재료는 하루 종일 나오고, 장중에
 * 나오면 그날, 마감 뒤에 나오면 애프터마켓이나 다음날 아침에 살 자리가 있습니다.
 * 어느 구간에서 잡혔는지는 provider가 kind에 남깁니다(장중은 아직 검증 전).
 *
 * 5분인 것은 뉴스 수집이 장중 10분·장 외 45분이고 공시가 5분마다 돌기 때문입니다 --
 * 더 자주 물어봐야 새로 들어온 것이 없습니다.
 */
function startMaterialAlert(config) {
  if (!materialAlertDue()) return;

  notifyNewMaterial(config, { url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: material alert failed", error instanceof Error ? error.message : error));
}

/*
 * 종가배팅 알림.
 *
 * 간격을 두지 않습니다 -- provider가 칸(15:10·15:15·15:20)마다 한 번만 보내도록 잠그고, 창이
 * 15:10~15:25로 좁아 틱마다 물어봐도 하루에 열다섯 번을 넘지 않습니다. 여기서
 * 간격을 또 두면 그 창을 통째로 건너뛸 수 있습니다.
 */
function startCloseBetAlert(config, minute) {
  notifyCloseBet(config, { minute, url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: close bet alert failed", error instanceof Error ? error.message : error));
}

/*
 * 상한가 알림.
 *
 * 정규장에만. 가격제한폭은 KRX에만 있고 NXT 프리·애프터마켓에는 걸리는 방식이
 * 달라 조건 자체가 성립하지 않습니다 -- 짝꿍이 같은 이유로 정규장에만 도는 것과
 * 같은 자리입니다.
 *
 * 간격은 provider가 봅니다(1분). 소형주는 24%에서 잠기기까지 중앙값 5분이라
 * 더 드물게 물으면 잠긴 뒤에 봅니다.
 */
function startLimitUpAlert(config) {
  if (!isRegularSession("KR")) return;

  notifyLimitUps(config, { url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: limit up alert failed", error instanceof Error ? error.message : error));
  // 상한가 직전(소형 24% / 중대형 27%, 잠기기 전 알림은 이것 하나)과 24% 위 호가 잔량 기록. 잠김 감시와 같은
  // 1분 간격 -- 소형은 24%에서 잠기기까지 중앙 3분입니다.
  notifySangttaWatch(config, { url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: sangtta watch failed", error instanceof Error ? error.message : error));
}

/*
 * 특징주 전달. 재료 알림처럼 시각을 가리지 않습니다 -- 장 밖에는 드물어 저절로
 * 조용합니다. 간격은 provider가 봅니다(5분).
 */
function startFeaturedAlert(config) {
  if (!featuredAlertDue()) return;

  notifyFeatured(config, { day: sessionDate("KR"), url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: featured alert failed", error instanceof Error ? error.message : error));
}

const pairAlertIntervalMs = 2 * 60_000;
let pairAlertAt = 0;

function startPairAlert(config, afterHours) {
  // 정규장에만. 상한가는 KRX에만 있고, 프리마켓·애프터마켓 NXT에는 가격제한폭이
  // 걸리는 방식이 달라 조건 자체가 성립하지 않습니다. 08:00에 어제 짝이 나간 것도
  // 이 시각에 알림이 돌았기 때문입니다.
  if (!isRegularSession("KR") || afterHours || Date.now() - pairAlertAt < pairAlertIntervalMs) return;

  pairAlertAt = Date.now();

  // 던지지 않게 만들어 뒀지만, 여기서도 한 번 더 막습니다 -- 이 틱이 죽으면
  // 그 분의 분봉이 사라집니다.
  notifyNewPairs(config, { day: sessionDate("KR"), url: config.publicSiteUrl })
    .catch((error) => console.warn("collector: pair alert failed", error instanceof Error ? error.message : error));
}

/*
 * 사전의 원본을 되받아옵니다.
 *
 * 아래 startThemeRefresh는 kr_theme_members를 **읽기만** 합니다. 표를 채우는 것은
 * refreshThemes이고, 그것을 부르는 곳은 `npm run kr:themes` 수동 실행뿐이었습니다.
 * 그래서 표는 2026-08-18에 한 번 쓰이고 26일 동안 그대로였고, 그 사이 네이버가
 * 사이트를 갈아엎어 읽는 쪽까지 죽었는데도 아무 일도 일어나지 않았습니다
 * (naver-themes.mjs 머리말). **아무도 돌리지 않는 참조 데이터는 낡았다고 말하지
 * 않습니다 -- 그냥 옛 시장을 조용히 설명합니다.** us-reference가 같은 이유로
 * scheduler.mjs에 들어갔고, 국내 테마만 빠져 있었습니다.
 *
 * 일주일에 한 번이면 충분합니다. 회원은 편집자가 고칠 때만 바뀝니다.
 */
const themePullIntervalMs = 7 * 24 * 60 * 60_000;
// 나이는 한 시간에 한 번만 물어봅니다. 틱마다 묻는다고 더 빨리 낡지 않습니다.
const themePullCheckIntervalMs = 60 * 60_000;
let themePullCheckedAt = 0;
let themePullRunning = false;

function startThemeDictionaryPull(config) {
  if (themePullRunning || Date.now() - themePullCheckedAt < themePullCheckIntervalMs) return;

  themePullCheckedAt = Date.now();
  themePullRunning = true;

  themeDictionaryAgeMs(config)
    .then(async (age) => {
      // null은 표가 빈 것입니다. 기다릴 이유가 없습니다.
      if (age !== null && age < themePullIntervalMs) return;

      const result = await refreshThemes(config);

      console.log(`collector: theme dictionary pulled · ${result.themes} themes · ${result.saved} rows`);
    })
    // 실패하면 직전 사전이 그대로 남습니다. 빈 사전으로 갈아치우지 않으려고
    // refreshThemes가 빈 목록에 던집니다.
    .catch((error) => console.warn("collector: theme pull failed", error instanceof Error ? error.message : error))
    .finally(() => {
      themePullRunning = false;
    });
}

const themeRefreshIntervalMs = 10 * 60_000;
let themesRefreshedAt = 0;
let themeRefreshRunning = false;

function startThemeRefresh(config) {
  if (themeRefreshRunning || Date.now() - themesRefreshedAt < themeRefreshIntervalMs) return;

  themeRefreshRunning = true;
  themesRefreshedAt = Date.now();

  // 지금 달려 있는 사전을 같이 넘깁니다 -- 관성 판정이 그것을 봅니다. 넘기지 않으면
  // 매번 처음부터 고르고, 0.02%p 차이로 라벨이 뒤집힙니다.
  loadSymbolThemes(config, { previous: naverThemeMap() })
    // 몇 종목이 라벨을 갈아탔는지 같이 적습니다. 갱신이 도는지 로그만 보고는 알 수
    // 없었고, 2026-08-26 아침에 그것을 확인하느라 표본을 뒤져야 했습니다.
    .then((themes) => {
      let moved = 0;

      for (const [symbol, theme] of themes) if (naverThemeOf(symbol) !== theme) moved += 1;

      setNaverThemes(themes);
      console.log(`collector: theme dictionary refreshed · ${themes.size} symbols · ${moved} relabelled`);
    })
    // 실패하면 직전 사전이 그대로 남습니다. 라벨이 조금 낡는 것이 라벨이 사라지는
    // 것보다 낫습니다.
    .catch((error) => console.warn("collector: theme refresh failed", error instanceof Error ? error.message : error))
    .finally(() => {
      themeRefreshRunning = false;
    });
}

let universeDay = null;
let universeRunning = false;

/**
 * 전 종목 하루치 — 순위 밖에서 무슨 일이 있었는지.
 *
 * 1분 표본은 랭킹 상위 30개와 짝꿍 후보만 봅니다. 2026-08-21에 오가닉티코스메틱이
 * +29.90%로 마감했는데 거래대금이 6억이라 어느 랭킹에도 못 들어왔고, 우리 기록에는
 * 그 종목이 존재하지 않았습니다. 하루 한 번 4,300종목을 통째로 받아 두면 적어도
 * 사후 복원은 됩니다.
 *
 * 100종목씩 44요청, 약 11초. 저녁 틱을 붙잡지 않도록 await 하지 않습니다.
 */
function startUniverseSample(config, minute) {
  const day = sessionDate("KR");

  if (universeRunning || universeDay === day || minute < universeMinute) return;

  /*
   * 16:00 전에만 뜹니다.
   *
   * 2026-09-14부터 KRX 애프터마켓이 16:00에 열리고, 그 뒤 네이버 목록의 closePrice와
   * 등락률은 **애프터마켓 가격**입니다. 이 스냅샷이 그날 "종가"의 원본이라, 저녁에 뜨면
   * 종가배팅·짝꿍 채점과 등급 보정표가 전부 애프터 가격으로 잽니다. 9/14 19:54와 9/15
   * 19:05에 재기동 뒤 다시 떠서 그렇게 됐고, 정규장 종가와 다른 종목이 303개·186개였습니다.
   * 삼현 짝꿍 카드에 +33.08%가 찍힌 게 그 흔적입니다(9/14 종가 40,600이 39,600으로).
   *
   * 놓친 날은 morning-catch-up이 다음 날 아침 KIS 공식 일봉으로 채웁니다.
   */
  if (minute >= krxAfterMarketOpenMinute) {
    if (universeDay !== `${day}:skipped`) {
      universeDay = `${day}:skipped`;
      // A restart after 16:00 lands here even when the earlier process already took
      // the snapshot (11/10: 4,323 rows at 15:5x, Docker died 18:27, this warned at
      // 18:32). Ask the table before calling the day missed.
      query(config, "SELECT count(*)::int AS n FROM kr_daily_universe WHERE session_date = $1::date", [day])
        .then(({ rows }) => {
          const stored = rows[0]?.n ?? 0;

          if (stored > 1000) console.log(`collector: universe for ${day} already stored (${stored} rows) before this restart`);
          else console.warn(`collector: universe window missed for ${day} - after 16:00 the list carries after-market prices, leaving it to the morning catch-up`);
        })
        .catch((error) => console.warn("collector: universe check failed", error instanceof Error ? error.message : error));
    }

    return;
  }

  universeDay = day;
  universeRunning = true;

  (async () => {
    /*
     * 재기동 뒤라도 오늘 것이 이미 있으면 다시 쓰지 않습니다. 15:52에 맞게 찍힌 표를
     * 15:58에 다시 찍는 건 무해하지만, 이 함수가 실패로 universeDay를 되돌린 뒤 다음
     * 틱이 16:00을 넘겼을 때 위 창이 막아 줍니다 -- 두 겹입니다.
     */
    const existing = await query(config, "SELECT count(*)::int AS n FROM kr_daily_universe WHERE session_date = $1::date", [day]);

    if ((existing.rows[0]?.n ?? 0) > 1000) {
      console.log(`collector: universe for ${day} already stored (${existing.rows[0].n} rows) - not rewriting`);

      return;
    }

    const rows = await loadKrUniverse();
    const saved = await saveKrUniverse(config, { rows, sessionDate: day });

    console.log(`collector: ${saved} universe rows · ${rows.filter((row) => row.tradeHalted).length} halted · ${day}`);

    if (saved === 0) console.warn(`collector: universe stored nothing for ${day}`);

    /*
     * 오늘 처음 보인 종목을 상장으로 기록합니다.
     *
     * 우주 스냅샷 **직후**여야 합니다 -- 상장 당일에 그 표로 들어오고, 그걸 읽어야
     * 첫 등장일이 상장일이 됩니다. 신규 상장주는 일봉이 없어 다른 어떤 조건도
     * 걸리지 않으므로, 이 기록이 그 종목에 대해 우리가 가진 유일한 사실입니다.
     */
    await recordKrListings(config, { log: (message) => console.log(`collector: ${message}`) })
      .catch((error) => console.warn("collector: listings failed", error instanceof Error ? error.message : error));

    // 종가배팅 후보는 일봉에서 나오므로 오늘 봉이 들어온 뒤에 다시 재야 합니다.
    // 등급별 성적표까지 같이 갱신되어, 표본이 하루치씩 늘어납니다.
    await collectKrDailyBars(config, rows.map((row) => row.symbol), {
      from: day,
      log: (message) => console.log(`collector: ${message}`),
      to: day
    }).then(({ saved }) => console.log(`collector: ${saved} daily bars · ${day}`))
      .catch((error) => console.warn("collector: daily bars failed", error instanceof Error ? error.message : error));

    // 성적표는 오늘 봉이 들어온 뒤에 다시 계산합니다. 손으로 돌리지 않으면 표본이
    // 만들어진 날에 멈추고, 화면은 몇 달 전 숫자를 오늘의 근거인 것처럼 답하게
    // 됩니다. 후보 조건이 바뀌어도 여기서 따라옵니다.
    await calibrateCloseBet(config, { log: (message) => console.log(`collector: ${message}`) })
      .catch((error) => console.warn("collector: close bet calibration failed", error instanceof Error ? error.message : error));
    await calibrateLimitPair(config, { log: (message) => console.log(`collector: ${message}`) })
      .catch((error) => console.warn("collector: limit pair calibration failed", error instanceof Error ? error.message : error));

    // 테마 라벨은 "오늘 오른 테마 중 가장 오래된 것"이라 오늘의 등락률이 필요합니다.
    // 그 등락률이 방금 저장된 이 표에서 오므로, 여기가 다시 읽을 자리입니다.
    // 시작할 때 한 번만 읽으면 장이 열리기 전 상태로 하루를 보냅니다.
    const themes = setNaverThemes(await loadSymbolThemes(config));

    console.log(`collector: theme dictionary refreshed · ${themes} symbols`);

    // 테마 사전을 방금 다시 읽었고 오늘 등락률도 저장됐으니, 사례집의 두 재료가 다 있습니다.
    await writeDownDayCatalog(day);
  })()
    .catch((error) => {
      // Let tomorrow try again rather than losing the day to one bad evening.
      universeDay = null;
      console.warn("collector: universe sample failed", error instanceof Error ? error.message : error);
    })
    .finally(() => {
      universeRunning = false;
    });
}

/*
 * 아침 되받기 -- 어제 일봉을 KIS 공식 값으로.
 *
 * 15:50 창을 놓친 날(재기동·꺼짐)과, 네이버가 애프터마켓 가격을 종가로 준 날을 고칩니다.
 * 06:20~07:00 사이 하루 한 번, 직전 거래일 일봉을 유니버스 종목 전체에 대해 KIS로 다시
 * 받아 덮어씁니다(4,300요청 · 약 9분). 유니버스 표의 종가·등락률도 그 값으로 맞춥니다.
 * 이미 맞는 날은 값이 같아 덮어써도 바뀌는 게 없습니다 -- 확인 비용이 고치는 비용과
 * 같아 그냥 고칩니다.
 */
let catchUpDay = null;
let catchUpRunning = false;

function startMorningCatchUp(config, minute) {
  const day = sessionDate("KR");

  // 06:20~07:00. 07:00 채점이 이 종가를 쓰므로 그 전에 끝나야 합니다(4,300요청 · 약 9분).
  if (catchUpRunning || catchUpDay === day || minute < 6 * 60 + 20 || minute >= 7 * 60) return;

  catchUpDay = day;
  catchUpRunning = true;

  (async () => {
    const previous = await query(config,
      "SELECT max(session_date)::text AS d FROM kr_daily_universe WHERE session_date < $1::date", [day]);
    const target = previous.rows[0]?.d;

    if (!target) return;

    const symbols = (await query(config,
      "SELECT symbol FROM kr_daily_universe WHERE session_date = $1::date", [target])).rows.map((row) => row.symbol);
    const { saved, failed } = await collectKrDailyBarsFromKis(config, symbols, {
      from: target, log: (message) => console.log(`collector: catch-up ${message}`), to: target
    });

    console.log(`collector: catch-up · ${target} · ${saved} bars from KIS · ${failed} failed`);

    const fixed = await query(config, `
      UPDATE kr_daily_universe u
         SET close_price = b.close,
             change_rate = round(((b.close / nullif(p.close, 0) - 1) * 100)::numeric, 2)
        FROM kr_daily_bars b
        JOIN LATERAL (SELECT close FROM kr_daily_bars q WHERE q.symbol = b.symbol AND q.session_date < b.session_date ORDER BY q.session_date DESC LIMIT 1) p ON true
       WHERE u.symbol = b.symbol AND u.session_date = b.session_date AND b.session_date = $1::date
         AND p.close > 0
         AND (abs(u.close_price - b.close) > 0 OR abs(u.change_rate - ((b.close / p.close - 1) * 100)) > 0.05)`, [target]);

    console.log(`collector: catch-up · ${target} · universe close/change fixed for ${fixed.rowCount} symbols`);

    // 같은 날의 1분 봉(2026-12-04). 표본이 빈 시간(꺼짐·KIS 장애)을 KIS 분봉으로
    // 메웁니다. 07:00 채점은 이 표를 안 쓰므로 창을 넘겨도 됩니다(600종목 · 약 15분).
    const minuteTargets = await loadMinuteBarTargets(config, target);
    // 주말·휴장 다음 아침엔 같은 날을 또 받습니다 -- 12/04분 28만 봉을 토·일·월 세 번 받았습니다
    // (각 약 15분, KIS 600요청). 이미 대상의 90% 넘게 차 있으면 건너뜁니다.
    const { rows: [have] } = await query(config,
      "SELECT count(DISTINCT symbol)::int AS n FROM kr_minute_bars WHERE session_date = $1::date AND symbol = ANY($2)",
      [target, minuteTargets]);

    if (minuteTargets.length && have.n >= minuteTargets.length * 0.9) {
      console.log(`collector: catch-up · ${target} · minute bars already there for ${have.n}/${minuteTargets.length} symbols - skipped`);

      return;
    }

    const minuteBars = await collectKrMinuteBars(config, minuteTargets, {
      day: target, log: (message) => console.log(`collector: catch-up ${message}`)
    });

    console.log(`collector: catch-up · ${target} · ${minuteBars.saved} minute bars for ${minuteTargets.length} symbols · ${minuteBars.failed} failed`);
  })()
    .catch((error) => console.warn("collector: morning catch-up failed", error instanceof Error ? error.message : error))
    .finally(() => {
      catchUpRunning = false;
    });
}

const programIntervalMs = 5 * 60_000;
// Program flow is only worth asking about where money is concentrated, and one
// request per symbol means the whole watchlist is out of reach. Forty is about
// eight seconds of calls, comfortably inside a five minute tick.
const programSymbolLimit = 40;
// Two passes that bring back nothing newer than the last. One could be a slow
// print; two means KRX has stopped publishing for the day.
const programStaleLimit = 2;
let programRunning = false;
let programDay = null;
let programLatest = "";
let programStale = 0;

/**
 * 프로그램매매 — 그날의 주도주만.
 *
 * 장중에 읽을 수 있는 수급은 이것뿐입니다. 개인·외국인·기관은 장이 끝나고 정산된
 * 뒤에야 나오므로, "지금 누가 들어오고 있나"에 답하는 유일한 계열입니다.
 *
 * KRX는 정규장 마감보다 먼저 발표를 멈춥니다. 2026-08-21에는 15:18:05가 마지막
 * 시각이었는데, 그 뒤로도 응답은 계속 오고 내용만 그대로였습니다 — 빈 응답이
 * 아니라 **같은 시계열의 재전송**이라, 마감까지 40종목을 네 번 더 물어보며
 * 160번의 요청을 같은 데이터에 쓰고 있었습니다.
 *
 * 그래서 시각이 더 나아가지 않으면 그날은 접습니다. 15:18을 상수로 박지 않는 것은
 * 그것이 하루치 관측이고, 임시 휴장이나 조기 마감처럼 날마다 달라질 수 있기
 * 때문입니다.
 *
 * 훑기 패스와 같은 이유로 await 하지 않습니다: 마흔 번의 요청이 5분 틱을 붙잡고
 * 있으면 그동안 가격 표본이 빕니다.
 */
// 5분이면 충분합니다. 저장되는 시각은 DART가 찍은 접수 시각이라 폴링 간격과 무관하고,
// 이 간격이 정하는 것은 보드에 얼마나 빨리 뜨느냐뿐입니다.
const disclosureIntervalMs = 5 * 60_000;
// DART가 조용한 시간대에는 묻지 않습니다. 2026-08-21 실측 접수 시각이 07:30~18:42라
// 앞뒤로 여유를 둔 창입니다.
const disclosureCloseMinute = 20 * 60;
const disclosureOpenMinute = 7 * 60;
// 하루가 끝나면 전체를 한 번 더 훑습니다. 상시 수집은 첫 장만 보므로 접수가 몰린
// 구간에서 놓친 것이 있을 수 있고, 당일공시 화면에 늦게 붙는 시각도 이때 채워집니다.
const disclosureSweepMinute = 20 * 60 + 10;

let disclosureRunning = false;
let disclosureSweepDay = null;

// 20:15 -- NXT 애프터(~20:00)가 끝나고 공시 전체 훑기(20:10) 뒤. 거래소별 투자자 순매수를
// 키움에서 받습니다(providers/kiwoom-investor-flow.mjs). 장 시간 틱이 20시에 멈추므로 공시와
// 같은 상시 타이머에 둡니다. 휴장일엔 그날 표본이 없어 묻는 종목이 0입니다.
const venueFlowMinute = 20 * 60 + 15;
let venueFlowDay = null;
let venueFlowRunning = false;

// 하이퍼리퀴드 주식 토큰·코인 -- 15분마다, 주말·밤 포함(providers/hyperliquid.mjs). 실물 장이 닫힌 동안의
// 유일한 값이라 장 시간과 무관하게 돌립니다. 15분 경계에 맞춰 찍어 시각끼리 비교하기 쉽게 합니다.
const hyperliquidIntervalMs = 15 * 60_000;
let hyperliquidSlot = null;
let hyperliquidRunning = false;

// 코스피200 야간선물(KRX 야간 18:00~익일 06:00)도 같은 칸에 찍습니다. 월~금 저녁에 열리고 화~토 새벽에 닫힙니다.
function nightFutureOpen(minute, weekday) {
  const evening = minute >= 18 * 60 && ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekday);
  const dawn = minute < 6 * 60 + 10 && ["Tue", "Wed", "Thu", "Fri", "Sat"].includes(weekday);

  return evening || dawn;
}

function startHyperliquid(config, minute, weekday) {
  const slot = Math.floor(Date.now() / hyperliquidIntervalMs);

  if (hyperliquidRunning || hyperliquidSlot === slot) return;

  hyperliquidSlot = slot;
  hyperliquidRunning = true;

  const at = new Date(slot * hyperliquidIntervalMs);

  Promise.allSettled([
    sampleHyperliquid(config, { at })
      .catch((error) => console.warn("collector: hyperliquid sample failed", error instanceof Error ? error.message : error)),
    nightFutureOpen(minute, weekday)
      ? sampleKospiNightFuture(config, { at })
        .catch((error) => console.warn("collector: night future sample failed", error instanceof Error ? error.message : error))
      : null
  ]).finally(() => {
    hyperliquidRunning = false;
  });
}

// 07:35 -- NXT 프리(08:00) 전에 그날 NXT 거래 가능 종목을 받아 둡니다(providers/kiwoom-nxt-list.mjs).
const nxtListMinute = 7 * 60 + 35;
let nxtListDay = null;

function startNxtList(config, minute, weekend) {
  const day = sessionDate("KR");

  if (weekend || nxtListDay === day || minute < nxtListMinute || minute >= 20 * 60) return;

  nxtListDay = day;

  collectNxtEligibility(config, day, { log: (message) => console.log(`collector: ${message}`) })
    .catch((error) => {
      nxtListDay = null;
      console.warn("collector: nxt list failed", error instanceof Error ? error.message : error);
    });
}

function startVenueInvestorFlow(config, minute, weekend) {
  const day = sessionDate("KR");

  if (weekend || venueFlowRunning || venueFlowDay === day || minute < venueFlowMinute) return;

  venueFlowDay = day;
  venueFlowRunning = true;

  collectVenueInvestorFlow(config, day, { log: (message) => console.log(`collector: ${message}`) })
    .catch((error) => {
      venueFlowDay = null;
      console.warn("collector: venue investor flow failed", error instanceof Error ? error.message : error);
    })
    .finally(() => {
      venueFlowRunning = false;
    });
}

/**
 * 국내 공시. 장중 사건이 몇 시에 벌어졌는지를 남기는 유일한 기록입니다.
 *
 * 뉴스 옆에 두는 이유도 같습니다 — 장이 닫힌 뒤에도 접수가 계속됩니다. 2026-08-21
 * 삼성전자 주주환원 공시 세 건이 전부 15:30 이후였고, 그중 17:09짜리가 그날 주가를
 * 설명하는 것이었습니다. 정규장만 보고 있었으면 셋 다 놓쳤습니다.
 *
 * 훑기 패스와 같은 이유로 await 하지 않습니다.
 */
function startDisclosureSample(config, { full = false } = {}) {
  if (disclosureRunning) return;

  disclosureRunning = true;

  collectKrDisclosures(config, {
    log: (message) => console.log("collector: " + message),
    sessionDate: sessionDate("KR"),
    stopWhenKnown: !full,
    timePages: full ? 8 : 1
  })
    .then((result) => {
      // 공급계약은 새로 들어온 것이 없어도 매번 봅니다. 지난 틱에 발송이 실패한 건을
      // 다음 틱이 다시 집습니다(보낸 것만 alert_sent에 적힘).
      notifyContracts(config)
        .catch((error) => console.warn("collector: contract alert failed", error instanceof Error ? error.message : error));

      // 새 공시가 들어온 자리에서 재료 알림을 봅니다. 뉴스 쪽과 같은 이유입니다 --
      // 5분 타이머를 기다리면 공시와 알림 사이가 벌어지고, 공시는 그 자체가 재료라
      // 기사보다 빨리 움직입니다. running 플래그가 있어 타이머 실행과 겹쳐도 한 번만 갑니다.
      if ((result?.saved ?? 0) > 0) {
        notifyNewMaterial(config, { url: config.publicSiteUrl })
          .catch((error) => console.warn("collector: material alert failed", error instanceof Error ? error.message : error));
      }
    })
    .catch((error) => {
      // 공시는 지나가면 사라지는 것이 아니라 DART에 남아 있으므로, 한 번 실패는 다음
      // 폴링이나 저녁 전체 훑기가 메웁니다.
      console.warn("collector: disclosure sample failed", error instanceof Error ? error.message : error);
    })
    .finally(() => { disclosureRunning = false; });
}

function startProgramSample(config) {
  if (programRunning) return;

  const day = sessionDate("KR");

  if (day !== programDay) {
    programDay = day;
    programLatest = "";
    programStale = 0;
  }

  if (programStale >= programStaleLimit) return;

  programRunning = true;

  (async () => {
    const payload = await loadKisMarketBoard(config);
    const symbols = (payload?.krLeadingStocks ?? [])
      .filter((stock) => stock.venue !== "NXT")
      .sort((left, right) => Number(right.turnoverValue ?? 0) - Number(left.turnoverValue ?? 0))
      .slice(0, programSymbolLimit)
      .map((stock) => stock.symbol);
    // 한 종목이 리더보드에 두 줄로 오를 수 있습니다. 그대로 두면 같은 종목을 두 번
    // 조회하고, 그 행들이 한 배치에 나란히 들어가 적재가 통째로 실패합니다.
    const unique = [...new Set(symbols)];

    if (symbols.length === 0) return;

    const { answered, rows } = await collectProgramTrade(config, unique);

    if (rows.length === 0) return;

    const latest = rows.reduce((newest, row) => (row.observedTime > newest ? row.observedTime : newest), "");

    if (latest <= programLatest) {
      programStale += 1;

      if (programStale >= programStaleLimit) {
        console.log(`collector: program trade closed for ${day} at ${programLatest}`);
      }

      return;
    }

    programLatest = latest;
    programStale = 0;

    const saved = await saveProgramTrade(config, { rows, sessionDate: day });

    if (saved > 0) console.log(`collector: program trade ${answered}/${unique.length} symbols · ${saved} rows · ${latest}`);
  })()
    .catch((error) => console.warn("collector: program trade failed", error instanceof Error ? error.message : error))
    .finally(() => {
      programRunning = false;
    });
}

// 하루에 다섯 구간뿐이라 5분마다 물을 이유가 없습니다. 10분이면 구간이 바뀌는 시점을
// 놓치지 않으면서 요청은 절반입니다. 발표 시각표를 알아내면 그 시각에만 걸 수 있는데,
// 그러려면 first_seen_at이 며칠 쌓여야 합니다.
const foreignEstimateIntervalMs = 10 * 60_000;
// 신규상장 거래원. 공모 물량은 개장 뒤 한 시간 안에 대부분 나오므로(11/03 래블업)
// 10분이면 그 흐름이 여섯 점은 남습니다.
const listingBrokersIntervalMs = 10 * 60_000;

let foreignEstimateRunning = false;

/*
 * 오늘 +10% 넘게 오른 종목도 외국인 추정에 더합니다(2026-11-12 사용자 요청).
 * 거래대금 상위 40종목만 보던 탓에 테마 소형·중형주가 통째로 빠졌습니다. 사용자가 본
 * 패턴 -- "단타 외인이 초반에 사서 끌어올리고, 다 팔고 나간 뒤 다시 반등한다" -- 을
 * 재려면 그 종목들의 구간별 외국인 흐름이 있어야 합니다. 상한가만이 아니라 반등 전체가
 * 대상이라 문턱을 +10%로 둡니다. 한 번 +10%를 넘은 종목은 그날 끝까지 계속 묻습니다 --
 * 외인이 판 뒤 가격이 내려가도 그 뒤 구간이 측정의 핵심입니다.
 */
const foreignMoverLimit = 60;
const foreignMoverMinRate = 10;

async function loadForeignMoverSymbols(config, day) {
  const { rows } = await query(config, `
    SELECT symbol, max(turnover) AS t FROM market_price_samples
     WHERE market = 'KR' AND session_date = $1::date AND change_rate >= $2
       AND (source LIKE 'kis:krx%' OR source LIKE 'kis-pref:krx%')
       AND name !~ '(ETF|ETN|KODEX|TIGER|KBSTAR|HANARO|RISE |ACE |SOL |PLUS |스팩|레버리지|인버스)'
     GROUP BY symbol ORDER BY t DESC NULLS LAST LIMIT $3`, [day, foreignMoverMinRate, foreignMoverLimit]);

  return rows.map((row) => row.symbol);
}

/**
 * 장중 외국인 추정. 프로그램매매와 같은 상위 40종목에, 오늘 +10% 넘게 오른 종목을
 * 최대 60개 더합니다.
 *
 * 정규장에만 겁니다. 다섯 구간이 정규장 안에서 발표되고, 시간외는 NXT라 애초에 이
 * 집계에 들어가지 않습니다.
 */
function startForeignEstimateSample(config) {
  if (foreignEstimateRunning) return;

  foreignEstimateRunning = true;

  (async () => {
    const day = sessionDate("KR");
    const payload = await loadKisMarketBoard(config);
    const leaders = (payload?.krLeadingStocks ?? [])
      .filter((stock) => stock.venue !== "NXT")
      .sort((left, right) => Number(right.turnoverValue ?? 0) - Number(left.turnoverValue ?? 0))
      .slice(0, programSymbolLimit)
      .map((stock) => stock.symbol);
    const movers = await loadForeignMoverSymbols(config, day).catch((error) => {
      console.warn("collector: foreign estimate movers failed", error instanceof Error ? error.message : error);

      return [];
    });
    const symbols = [...new Set([...leaders, ...movers])];

    if (symbols.length === 0) return;

    const { answered, rows } = await collectForeignEstimate(config, symbols);

    if (rows.length === 0) return;

    const saved = await saveForeignEstimate(config, { rows, sessionDate: day });

    if (saved > 0) console.log(`collector: foreign estimate ${answered}/${symbols.length} symbols · ${saved} rows`);
  })()
    .catch((error) => console.warn("collector: foreign estimate failed", error instanceof Error ? error.message : error))
    .finally(() => {
      foreignEstimateRunning = false;
    });
}


const snapshotIntervalMs = 10 * 60_000;
// A board this young is worth republishing as it is. Wider than that and the
// prices in it are older than the ten minutes the snapshot promises.
const boardReuseMs = 3 * 60_000;
let lastSnapshotAt = 0;
// 뉴스 표집이 분리 실행이라 겹칠 수 있습니다. 시간 잠금만으로는 못 막습니다.
let newsRunning = false;
let lastBoard = null;
let lastBoardAt = 0;
let snapshotRunning = false;

/** Keeps the news sample's board so the publisher can reuse it. */
function rememberBoard(board) {
  lastBoard = board;
  lastBoardAt = Date.now();
}

/**
 * Every ten minutes, whatever else the collector is doing.
 *
 * It used to publish from inside the news sample, which meant it inherited the
 * news cadence — ten minutes in session but forty-five outside it, so the
 * deployed site went three quarters of an hour between updates while the US
 * market was open.
 *
 * The news board is reused when it is fresh, because a second build would ask
 * every provider again for the same minute. Outside the session there is no
 * fresh one, so this builds its own. Guarded and never awaited: a build plus a
 * git push over a home connection is not something a sampling loop should wait
 * on, and two overlapping pushes would fight over the same branch.
 */
function startSnapshotPublish(config) {
  if (snapshotRunning || Date.now() - lastSnapshotAt < snapshotIntervalMs) return;

  snapshotRunning = true;
  lastSnapshotAt = Date.now();

  (async () => {
    // Drawn into the snapshot repo before the board is built, so the push below
    // carries the image and the board can point at it. Once per US session.
    const map = await refreshUsSectorMap(config)
      .catch((error) => ({ error: error instanceof Error ? error.message : error }));

    if (map.rendered) console.log(`collector: US sector map drawn · ${map.sessionDate} · ${map.stocks} stocks`);
    else if (map.error) console.warn("collector: US sector map failed", map.error);

    const board = Date.now() - lastBoardAt < boardReuseMs && lastBoard
      ? lastBoard
      : await getMarketBoard(config);
    const result = await publishBoardSnapshot(board, { config });

    if (result.published) console.log(`collector: board snapshot published · ${seoulStamp(result.generatedAt)}`);
    else if (result.reason !== "변경 없음") console.warn(`collector: snapshot held · ${result.reason}`);
  })()
    .catch((error) => console.warn("collector: snapshot publish failed", error instanceof Error ? error.message : error))
    .finally(() => {
      snapshotRunning = false;
    });
}

/*
 * 보드 빌드를 기다리는 한도.
 *
 * 평소 빌드는 수십 초 안에 끝납니다. 2026-12-04 KIS가 응답하지 않던 밤에는 끝나지
 * 않았고, 그동안 뉴스가 0건이었습니다. 한도를 넘기면 뉴스만 따로 저장하고, 빌드는
 * 뒤에서 마저 돌게 둡니다 -- 끝나면 스냅샷은 그때 나갑니다.
 */
const boardBuildDeadlineMs = 90_000;
let boardBuild = null;

function buildBoardForNews(config) {
  // 앞의 빌드가 아직 매달려 있으면 새로 쌓지 않습니다. KIS가 죽은 밤에 10분마다
  // 빌드가 하나씩 더 붙으면 같은 시세를 여러 겹으로 묻게 됩니다.
  if (boardBuild) return { fresh: false, promise: boardBuild };

  // The only reader that wants the providers' original objects. Normalization
  // keeps what the board draws and drops the rest, and the rest is what a
  // classifier trained on these headlines would have to read.
  boardBuild = getMarketBoard(config, { includeRawPayloads: true })
    .then((board) => {
      startSnapshotPublish(config, board);

      return board;
    })
    .finally(() => { boardBuild = null; });

  return { fresh: true, promise: boardBuild };
}

async function sampleNewsWithoutBoard(config, reason) {
  console.warn(`collector: news saved without the board (${reason})`);

  return saveMarketNewsItems(config, await loadNewsCorpusOnly(config));
}

async function sampleNews(config) {
  const { fresh, promise } = buildBoardForNews(config);

  if (!fresh) return sampleNewsWithoutBoard(config, "previous board build still running");

  let timeoutId;
  const deadline = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve(null), boardBuildDeadlineMs);
  });
  let board;

  try {
    board = await Promise.race([promise, deadline]);
  } catch (error) {
    return sampleNewsWithoutBoard(config, `board build failed: ${error instanceof Error ? error.message : error}`);
  } finally {
    clearTimeout(timeoutId);
  }

  if (!board) {
    // 뒤에서 마저 도는 빌드가 실패해도 처리되지 않은 거부로 남지 않게.
    promise.catch((error) => console.warn("collector: late board build failed", error instanceof Error ? error.message : error));

    return sampleNewsWithoutBoard(config, `board build over ${boardBuildDeadlineMs / 1000}s`);
  }

  // The same build already holds the indices, BTC, gold, WTI, the won and the
  // 10-year. They were drawn and thrown away on every tick since the board
  // existed, so a stock's half-million samples had no background to be read
  // against - and "why did bitcoin rise" had to be asked of CoinGecko again.
  const macro = board.macroSnapshot ?? [];

  if (macro.length > 0) {
    await saveMacroSamples(config, { observedAt: new Date().toISOString(), snapshot: macro })
      .then((saved) => { if (saved > 0) console.log(`collector: ${saved} macro samples`); })
      .catch((error) => console.warn("collector: macro sample failed", error instanceof Error ? error.message : error));
  }

  // headlineFlow가 아니라 newsCorpus입니다. 앞의 것은 화면용으로 국내 45건에서
  // 잘려 있고, 뒤의 것은 안 잘린 전량입니다. 소스를 늘린 만큼이 실제로 저장되게
  // 하려면 여기가 corpus를 봐야 합니다. 예전 응답에는 없는 필드라 없으면 예전
  // 동작으로 돌아갑니다.
  return saveMarketNewsItems(config, board.newsCorpus ?? board.headlineFlow ?? []);
}

export function startMarketCollector(config) {
  if (!config.databaseUrl) {
    console.warn("market collector disabled: DATABASE_URL is not set, so samples would have nowhere to go");

    return () => {};
  }

  /*
   * 뉴스 소스가 살아 있는지 시작할 때 한 번 말합니다.
   *
   * 없는 키는 loader가 빈 배열을 돌려주고 끝입니다 -- 조용해서 좋은 설계인데,
   * 조용해서 나쁜 결과가 나왔습니다. 2026-08-28 확인해 보니 네이버 두 경로가
   * 모두 죽어 있었고(개발자센터 키 없음, API Hub 키 401) 국내 기사가 전부 구글
   * 뉴스에서만 오고 있었습니다. 언제부터인지 알 수 없습니다 -- 기사는 계속
   * 들어오니 화면으로는 티가 나지 않았기 때문입니다.
   *
   * 붙었는지 안 붙었는지는 여기 한 줄이면 보입니다.
   */
  const naverDevelopers = Boolean(config.news.naverSearchClientId && config.news.naverSearchClientSecret);
  const naverApiHub = Boolean(config.news.naverApiHubKeyId && config.news.naverApiHubKey);
  const newsSources = [
    ["구글 뉴스 RSS", true],
    ["네이버 개발자센터", naverDevelopers],
    ["네이버 API Hub", naverApiHub],
    ["NewsAPI", Boolean(config.news.newsApiKey)],
    ["Finnhub", Boolean(config.news.finnhubApiKey)]
  ];

  console.log(`collector: news sources — ${newsSources.map(([name, on]) => `${name} ${on ? "on" : "OFF"}`).join(" · ")}`);

  if (!naverDevelopers && !naverApiHub) {
    console.warn("collector: 네이버 뉴스가 두 경로 다 꺼져 있습니다 - 국내 기사는 구글 뉴스만 들어옵니다");
  }
  let stopped = false;
  let timeoutId;
  let lastDisclosureAt = 0;
  let lastForeignEstimateAt = 0;
  let lastListingBrokersAt = 0;
  let lastNewsAt = 0;
  let lastSeenAt = 0;
  let lastProgramAt = 0;
  let lastUsAt = 0;
  let lastUsExtendedAt = 0;
  let lastUsSeenAt = 0;
  let reportedDay = null;

  /*
   * 뉴스는 tick과 따로 돕니다(2026-12-04).
   *
   * tick 안에 있을 때는 장 시간 블록의 시세 표본(KIS)이 끝나야 차례가 왔습니다.
   * 그날 저녁 KIS가 응답하지 않자 tick이 시세 단계에 묶였고, RSS는 멀쩡한데 뉴스가
   * 0건이었습니다. 1분마다 간격만 확인하고, 실제 수집 간격은 예전 그대로입니다
   * (장 시간 3분·밖 10분). 공휴일 확인은 DB를 읽어야 해서 여기선 요일·시간 창만 봅니다
   * -- 공휴일에 3분마다 도는 것은 해가 없습니다.
   */
  function startNews() {
    if (stopped) return;

    if (!newsRunning && Date.now() - lastNewsAt >= (isCollecting(new Date()) ? newsIntervalMs : offHoursNewsIntervalMs)) {
      newsRunning = true;
      lastNewsAt = Date.now();

      sampleNews(config)
        .then((saved) => {
          if (saved <= 0) return;

          console.log(`collector: ${saved} news items`);

          /*
           * 새 기사가 들어온 **그 자리에서** 알림을 봅니다.
           *
           * 재료·특징주 알림은 5분 타이머로도 돌지만, 그것은 뉴스가 안 들어왔을 때의
           * 뒷받침입니다. 들어온 직후에 타이머를 기다리면 기사와 알림 사이가 최대
           * 5분 벌어지고, 소형주는 그 사이에 잠깁니다. 둘 다 running 플래그가 있어
           * 타이머 실행과 겹쳐도 두 번 가지 않습니다.
           */
          notifyNewMaterial(config, { url: config.publicSiteUrl })
            .catch((error) => console.warn("collector: material alert failed", error instanceof Error ? error.message : error));
          notifyFeatured(config, { day: sessionDate("KR"), force: true, url: config.publicSiteUrl })
            .catch((error) => console.warn("collector: featured alert failed", error instanceof Error ? error.message : error));
        })
        .catch((error) => console.warn("collector: news sample failed", error instanceof Error ? error.message : error))
        .finally(() => { newsRunning = false; });
    }
  }

  /*
   * 공시도 tick과 따로 돕니다(2026-12-04, 뉴스와 같은 이유 — KIS가 죽으면 tick이 시세에 묶임).
   *
   * 공시는 시장이 열려 있는지와 무관하게 접수됩니다. 장 시간 블록 안에 두면
   * 15:40 이후 접수분이 통째로 빠지는데, 하필 그쪽이 하루를 설명하는 건들입니다.
   */
  function startDisclosures() {
    if (stopped) return;

    const { minute, weekday } = seoulMinute(new Date());
    const weekend = weekday === "Sat" || weekday === "Sun";
    const open = minute >= disclosureOpenMinute && minute < disclosureCloseMinute;

    startVenueInvestorFlow(config, minute, weekend);
    startNxtList(config, minute, weekend);
    startHyperliquid(config, minute, weekday);

    if (!weekend && minute >= disclosureSweepMinute && disclosureSweepDay !== sessionDate("KR")) {
      disclosureSweepDay = sessionDate("KR");
      startDisclosureSample(config, { full: true });
    } else if (!weekend && open && Date.now() - lastDisclosureAt >= disclosureIntervalMs) {
      lastDisclosureAt = Date.now();
      startDisclosureSample(config);
    }
  }

  async function tick() {
    if (stopped) return;

    const now = new Date();
    let delay = idleIntervalMs;
    let sessionOpen = false;

    // The weekday window is checked first because it is free; the holiday
    // lookup only runs on days that got past it.
    if (isCollecting(now) && await isKrMarketOpen(config, now)) {
      const { minute, second } = seoulMinute(now);

      delay = delayMsFrom(minute, second);
      sessionOpen = true;

      try {
        const afterHours = isAfterHours(minute);

        // The KRX day is complete at the handover, so the report is written on
        // the first evening tick rather than at 20:00 - a session that ends
        // early, or a machine shut at seven, still leaves one behind.
        if (afterHours && reportedDay !== sessionDate("KR")) {
          reportedDay = sessionDate("KR");
          await writeThemeReport(config, reportedDay);
          // 그날 잠겼던 것을 남깁니다. "상한가가 다음 날 어떻게 됐나"는 나중에
          // 물어볼 수 있는 질문이고, 남기지 않으면 물어볼 수 없습니다.
          await recordLimitUps(config, reportedDay)
            .catch((error) => console.warn("collector: limit up record failed", error instanceof Error ? error.message : error));
        }

        startInvestorFlow(config, minute);
        startShortLending(config, minute);
        startUniverseSample(config, minute);
        startPairAlert(config, afterHours);
        startLeaderAlert(config, minute);
        // 09:10~15:20, 15분마다. 최근 1시간 테마 기사가 평소보다 몰리면(11/26 사용자 "장중에도 테마 재료").
        notifyIntradayThemes(config, { minute, url: config.publicSiteUrl })
          .catch((error) => console.warn("collector: intraday theme alert failed", error instanceof Error ? error.message : error));
        startCloseBetAlert(config, minute);
        // 15:10 한 통. 내일 투자주의가 붙을 것 같은 종목(2연상·5일 +60%) -- 종가배팅 전 참고(11/10).
        notifyCautionWatch(config, { minute })
          .catch((error) => console.warn("collector: caution watch failed", error instanceof Error ? error.message : error));
        // 17:10 한 통. 마감 뒤 재료로 알린 종목이 애프터에서 얼마나 갔나(11/24 다올 16:31 알림 뒤 17:04 +17%).
        notifyEveningMaterial(config, { minute, url: config.publicSiteUrl })
          .catch((error) => console.warn("collector: evening material alert failed", error instanceof Error ? error.message : error));
        // 14:30~15:18. 몇 분 만에 튄 종목을 기사 없이도 바로(12/04 한국정보인증 15:02 급등 → 기사 15:17).
        notifyLateJumps(config, { minute, url: config.publicSiteUrl })
          .catch((error) => console.warn("collector: late jump alert failed", error instanceof Error ? error.message : error));
        // 15:19~15:40 한 줄: 보낸 건수와 그날 가장 큰 6분 상승(0건이 정상인지 보려고, 12/07).
        logLateJumpDay(config, minute)
          .catch((error) => console.warn("collector: late jump summary failed", error instanceof Error ? error.message : error));
        // 15:50~19:55, 3분마다. 낮에 조용하다 저녁 NXT에서 뛴 종목(12/02 코나아이 17:42 VI → 다음날 상한가).
        notifyAfterSurges(config, { minute, url: config.publicSiteUrl })
          .catch((error) => console.warn("collector: after surge alert failed", error instanceof Error ? error.message : error));
        // 그림자 매매(주문 없음). 15:20 알림 목록 기록 · 15:40 체결 판정 · 다음 장 09:07 청산.
        runShadowTrades(config, minute)
          .catch((error) => console.warn("collector: shadow trades failed", error instanceof Error ? error.message : error));
        // 15:20~15:32 창(종가배팅은 10-12부터 15:10으로 앞당김). provider가 하루 한 번을 잠급니다.
        notifySectorFollowers(config, { minute, url: config.publicSiteUrl })
          .catch((error) => console.warn("collector: sector follower alert failed", error instanceof Error ? error.message : error));
        // 종가배팅과 같은 칸(15:10·15:15·15:20). 60일 신고점 하나만 못 맞춘 것들 중
        // 재료 있는 중·대형만 보냅니다. 기록은 15:20 칸에서 전부. 412세션 실측 초과 +1.37%p.
        notifyOffHighCloseBet(config, { minute, url: config.publicSiteUrl })
          .catch((error) => console.warn("collector: offhigh close bet alert failed", error instanceof Error ? error.message : error));
        // 같은 창. 장중에 묶어 둔 특징주·짝꿍을 한 통으로 보냅니다. 사용자가
        // 장중매매를 접어서 그 시각 알림은 쓸모가 없고, 묶인 게 없으면 안 보냅니다.
        notifyIntradayDigest(config, { day: sessionDate("KR"), minute, url: config.publicSiteUrl })
          .catch((error) => console.warn("collector: intraday digest failed", error instanceof Error ? error.message : error));
        // 08:00~08:12. 전날 15:15 뒤로 밤사이 묶어 둔 특징주를 한 통으로.
        notifyNightDigest(config, { day: sessionDate("KR"), minute, url: config.publicSiteUrl })
          .catch((error) => console.warn("collector: night digest failed", error instanceof Error ? error.message : error));
        startLimitUpAlert(config);
        // 표본을 쓰기 **전에** 부릅니다. 라벨이 이 표본에 찍히므로, 뒤에 두면 갱신이
        // 언제나 한 틱 늦게 반영됩니다.
        // 원본을 먼저 되받아옵니다(주 1회). 사전은 표에서 만들어지므로 순서가
        // 뒤집히면 갱신이 일주일 늦게 반영됩니다.
        startThemeDictionaryPull(config);
        startThemeRefresh(config);

        const saved = afterHours ? await sampleAfterHours(config) : await samplePrices(config);

        if (saved > 0) console.log(`collector: ${saved} ${afterHours ? "after-hours " : ""}price samples`);

        // 표본을 쓴 **뒤에** 봅니다 -- 이 틱의 프리마켓 값을 읽는 것이라 앞에 두면
        // 늘 한 틱 늦습니다. 08:00~08:50, NXT만 열려 있는 시간입니다.
        if (minute >= openMinute && minute < krPreMarketCloseMinute) {
          notifyPreMarketSurges(config, { url: config.publicSiteUrl })
            .catch((error) => console.warn("collector: premarket surge alert failed", error instanceof Error ? error.message : error));
        }

        // Only while the ranked pass runs. After 15:40 the evening pass already
        // follows the day's names and this would ask the same question twice.
        if (!afterHours && Date.now() - lastSeenAt >= seenIntervalMs) {
          lastSeenAt = Date.now();
          startSeenSample(config);
        }

        // Program flow, for the ranked names only. KRX publishes it for the
        // regular session, so the evening and the pre-market have none.
        if (!afterHours && Date.now() - lastProgramAt >= programIntervalMs) {
          lastProgramAt = Date.now();
          startProgramSample(config);
        }

        // 프로그램매매가 "어떻게"라면 이쪽은 "누가"입니다. 같은 정규장 조건.
        if (!afterHours && Date.now() - lastForeignEstimateAt >= foreignEstimateIntervalMs) {
          lastForeignEstimateAt = Date.now();
          startForeignEstimateSample(config);
        }

        // 신규상장 첫날만, 공모 물량이 어느 창구로 언제 나오나. 그날 상장 종목이 없으면
        // KIND 캐시만 보고 끝납니다. 기다리지 않습니다 -- 가격 표본을 붙잡지 않게.
        if (!afterHours && Date.now() - lastListingBrokersAt >= listingBrokersIntervalMs) {
          lastListingBrokersAt = Date.now();
          collectListingBrokers(config, { day: sessionDate("KR"), minute })
            .then((saved) => { if (saved > 0) console.log(`collector: listing brokers · ${saved} rows`); })
            .catch((error) => console.warn("collector: listing brokers failed", error instanceof Error ? error.message : error));
        }
      } catch (error) {
        // A failed tick is a gap in one series, not a reason to stop recording
        // for the day — the next tick is a minute away.
        console.warn("collector: price sample failed", error instanceof Error ? error.message : error);
      }
    }

    // News is not a market-hours thing, and sampling it inside the block above
    // meant everything published overnight, over a weekend or through a holiday
    // rolled off the 300-item runtime buffer and was gone. That buffer is the
    // only place a headline lives until it lands here, and naming why a stock
    // rose has to be learned from months of them, so the corpus cannot lose
    // every evening. Slower off hours because each sample costs a board build.
    /*
     * Never awaited, for the reason written above it: each sample costs a board
     * build, and this loop is on a one-minute cadence during the fine windows.
     *
     * It was awaited, and it ate a minute every ten. Measured 2026-08-26 —
     * 09:22 has no domestic samples and the log shows the board snapshot for
     * 09:22:16 in its place, with 09:04 and 09:11 the two clusters before it.
     * A minute inside 09:00-09:30 cannot be re-collected.
     *
     * `lastNewsAt` alone was enough while this was awaited, since the loop could
     * not come round again mid-sample. Detached, it can, so a running flag holds
     * the door — two overlapping passes would ask every feed twice for the same
     * minute and write the same headlines.
     */
    // 뉴스는 tick 밖의 자기 타이머(newsIntervalId)가 돌립니다. 아래 startNews 참고.

    // 공시도 tick 밖의 자기 타이머가 돌립니다. 아래 startDisclosures 참고.

    // The US session runs 22:30-05:00 in Seoul (23:30-06:00 outside US daylight
    // time), so it overlaps nothing domestic
    // and its own clock decides it. Sampled on the same loop rather than a
    // second timer: one tick either side of midnight is easier to reason about
    // than two loops that can both be mid-request.
    // Gated on elapsed time rather than on the tick delay. delay is already the
    // sixty-second idle when nothing domestic is open, so Math.min against it
    // never raised anything and the US passes ran on every tick: measured over
    // the first full night, the session sampled every 1.03 minutes against a
    // stated five, and the watchlist every 1.43 against ten. Five times the
    // requests to an unauthenticated endpoint, for resolution nothing asked for.
    if (isRegularSession("US", now)) {
      if (Date.now() - lastUsAt >= usIntervalMs) {
        lastUsAt = Date.now();

        try {
          const saved = await sampleUsPrices(config);

          if (saved > 0) console.log(`collector: ${saved} US price samples`);
        } catch (error) {
          console.warn("collector: US sample failed", error instanceof Error ? error.message : error);
        }
      }

      // Half the session cadence, because it is a pass over the whole watchlist
      // rather than one screener call.
      if (Date.now() - lastUsSeenAt >= usExtendedIntervalMs) {
        lastUsSeenAt = Date.now();
        startUsSeenSample(config);
      }

      startOpenSignalAlert(config);
      startUsSurgeAlert(config);
    } else if (usMarketPhase() !== "closed") {
      startUsPremarketAlert(config);

      /*
       * A watchlist pass is 25 seconds of requests rather than one screener
       * call, so it runs at half the session cadence.
       *
       * And it yields to the domestic fine windows, because it is **awaited**
       * here: twenty-five seconds inside a one-minute cadence eats the minute.
       * Measured 2026-08-26 — 08:05 and 08:11 have no domestic samples at all,
       * with "1531 US extended-hours samples" sitting between 08:04 and 08:06
       * in the log. Those two minutes cannot be re-collected.
       *
       * The pipeline batch already yields (scheduler.mjs), but that is a
       * different path and guarding it did not cover this one.
       *
       * The throttle stamp is left alone when skipping, so the pass runs on the
       * first tick after the window rather than waiting out another interval.
       */
      if (Date.now() - lastUsExtendedAt >= usExtendedIntervalMs && !isKrFineWindow()) {
        lastUsExtendedAt = Date.now();

        try {
          const saved = await sampleUsExtended(config);

          if (saved > 0) console.log(`collector: ${saved} US extended-hours samples`);
        } catch (error) {
          console.warn("collector: US extended sample failed", error instanceof Error ? error.message : error);
        }
      }
    }

    // Independent of every sampling window: the deployed site should never be
    // more than ten minutes behind, whichever market happens to be open.
    startSnapshotPublish(config);

    // 한투 HTS 뉴스 제목, 틱마다(최소 30초, 11/26). 무리 기사·공시 제목·연합이 네이버보다 먼저 오는 날이 있음.
    sampleKisNews(config)
      .catch((error) => console.warn("collector: kis news failed", error instanceof Error ? error.message : error));

    // 시각을 가리지 않는 알림. 구간 구분은 provider가 합니다.
    startMaterialAlert(config);
    startFeaturedAlert(config);
    // 아침 07:30 한 번. 창과 하루 잠금은 provider가 봅니다.
    notifyNewDelistNotices(config, { minute: seoulMinute(new Date()).minute, url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: delist notice alert failed", error instanceof Error ? error.message : error));
    // 같은 07:30 창. 오늘 상장하는 종목이 있을 때만 한 통입니다(2026-09-21 사용자 요청).
    notifyKrListings(config, { minute: seoulMinute(new Date()).minute, url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: kr listing alert failed", error instanceof Error ? error.message : error));
    // 증권사 리포트(네이버 리서치) 06:00~19:00 20분마다 수집, 08:20 한 통(2026-12-14 사용자 요청).
    startResearchCollect(config, seoulMinute(new Date()).minute);
    notifyResearch(config, { minute: seoulMinute(new Date()).minute, url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: research alert failed", error instanceof Error ? error.message : error));
    // 07:35 한 통. 밤사이 테마 전체를 가리킨 기사를 테마별로(11/26 스페이스X → 우주주, 사용자 요청).
    notifyMorningThemes(config, { minute: seoulMinute(new Date()).minute, url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: morning theme alert failed", error instanceof Error ? error.message : error));
    // 07:20 한 통. 측정에서 살아남은 미국 테마 묶음이 어젯밤 크게 뛰었을 때만(2026-11-30 사용자 요청).
    notifyUsThemes(config, { minute: seoulMinute(new Date()).minute, url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: us theme alert failed", error instanceof Error ? error.message : error));
    // 아침 06:20~07:00 한 번. 어제 일봉·유니버스 종가를 KIS 공식 값으로 되받습니다.
    // 07:00 채점이 그 종가를 쓰므로 그 전에 끝나게 창을 앞에 둡니다.
    startMorningCatchUp(config, seoulMinute(new Date()).minute);
    // 아침 08:00 한 번. 밤사이 미국·어제 국내장·프리마켓·재료를 한 통으로
    // (2026-09-30 사용자 요청). 07:00 복기, 07:10 주말, 07:30 상장 뒤가 비어 있습니다.
    notifyMarketBrief(config, { minute: seoulMinute(new Date()).minute, url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: market brief failed", error instanceof Error ? error.message : error));
    // 14:40~15:00 한 번. 오늘 종가 → 다음 장 아침 사이의 FOMC·CPI·금통위(2026-10-25 사용자 요청).
    // 15:05 종가매매 루틴보다 먼저 와 있어야 합니다. 낀 것이 없는 날은 조용합니다.
    notifyMacroCalendar(config, { minute: seoulMinute(new Date()).minute, url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: macro calendar alert failed", error instanceof Error ? error.message : error));
    // 아침 07:00 한 번. 어제 들어간 것과 그저께 판단의 채점. 창과 하루 잠금은 provider가 봅니다.
    notifyMorningFeedback(config, { minute: seoulMinute(new Date()).minute, url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: morning feedback failed", error instanceof Error ? error.message : error));
    // 월요일 07:10 한 통. 주말 창일 때만 나갑니다 -- 평일 창은 대조군과 구별되지
    // 않아 보낼 값이 없습니다. 07:00 아침 피드백과 07:30 상폐위험 사이입니다.
    notifyWeekendBrief(config, { minute: seoulMinute(new Date()).minute, url: config.publicSiteUrl })
      .catch((error) => console.warn("collector: weekend brief failed", error instanceof Error ? error.message : error));

    /*
     * 다음 틱은 **지금** 시각으로 다시 계산합니다.
     *
     * 위에서 한 번 계산해 두고 여기서 쓰고 있었습니다. 그 사이의 작업 시간만큼 매
     * 틱이 밀리고, 밀린 만큼 다음 틱도 늦게 시작해 누적됩니다. 2026-08-27 09:21~09:28
     * 측정 -- 틱 간격이 62초에서 72초로 벌어지며 09:18과 09:27이 통째로 비었습니다.
     * 그 두 분은 되찾을 수 없습니다.
     *
     * 어제 고친 두 건(미국 애프터마켓 패스, 뉴스 표집)은 한 틱을 25초씩 붙잡던
     * 것이라 증상이 컸고, 이건 11초짜리라 다섯 틱에 한 번씩 샙니다. 원인이 다릅니다.
     *
     * 재계산하면 작업이 얼마나 걸렸든 다음 경계에 맞춰 깨어납니다.
     */
    if (!stopped) {
      const after = seoulMinute(new Date());

      timeoutId = setTimeout(tick, sessionOpen ? delayMsFrom(after.minute, after.second) : delay);
    }
  }

  console.log("market collector on · 국내 08:00–20:00 · 미국 18:00–09:00(프리·정규·애프터) · 뉴스 상시");
  void tick();
  startNews();
  startDisclosures();
  const newsIntervalId = setInterval(() => {
    startNews();
    startDisclosures();
  }, 60_000);

  // 메인 루프와 독립된 타이머입니다 -- 그게 이 함수가 있는 이유입니다(위 주석).
  const hotWatchIntervalId = setInterval(() => {
    startHotSymbolWatch(config)
      .catch((error) => console.warn("collector: hot symbol watch failed", error instanceof Error ? error.message : error));
  }, 60_000);

  // 키움 실시간 종목조회순위(12/07). 메인 틱은 저녁에 7~10분이라 따로 돕니다 -- 처음엔 틱에 붙였다가
  // 17:27~20:00에 판이 7~10분 간격으로만 남았습니다. 1분(qry_tp 5)·10분(qry_tp 4) 간격은 provider가 봅니다.
  const kiwoomIntervalId = setInterval(() => {
    sampleKiwoomViewRank(config)
      .catch((error) => console.warn("collector: kiwoom view rank failed", error instanceof Error ? error.message : error));
  }, 20_000);

  // 美 발언·지정학 뉴스(10/24). 장 시간과 상관없이 돕니다 -- 트럼프 글은 한국
  // 새벽에 몰립니다. 받는 것은 늘, 보내는 것은 notifyGeoNews가 07:00~24:00로 거릅니다.
  const geoNewsTick = () => {
    collectGeoNews(config)
      .then(() => notifyGeoNews(config))
      .catch((error) => console.warn("collector: geo news failed", error instanceof Error ? error.message : error));
  };
  const geoNewsIntervalId = setInterval(geoNewsTick, 10 * 60_000);

  geoNewsTick();

  return () => {
    stopped = true;
    if (timeoutId) clearTimeout(timeoutId);
    clearInterval(hotWatchIntervalId);
    clearInterval(newsIntervalId);
    clearInterval(geoNewsIntervalId);
    clearInterval(kiwoomIntervalId);
  };
}
