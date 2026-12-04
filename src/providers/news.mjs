import { aliasAppears } from "./symbol-alias.mjs";
import { readThroughCache } from "../cache.mjs";
import { query } from "../db/client.mjs";
import { fetchJson, fetchText } from "../http.mjs";
import { dedupeNews, normalizeNewsFeed } from "./news-normalizer.mjs";
import { createRuntimeState } from "./runtime-state.mjs";
import { classifyTheme } from "./themes.mjs";
import { loadActiveThemes, themeQueryTerm } from "./active-themes.mjs";
import { sessionDate } from "./market-session.mjs";

/**
 * Headline flow assembled from every configured news source, plus the Finnhub
 * earnings calendar. Each source is optional: whichever keys are present get
 * used, the rest are skipped, and a single failing feed drops only its own
 * items.
 */

const cacheTtlMs = 30_000;

// Diplomacy sits in this list next to the industries because on 2026-08-18 the
// top three domestic leaders by turnover were 아난티, 대아티아이 and 좋은사람들,
// all limit-up or near it on remarks about the North, and thirty hours of the
// feed held three headlines matching 북한·남북·경협·트럼프 - none of them the
// catalyst. Sixteen queries and not one of them political: the event that moved
// the board could not enter the corpus at all.
//
// On Naver and the Google feed, not NewsAPI. Those two carry the Korean side
// and neither is metered the way NewsAPI is.
const activeThemeQueryLimit = 12;
export const naverQueries = ["국내 증시", "코스피 코스닥", "미국 증시", "금리 환율", "원달러 환율", "반도체 2차전지", "AI 데이터센터", "전력 설비", "바이오 제약", "조선 방산", "방산 수출", "로봇 원전", "우주 항공", "자동차 은행", "정책 수혜", "인수합병 공시", "남북 경협", "대북 정책"];
// Six queries at two-hour spacing, which is the whole NewsAPI budget.
//
// A developer key allows a hundred requests a day and this file was asking for
// twenty-seven per sample - about 1,800 a day against that hundred, so the key
// was exhausted within minutes of the first morning sample and answered 429 for
// the rest of the day. Measured 2026-08-18, mid-afternoon: rateLimited.
//
// Kept rather than dropped because of what it uniquely carries. Of the 51
// outlets it supplied, 47 appear in no other feed - 120 articles Google News
// and Naver never produced. It is 20% of the corpus by volume and most of its
// breadth.
//
// Korean queries are gone: Naver and the Google feed cover that side far
// better, and the budget buys more where NewsAPI is actually unique.
/* 미국 검색어. scripts/backfill-news.mjs가 꺼져 있던 동안을 메울 때도 같은 것을 씁니다. */
export const newsApiQueries = ["stock market", "earnings", "semiconductor stocks", "ai stocks", "biotech stocks", "tariff stocks"];
const newsApiIntervalMs = 2 * 60 * 60_000;

let lastNewsApiAt = 0;
export const koreanRssQueries = ["국내 증시", "코스피 코스닥", "미국 증시", "반도체 주식", "AI 데이터센터 주식", "전력 설비 주식", "2차전지 주식", "바이오 제약 주식", "조선 방산 주식", "방산 수출 주식", "로봇 원전 주식", "우주 항공 주식", "수소 연료전지 주식", "재생에너지 태양광 풍력 주식", "정책 수혜주", "국내 공시 인수합병", "남북 경협주", "대북 정책 수혜주", "스테이블코인", "양자암호 양자내성암호 PQC", "해킹 개인정보 유출 보안"];

const usCompanySearchNames = {
  AMD: "Advanced Micro Devices",
  INTC: "Intel",
  MU: "Micron Technology",
  NVDA: "Nvidia",
  SNDK: "Sandisk",
  SPCX: "SPACEX"
};

const themeSearchTerms = {
  "2차전지": { ko: "2차전지 배터리 주식", en: "battery stocks" },
  "AI·방산": { ko: "AI 방산 주식", en: "AI defense stocks" },
  "AI·소프트웨어": { ko: "AI 소프트웨어 주식", en: "AI software stocks" },
  "MLCC·전자부품": { ko: "MLCC 전자부품 주식", en: "MLCC electronic components stocks" },
  "광통신·네트워크": { ko: "광통신 네트워크 장비 주식", en: "optical networking photonics stocks" },
  "바이오": { ko: "바이오 제약 주식", en: "biotech stocks" },
  "반도체": { ko: "반도체 주식", en: "semiconductor stocks" },
  "방산": { ko: "방산 수출 주식", en: "defense stocks" },
  "수소·연료전지": { ko: "수소 연료전지 주식", en: "hydrogen fuel cell stocks" },
  "원전": { ko: "원전 원자력 주식", en: "nuclear energy stocks" },
  "자동차·전장": { ko: "자동차 전장 주식", en: "auto parts stocks" },
  "재생에너지": { ko: "재생에너지 태양광 풍력 주식", en: "renewable energy solar wind stocks" },
  "전력기기": { ko: "전력기기 변압기 주식", en: "power equipment grid stocks" },
  "전자부품·전장": { ko: "전자부품 전장 카메라모듈 주식", en: "electronics components auto parts stocks" },
  "조선": { ko: "조선 수주 주식", en: "shipbuilding stocks" },
  "패키지기판·PCB": { ko: "패키지기판 PCB 주식", en: "package substrate PCB stocks" },
  "플랫폼 AI": { ko: "플랫폼 AI 주식", en: "internet platform stocks" },
  "항공우주": { ko: "항공우주 위성 주식", en: "aerospace space satellite stocks" }
};

/*
 * 2026-11-16 '토스뱅크, 스테이블코인 해외송금 기술 검증 성공'이 여러 매체에서 나왔는데
 * 한 건도 저장되지 않았습니다 -- 토스뱅크는 비상장이라 종목 이름으로도 안 걸리고, 스테이블코인·
 * 송금·뱅크가 이 목록에 없었습니다. 스테이블코인은 국내 테마(헥토파이낸셜·다날 등)가 있는 말이라
 * 디지털자산·핀테크 낱말을 더합니다.
 */
// 양자·암호·보안·해킹·유출 (2026-12-01): IT 섹션을 받으면서 넣었습니다. 11/30 양자보안
// 급등 재료(EU PQC 의무화, 애플 PQC)와 해킹 연쇄 기사는 이 낱말들 말고는 시장 낱말이 없었습니다.
const marketRelevancePattern = /양자|암호|보안|해킹|유출|랜섬|PQC|quantum|cyber|hack|breach|주식|증시|시장|코스피|코스닥|환율|금리|국채|선물|외국인|기관|거래량|거래대금|반도체|패키지기판|기판|2차전지|배터리|바이오|제약|항공우주|우주|위성|로켓|조선|방산|로봇|원전|mlcc|콘덴서|커패시터|광통신|광모듈|광부품|네트워크|자동차|은행|금융|증권|에너지|유가|가상자산|비트코인|스테이블코인|블록체인|가상화폐|암호화폐|디지털자산|핀테크|간편결제|해외송금|인터넷은행|토스뱅크|카카오뱅크|케이뱅크|전력|수소|연료전지|신재생|재생에너지|태양광|풍력|AI|데이터센터|인수|합병|매각|공시|실적|가이던스|정책|규제|남북|대북|경협|개성공단|금강산|종전선언|판문점|김정은|주가|주주|자사주|순매수|순매도|수급|공매도|배당|증자|상장|수혜주|관련주|테마주|목표주가|시가총액|시총|밸류업|개미|투자자|펀드|채권|회사채|메자닌|전환사채|관세|무역|수출|어닝|매출|영업이익|적자|흑자|증권가|애널리스트|리포트|반등|급등|급락|강세|약세|임상|항암|신약|stock|stocks|market|shares|nasdaq|nyse|dow|s&p|russell|futures|etf|fed|fomc|cpi|ppi|yield|treasury|rate|rates|inflation|dollar|currency|oil|crude|fuel|gold|energy|renewable|hydrogen|fuel cell|solar|wind|earnings|guidance|merger|acquisition|m&a|sale|sec|fda|semiconductor|chip|chips|battery|biotech|pharma|aerospace|space|satellite|rocket|launch|capacitor|optical|photonics|coherent|networking|bank|banks|brokerage|defense|shipbuilding|robot|nuclear|crypto|bitcoin|ai|data center|tariff|regulation|dividend|revenue|profit|buyback|analyst|valuation|ipo|price target/i;

const state = createRuntimeState("market-board-news-state", () => ({
  events: [],
  seenHeadlineIds: []
}));

/*
 * 숫자 문자 참조("&#039;", "&#x2019;")를 실제 글자로.
 *
 * 이름 있는 다섯 개(quot·apos·amp·lt·gt)만 풀고 있어서, 머니투데이·더벨 RSS가
 * 흔히 쓰는 "&#039;"(아포스트로피)가 텔레그램·화면에 그대로 찍혔습니다
 * (2026-09-16 사용자가 화면에서 봄). 순서가 중요합니다 -- &amp;를 맨 나중에
 * 풀어야 "&amp;#039;"(한 번 더 감싸인 것) 같은 경우가 잘못 풀리지 않습니다.
 */
function decodeNumericEntities(value) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function decodeXml(value) {
  return decodeNumericEntities(
    value
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/&quot;/g, "\"")
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
  )
    .replace(/&amp;/g, "&")
    .trim();
}

function firstXmlValue(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));

  return match?.[1] ? decodeXml(match[1]) : undefined;
}

function buildUrl(baseUrl, params) {
  const url = new URL(baseUrl);

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  });

  return url.toString();
}

function todaySeoulDate() {
  return new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Seoul"
  }).format(new Date());
}

function addDays(dateText, days) {
  const date = new Date(`${dateText}T00:00:00+09:00`);

  date.setUTCDate(date.getUTCDate() + days);

  return new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Seoul"
  }).format(date);
}

function dayLabel(dateText) {
  const date = new Date(`${dateText}T00:00:00+09:00`);

  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat("ko-KR", { weekday: "short", timeZone: "Asia/Seoul" })
    .format(date)
    .replace(".", "");
}

// Blogs and cafes surface in RSS results but are not reportable sources.
export function isArticleLikeSource(source, title) {
  return !/blog|블로그|cafe|카페|tistory|티스토리|brunch|브런치/i.test(`${source ?? ""} ${title ?? ""}`);
}

const listedNamesTtlMs = 6 * 60 * 60_000;

/**
 * Every listed name the collector has seen, as a relevance signal of its own.
 *
 * A headline naming a listed company is market news whether or not it uses any
 * of the words above — "LG화학, 차세대 면역항암제 개발 속도" and "40兆 소각하는
 * SK하이닉스" both failed the keyword rule. Measured over 2,684 domestic items:
 * keywords alone left 8% unmatched, the widened vocabulary 3.5%, and adding the
 * names 2.2% — and what remains at 2.2% is spam and clickbait.
 */
export async function loadListedNames(config) {
  return readThroughCache("kr-listed-names", listedNamesTtlMs, async () => {
    const result = await query(
      config,
      `SELECT DISTINCT ON (name) name, theme
         FROM market_price_samples
        WHERE market = 'KR' AND name IS NOT NULL AND length(name) >= 3
        ORDER BY name, observed_at DESC`
    );

    // Longest first, so 한화오션 is read before 한화. Korean has no word
    // boundary, so the shorter name is always a substring of the longer one and
    // whichever is tested first wins.
    return result.rows
      .map((row) => ({ name: row.name, theme: row.theme }))
      .sort((left, right) => right.name.length - left.name.length);
  }).catch(() => []);
}

/**
 * Whether a story belongs in the corpus.
 *
 * The label used to vouch for the item, which was circular: the label came from
 * the search that found it, so a lottery result fetched by a "2차전지 주식"
 * query passed the gate on the strength of the query that fetched it. Only the
 * article speaks for the article now.
 */
export function isMarketRelevant(item, listed = []) {
  if (marketRelevancePattern.test(item.text)) return true;

  return listed.some((entry) => item.text.includes(entry.name));
}

/**
 * The theme of the company a headline names, for the stories the word rules
 * cannot place.
 *
 * "에코프로비엠, 양극재 신규 수주" and "40兆 소각하는 SK하이닉스" carry no theme
 * vocabulary at all, and the search query used to supply one — which is the
 * same mechanism that filed a lottery result under 2차전지. The company the
 * story is about is a better answer than the query that found it, and the
 * collector already knows what theme every name it has seen belongs to.
 */
export function themeLabelFor(item, listed) {
  if (item.label !== "헤드라인" || item.region !== "KR") return item.label;

  const named = listed.find((entry) => entry.theme && entry.theme !== "미분류" && item.text.includes(entry.name));

  return named ? named.theme : item.label;
}

async function settleFeeds(loaders) {
  const results = await Promise.allSettled(loaders.map((loader) => loader()));

  return results.flatMap((result) => result.status === "fulfilled" ? normalizeNewsFeed(result.value) : []);
}

function naverApiHubFeed(config, query) {
  return async () => {
    if (!config.news.naverApiHubKeyId || !config.news.naverApiHubKey) return [];

    const response = await fetchJson(buildUrl("https://naverapihub.apigw.ntruss.com/search/v1/news", {
      query,
      display: 15,
      start: 1,
      sort: "date",
      format: "json"
    }), {
      timeoutMs: 2500,
      headers: {
        "X-NCP-APIGW-API-KEY-ID": config.news.naverApiHubKeyId,
        "X-NCP-APIGW-API-KEY": config.news.naverApiHubKey
      }
    });

    return {
      items: (response?.items ?? []).map((item) => ({
        ...item,
        source: item.source ?? "NAVER",
        provider: "NAVER",
        region: "KR",
        category: query,
        originalUrl: item.originallink || item.link,
        text: item.title || item.description
      }))
    };
  };
}

function naverDevelopersFeed(config, query) {
  return async () => {
    if (!config.news.naverSearchClientId || !config.news.naverSearchClientSecret) return [];

    const response = await fetchJson(buildUrl("https://openapi.naver.com/v1/search/news.json", {
      query,
      display: 15,
      start: 1,
      sort: "date"
    }), {
      timeoutMs: 3000,
      headers: {
        "X-Naver-Client-Id": config.news.naverSearchClientId,
        "X-Naver-Client-Secret": config.news.naverSearchClientSecret
      }
    });

    return {
      items: (response?.items ?? []).map((item) => ({
        ...item,
        source: item.source ?? "NAVER",
        provider: "NAVER",
        region: "KR",
        category: query,
        originalUrl: item.originallink || item.link,
        text: item.title || item.description
      }))
    };
  };
}

/*
 * 국내 언론사 RSS.
 *
 * 네이버 검색이 API Hub로 이관되면서 막혔고(2026-08-28 401), 이관 공지에
 * "한시적 무료"라고 적혀 있어 언제 유료가 될지도 모릅니다. 검색 한 곳에
 * 국내 기사를 전부 맡기고 있던 것이 문제였으므로, 키가 필요 없고 언론사가
 * 직접 내보내는 RSS를 나란히 둡니다.
 *
 * 검색과 다른 점이 있습니다. 검색은 우리가 정한 열여덟 개 낱말에 걸리는 것만
 * 가져오지만 RSS는 그 매체가 낸 것을 순서대로 줍니다. 그래서 우리가 검색어를
 * 생각해내지 못한 재료가 들어옵니다 -- 커버리지가 검색어 목록에 매이지 않습니다.
 *
 * 대신 **되받아올 수는 없습니다.** RSS는 최근 것만 싣고 과거로 가는 수단이
 * 없습니다. 주말을 메우는 일은 여전히 구글 뉴스(after:/before:)의 몫입니다.
 *
 * 2026-08-28 응답을 확인하고 고른 열 곳입니다. 매일경제는 브라우저 헤더가
 * 없으면 403을 돌려주므로 전부에 같은 헤더를 붙입니다. 서울경제는 경로가 없어
 * 뺐습니다.
 *
 * 2026-09-12에 둘을 더했습니다. 이데일리는 8-28에 본 `edaily.co.kr/rss/...`가
 * 멈춰 있어 뺐던 것인데 `rss.edaily.co.kr` 쪽은 살아 있고, 그 사이 7일치 corpus에
 * 이데일리 본지 기사가 0건이라 매체 하나가 통째로 빠져 있었습니다. 인포스탁데일리는
 * 마감체크·시황레이더·테마시황 같은 종목 기사가 하루 25건쯤 나오는데 구글 검색으로는
 * 주 42건만 걸렸습니다.
 *
 * 2026-11-04에 마켓잉크를 더했습니다(사용자 요청). 美 종목·이벤트를 국내 업종과 엮는
 * 해설이 많고(그날 "美 중간선거에 블룸에너지 SOFC 오프그리드 전력 월가 주목"), 다른
 * 국내 매체에 없는 미국 개별주 이야기가 들어옵니다. 전체기사 RSS가 50건을 줍니다.
 */
export const koreanPressFeeds = [
  { label: "헤드라인", name: "한국경제", url: "https://www.hankyung.com/feed/finance" },
  { label: "헤드라인", name: "한국경제", url: "https://www.hankyung.com/feed/economy" },
  { label: "헤드라인", name: "매일경제", url: "https://www.mk.co.kr/rss/50200011/" },
  { label: "헤드라인", name: "파이낸셜뉴스", url: "https://www.fnnews.com/rss/r20/fn_realnews_stock.xml" },
  { label: "헤드라인", name: "머니투데이", url: "https://rss.mt.co.kr/mt_news.xml" },
  { label: "헤드라인", name: "연합뉴스", url: "https://www.yna.co.kr/rss/economy.xml" },
  { label: "헤드라인", name: "아시아경제", url: "https://www.asiae.co.kr/rss/stock.htm" },
  { label: "헤드라인", name: "뉴시스", url: "https://newsis.com/RSS/economy.xml" },
  { label: "헤드라인", name: "조선비즈", url: "https://biz.chosun.com/arc/outboundfeeds/rss/category/stock/?outputType=xml" },
  { label: "헤드라인", name: "연합인포맥스", url: "https://news.einfomax.co.kr/rss/allArticle.xml" },
  // http인 이유: 이 서버는 TLS 1.0/1.1만 받아 Node fetch가 ERR_SSL_UNSUPPORTED_PROTOCOL로
  // 거부합니다(2026-09-12 실측, curl은 통과). 공개 RSS라 평문으로 받아도 잃는 것이 없습니다.
  { label: "헤드라인", name: "이데일리", url: "http://rss.edaily.co.kr/stock_news.xml" },
  { label: "헤드라인", name: "인포스탁데일리", url: "https://www.infostockdaily.co.kr/rss/allArticle.xml" },
  { label: "헤드라인", name: "마켓잉크", url: "https://www.market-ink.co.kr/rss/allArticle.xml" },
  /*
   * IT·산업 섹션 (2026-12-01).
   *
   * 검색어는 이미 움직이는 종목·테마 이름에서 나오므로, 국내 종목명이 없는 새 이야기는
   * 종목이 오른 뒤에야 걸립니다. 11/30 EU 양자내성암호(PQC) 의무화 기사는 아이씨티케이
   * 상한가 뒤인 09:37에 처음 들어왔고, 블로터 17:57 '애플, 맥 통신에도 PQC 방패'는 끝내
   * 0건이었습니다. 섹션을 통째로 받으면 검색어와 무관하게 들어옵니다.
   */
  { label: "헤드라인", name: "블로터", url: "https://www.bloter.net/rss/allArticle.xml" },
  { label: "헤드라인", name: "전자신문", url: "https://rss.etnews.com/03.xml" },
  { label: "헤드라인", name: "ZDNet Korea", url: "https://feeds.feedburner.com/zdkorea" },
  { label: "헤드라인", name: "연합뉴스", url: "https://www.yna.co.kr/rss/industry.xml" },
  { label: "헤드라인", name: "한국경제", url: "https://www.hankyung.com/feed/it" },
  /*
   * 경제면 17곳 (2026-12-04). 12/04 한국정보인증 "양자내성암호 상용화"가 동아일보에 14:55 났고
   * 주가는 14:58~15:02에 +11%p 갔는데, 우리는 구글 검색 경로로 15:48에야 받았습니다(53분).
   * 8/28에 "RSS 없음"으로 적었던 서울경제·헤럴드경제·이투데이·아주경제도 지금은 응답합니다.
   * 붙이기 전 Node fetch로 찔러 최신 기사가 90분 안인 곳만 넣었습니다. 일반 경제면이라 증시와
   * 무관한 기사가 섞이는데, 저장 전에 marketRelevancePattern이 거릅니다.
   */
  { label: "헤드라인", name: "동아일보", url: "https://rss.donga.com/economy.xml" },
  { label: "헤드라인", name: "서울경제", url: "https://www.sedaily.com/rss/finance" },
  { label: "헤드라인", name: "헤럴드경제", url: "https://biz.heraldcorp.com/rss/google/economy" },
  { label: "헤드라인", name: "이투데이", url: "https://rss.etoday.co.kr/eto/etoday_news_all.xml" },
  { label: "헤드라인", name: "아주경제", url: "https://www.ajunews.com/rss/economy.xml" },
  { label: "헤드라인", name: "아이뉴스24", url: "https://www.inews24.com/rss/news_economy.xml" },
  { label: "헤드라인", name: "서울신문", url: "https://www.seoul.co.kr/xml/rss/rss_economy.xml" },
  { label: "헤드라인", name: "세계일보", url: "https://www.segye.com/Articles/RSSList/segye_economy.xml" },
  { label: "헤드라인", name: "경향신문", url: "https://www.khan.co.kr/rss/rssdata/economy_news.xml" },
  { label: "헤드라인", name: "시사저널e", url: "https://www.sisajournal-e.com/rss/allArticle.xml" },
  { label: "헤드라인", name: "이코노믹리뷰", url: "https://www.econovill.com/rss/allArticle.xml" },
  { label: "헤드라인", name: "핀포인트뉴스", url: "https://www.pinpointnews.co.kr/rss/allArticle.xml" },
  { label: "헤드라인", name: "이뉴스투데이", url: "https://www.enewstoday.co.kr/rss/allArticle.xml" },
  { label: "헤드라인", name: "서울파이낸스", url: "https://www.seoulfn.com/rss/allArticle.xml" },
  { label: "헤드라인", name: "파이낸스투데이", url: "https://www.ftoday.co.kr/rss/allArticle.xml" },
  { label: "헤드라인", name: "디지털투데이", url: "https://www.digitaltoday.co.kr/rss/allArticle.xml" },
  { label: "헤드라인", name: "와이드경제", url: "https://www.widedaily.com/rss/allArticle.xml" }
];

/*
 * 헤더 두 벌.
 *
 * 한 벌로 안 됩니다. 매일경제는 브라우저처럼 안 보이면 403을 주고, **한국경제는
 * 정반대로 크롬 UA를 주면 403을 줍니다**(짧은 Mozilla/5.0이나 헤더 없음은 통과).
 * 한쪽에 맞추면 다른 쪽이 막히므로 순서대로 시도합니다.
 *
 * 어느 쪽이 맞는지 표로 적어 두는 대신 실패하면 바꿔 끼웁니다. 매체가 정책을
 * 바꿔도 따라가고, 무엇보다 첫 번째 판정이 틀렸을 때 조용히 0건이 되지 않습니다.
 */
const pressFeedHeaderSets = [
  { "User-Agent": "Mozilla/5.0" },
  {
    "Accept": "application/rss+xml,application/xml,text/xml,*/*",
    "Referer": "https://www.google.com/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
  }
];

export async function fetchPressFeed(url, { timeoutMs = 5000 } = {}) {
  let lastError;

  for (const headers of pressFeedHeaderSets) {
    try {
      return await fetchText(url, { headers, timeoutMs });
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

/*
 * 미국 뉴스.
 *
 * 2026-08-28 FNGR이 프리마켓에서 +198%를 갔는데 우리 뉴스에는 한 건도 없었습니다.
 * 발표는 GlobeNewswire를 통해 나갔고 우리 미국 소스는 Finnhub·NewsAPI·Benzinga
 * 뿐이었습니다. 급등의 이유가 배포망에 있는데 배포망을 안 보고 있었던 것입니다.
 *
 * 두 갈래를 나눠 둡니다. **보도자료 배포망**은 회사가 직접 낸 1차 자료라 가장
 * 먼저 나오고 종목이 또렷합니다. **시장 매체**는 해석과 시황이라 늦지만 넓습니다.
 * 급등 이유를 찾는 데 값을 하는 쪽은 앞의 것입니다.
 */
const usPressFeeds = [
  { label: "보도자료", name: "GlobeNewswire", url: "https://www.globenewswire.com/RssFeed/orgclass/1/feedTitle/GlobeNewswire%20-%20News%20about%20Public%20Companies" },
  { label: "보도자료", name: "BusinessWire", url: "https://feed.businesswire.com/rss/home/?rss=G1QFDERJXkJeGVtRVQ==" },
  { label: "보도자료", name: "PR Newswire", url: "https://www.prnewswire.com/rss/financial-services-latest-news/financial-services-latest-news-list.rss" }
];

const usMediaFeeds = [
  { label: "헤드라인", name: "MarketWatch", url: "https://feeds.content.dowjones.io/public/rss/mw_topstories" },
  { label: "헤드라인", name: "CNBC", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839069" },
  { label: "헤드라인", name: "Seeking Alpha", url: "https://seekingalpha.com/market_currents.xml" },
  { label: "헤드라인", name: "Nasdaq", url: "https://www.nasdaq.com/feed/rssoutbound?category=Markets" }
];

function usRssFeed(feed) {
  return async () => {
    const xml = await fetchPressFeed(feed.url);

    return {
      items: [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)]
        .slice(0, 40)
        .map((match) => ({
          category: feed.name,
          // description을 버리지 않습니다. 보도자료는 제목에 티커를 안 쓰고
          // 본문 첫 줄에 "(Nasdaq: FNGR)"로 적습니다 -- 종목을 붙일 수 있는
          // 유일한 단서가 거기 있습니다.
          description: firstXmlValue(match[1], "description")?.replace(/<[^>]+>/g, " ").trim(),
          label: feed.label,
          originalUrl: firstXmlValue(match[1], "link"),
          provider: feed.name,
          pubDate: firstXmlValue(match[1], "pubDate") || firstXmlValue(match[1], "dc:date"),
          region: "US",
          source: feed.name,
          title: firstXmlValue(match[1], "title")?.replace(/<[^>]+>/g, "").trim()
        }))
        .filter((item) => item.title && isArticleLikeSource(item.source, item.title))
    };
  };
}
function koreanPressFeed(feed) {
  return async () => {
    const xml = await fetchPressFeed(feed.url);
    const items = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)]
      .slice(0, 40)
      .map((match) => ({
        category: feed.name,
        label: feed.label,
        originalUrl: firstXmlValue(match[1], "link"),
        provider: "국내 언론",
        pubDate: firstXmlValue(match[1], "pubDate") || firstXmlValue(match[1], "dc:date"),
        region: "KR",
        source: feed.name,
        title: firstXmlValue(match[1], "title")?.replace(/<[^>]+>/g, "").trim()
      }))
      .filter((item) => item.title && isArticleLikeSource(item.source, item.title));

    return { items };
  };
}
function googleNewsRssFeed(query, options = {}) {
  return async () => {
    const region = options.region ?? "KR";
    const language = options.language ?? "ko";
    const xml = await fetchText(buildUrl("https://news.google.com/rss/search", {
      q: `${query} when:2d`,
      hl: language,
      gl: region,
      ceid: `${region}:${language}`
    }), { timeoutMs: 4000 });
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)]
      .slice(0, 16)
      .map((match) => ({
        title: firstXmlValue(match[1], "title")?.replace(/<[^>]+>/g, "").trim(),
        source: firstXmlValue(match[1], "source") || "Google News",
        provider: "Google News",
        region,
        category: query,
        label: options.label,
        pubDate: firstXmlValue(match[1], "pubDate"),
        originalUrl: firstXmlValue(match[1], "link")
      }))
      .filter((item) => isArticleLikeSource(item.source, item.title));

    return { items };
  };
}

function newsApiFeed(config, query, options) {
  return async () => {
    if (!config.news.newsApiKey) return [];

    const response = await fetchJson(buildUrl("https://newsapi.org/v2/everything", {
      q: query,
      language: options.language,
      sortBy: "publishedAt",
      pageSize: 16,
      apiKey: config.news.newsApiKey
    }), { timeoutMs: 2500 });

    if (Array.isArray(response)) return response.map((item) => ({ ...item, region: options.region }));

    return {
      ...response,
      articles: response?.articles?.map((item) => ({ ...item, provider: "NewsAPI", region: options.region, category: query }))
    };
  };
}

function finnhubFeed(config, category) {
  return async () => {
    if (!config.news.finnhubApiKey) return [];

    const response = await fetchJson(buildUrl("https://finnhub.io/api/v1/news", {
      category,
      token: config.news.finnhubApiKey
    }), { timeoutMs: 2500 });

    return (response ?? []).map((item) => ({ ...item, provider: "Finnhub", region: "US", category }));
  };
}

function benzingaFeed(config) {
  return async () => {
    if (!config.news.benzingaApiKey) return [];

    const response = await fetchJson(buildUrl("https://api.benzinga.com/api/v2/news", {
      pageSize: 60,
      displayOutput: "headline"
    }), {
      timeoutMs: 2500,
      headers: {
        Authorization: `token ${config.news.benzingaApiKey}`,
        Accept: "application/json"
      }
    });

    return (response ?? []).map((item) => ({
      ...item,
      provider: "Benzinga",
      region: "US",
      source: item.source ?? item.author ?? "Benzinga",
      publishedAt: item.publishedAt ?? item.created ?? item.updated,
      originalUrl: item.originalUrl ?? item.url
    }));
  };
}

async function translateHeadline(config, text) {
  const response = await fetchJson("https://openapi.naver.com/v1/papago/n2mt", {
    method: "POST",
    timeoutMs: 3000,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Naver-Client-Id": config.news.papagoClientId,
      "X-Naver-Client-Secret": config.news.papagoClientSecret
    },
    body: new URLSearchParams({ source: "en", target: "ko", text })
  });

  return response?.message?.result?.translatedText;
}

async function translateUsHeadlines(config, items) {
  if (!config.news.papagoClientId || !config.news.papagoClientSecret) return items;

  const translated = await Promise.allSettled(items.map(async (item) => {
    if (item.region !== "US" || /[가-힣]/.test(item.text)) return item;

    const translatedText = await translateHeadline(config, item.text);

    return translatedText ? { ...item, originalText: item.text, text: translatedText } : item;
  }));

  return translated.map((result, index) => result.status === "fulfilled" ? result.value : items[index]);
}

// Without a cap one busy region or label crowds out everything else.
function balanceByRegion(items) {
  const sorted = [...items].sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));

  return [
    ...sorted.filter((item) => item.region === "KR").slice(0, 45),
    ...sorted.filter((item) => item.region === "US").slice(0, 55),
    ...sorted.filter((item) => item.region === "GLOBAL").slice(0, 15)
  ].sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));
}

function limitDominantLabels(items) {
  const counts = new Map();

  return [...items]
    .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))
    .filter((item) => {
      const key = `${item.region}:${item.label}`;
      const nextCount = (counts.get(key) ?? 0) + 1;
      const limit = item.label === "헤드라인" || item.label === "general" ? 10 : 16;

      if (nextCount > limit) return false;

      counts.set(key, nextCount);

      return true;
    });
}

async function recordHeadlines(headlineIds) {
  const current = await state.read();

  if (current.seenHeadlineIds.length === 0) {
    current.seenHeadlineIds = headlineIds.slice(0, 500);
    await state.save(current);

    return new Set();
  }

  const seen = new Set(current.seenHeadlineIds);
  const newHeadlineIds = new Set(headlineIds.filter((headlineId) => !seen.has(headlineId)));

  current.seenHeadlineIds = [...new Set([...headlineIds, ...current.seenHeadlineIds])].slice(0, 500);
  await state.save(current);

  return newHeadlineIds;
}

async function recordHeadlineEvents(events) {
  if (events.length === 0) return;

  const current = await state.read();
  const existingIds = new Set(current.events.map((event) => event.id));

  current.events = [...events.filter((event) => !existingIds.has(event.id)), ...current.events].slice(0, 300);
  await state.save(current);
}

export async function readNewsHeadlineEvents() {
  return (await state.read()).events;
}

const maximumEarnings = 90;
const maximumEarningsPerDay = 6;

async function loadEarningsCalendar(config) {
  if (!config.news.finnhubApiKey) return [];

  const from = todaySeoulDate();
  const response = await fetchJson(buildUrl("https://finnhub.io/api/v1/calendar/earnings", {
    from,
    to: addDays(from, 21),
    token: config.news.finnhubApiKey
  }), { timeoutMs: 3000 });

  // Finnhub answers newest date first. Slicing that took the far end of the
  // window and threw away everything near — on 2026-08-19 the calendar showed
  // nothing until 09-07 while 72 companies reported that same day.
  //
  // Sorted forward, and then thinned, because the raw list is not a calendar
  // anybody can read: 495 rows over three weeks, 72 of them on one date. The
  // ones kept are the largest by expected revenue, which is the closest thing
  // the feed carries to "a name that moves the tape".
  const ordered = [...(response?.earningsCalendar ?? [])].sort((left, right) =>
    String(left.date).localeCompare(String(right.date))
      || (right.revenueEstimate ?? -1) - (left.revenueEstimate ?? -1));
  const perDay = new Map();

  return ordered
    .filter((item) => {
      const seen = perDay.get(item.date) ?? 0;

      if (seen >= maximumEarningsPerDay) return false;

      perDay.set(item.date, seen + 1);

      return true;
    })
    .flatMap((item) => {
      if (!item.date || !item.symbol) return [];

      return [{
        id: `finnhub-earnings-${item.symbol}-${item.date}`,
        date: item.date,
        day: dayLabel(item.date),
        type: "실적",
        title: `${item.symbol} 실적 발표`,
        market: "미국",
        check: "미국 현지일과 한국 확인 시간을 분리해 EPS·매출 컨센서스와 시간외 반응 확인",
        detail: [
          item.year && item.quarter ? `${item.year} Q${item.quarter}` : null,
          item.hour ? `발표 ${item.hour}` : null,
          typeof item.epsEstimate === "number" ? `EPS 예상 ${item.epsEstimate}` : null,
          typeof item.revenueEstimate === "number" ? `매출 예상 ${Math.round(item.revenueEstimate).toLocaleString("ko-KR")}` : null
        ].filter(Boolean).join(" · ") || "발표 후 지수선물, 업종 ETF, 관련 주도주 반응을 확인합니다.",
        source: "Finnhub",
        originalUrl: `https://www.nasdaq.com/market-activity/stocks/${item.symbol.toLowerCase()}/earnings`
      }];
    })
    .slice(0, maximumEarnings);
}

function leaderSearchName(leader) {
  // The comma is part of the suffix. "Moderna, Inc." was becoming "Moderna,"
  // and then never matching a headline, because headlines write "Moderna and
  // Merck", not "Moderna,". Every US name in this shape was affected.
  return leader.name.replace(/[,\s]+(Inc\.?|Corporation|Corp\.?|Ltd\.?|PLC|Co\.?)$/i, "").replace(/[,\s]+$/, "").trim();
}

function leaderCompanySearchName(leader) {
  return usCompanySearchNames[leader.symbol.toUpperCase()] ?? leaderSearchName(leader);
}

function leaderTheme(leader) {
  const theme = leader.theme ?? classifyTheme(leader.symbol, leader.name);

  return theme && theme !== "미분류" && theme !== "ETF" ? theme : undefined;
}

function uniqueBy(items, keyOf) {
  const seen = new Set();

  return items.filter((item) => {
    const key = keyOf(item);

    if (!key || seen.has(key)) return false;

    seen.add(key);

    return true;
  });
}

// Word boundaries, because the things being looked for are short enough to
// live inside ordinary words: the ticker MRNA inside "mRNA", a one-word name
// like Gap inside "the gap between". Tickers are matched case-sensitively for
// the same reason - lowercased, MRNA is the molecule, and a Tempus AI story
// about an mRNA melanoma trial was being tagged as Moderna and shown on
// Moderna's row. Names stay case-insensitive; headlines are inconsistent
// about those.
function textIncludesTerm(text, term, { matchCase = false } = {}) {
  if (/^\d+$/.test(term)) return text.includes(term);
  /*
   * 한글 이름은 **낱말 경계를 봐야 합니다.**
   *
   * `text.includes(term)`이었고 주석은 "Korean has no boundaries to find"라고
   * 적혀 있었는데, 경계가 없는 게 아니라 찾기 어려운 것뿐입니다. 짧은 이름은
   * 언제나 더 긴 낱말의 부분 문자열이라 -- 2026-09-03에 신스틸이 상한가로 후보에
   * 올랐고 거기 붙은 기사가 "신서형, '재벌X형사2' 출연...'신스틸러' 기대되는
   * 드라마 데뷔"였습니다. 배우 기사가 철강주의 재료로 화면에 올라왔습니다.
   *
   * 같은 파일의 `nameAppears`가 이미 그 판단을 합니다(앞 글자가 한글이면 더 긴
   * 낱말의 꼬리, 뒷 글자는 조사만 허용). 전 종목 태깅 경로는 그걸 쓰는데 주도주
   * 경로만 안 쓰고 있었습니다. **같은 질문에 규칙이 두 벌이면 한쪽만 고쳐집니다.**
   */
  /*
   * 알파벳 이름도 같은 함수로 보냅니다. 여기 정규식은 앞뒤가 영숫자가 아니기만
   * 하면 통과시켜서 `SK하닉`의 SK가 지주사 SK로 붙었습니다 -- 한글은 영숫자가
   * 아니니까요. `nameAppears`는 한글 경계까지 같이 봅니다.
   *
   * 대소문자는 여기서만 정합니다. 이름은 헤드라인이 제각각이라 무시하고, 티커는
   * matchCase로 지킵니다.
   */
  return matchCase ? nameAppears(text, term) : nameAppears(text.toLowerCase(), term.toLowerCase());
}

export function attachLeaderNewsTags(headlines, leaders) {
  const candidates = leaders
    .map((leader) => ({
      companyName: leaderCompanySearchName(leader),
      market: leader.market,
      name: leaderSearchName(leader),
      symbol: leader.symbol,
      theme: leaderTheme(leader)
    }))
    .filter((leader) => leader.name || leader.symbol);

  return headlines.map((headline) => {
    /*
     * 종목 매칭도 기사 본문만 봅니다. source를 넣었더니 네이버 API Hub 기사는 전부
     * source가 "NAVER"라 별칭 NAVER → 035420에 걸렸고, 2026-09-15 하루에 "[美증시
     * 특징주] 퀄컴 급등"류 미국 시황 10건이 네이버 특징주로 텔레그램에 나갔습니다.
     * 발행처는 기사가 누구 얘기인지 말하지 않습니다 -- 아래 테마 매칭이 같은 이유로
     * source를 이미 빼고 있었습니다.
     */
    const text = `${headline.label} ${headline.text} ${headline.originalText ?? ""}`;
    // The theme match reads the story itself — not who published it, and not
    // the label this pipeline assigned upstream. Both produced false matches by
    // substring: a Reuters report on Houthi missiles in Yemen carries the label
    // 조선·방산, which contains 조선, so it came back as a 조선 reason for
    // 한화오션. Reading a theme out of our own coarse bucket is inferring from
    // an inference, and 조선일보 in the source field is the same error with a
    // publisher's name.
    const storyText = `${headline.text} ${headline.originalText ?? ""}`;
    const relatedSymbols = uniqueBy(
      candidates
        .filter((leader) => headline.region === leader.market
          && ((leader.name && textIncludesTerm(text, leader.name))
            || (leader.companyName && textIncludesTerm(text, leader.companyName))
            || textIncludesTerm(text, leader.symbol, { matchCase: true })))
        .map((leader) => leader.symbol),
      (symbol) => symbol
    ).slice(0, 4);
    const relatedThemes = uniqueBy(
      candidates.filter((leader) => leader.theme && storyText.includes(leader.theme)).map((leader) => leader.theme),
      (theme) => theme
    ).slice(0, 4);

    if (relatedSymbols.length === 0 && relatedThemes.length === 0) return headline;

    return {
      ...headline,
      ...(relatedSymbols.length > 0 ? { relatedSymbols } : {}),
      ...(relatedThemes.length > 0 ? { relatedThemes } : {})
    };
  });
}

/*
 * 한 종목의 뉴스를 **티커로** 직접 받아옵니다.
 *
 * 이름으로 검색하는 것과 다릅니다. 2026-08-28 FNGR이 프리마켓에서 +198%를
 * 갔는데 우리 뉴스에는 한 건도 없었습니다. 이유는 두 겹입니다 -- 발표가
 * GlobeNewswire로 나갔고 우리가 그걸 안 봤고, 봤더라도 FNGR은 거래대금 주도주가
 * 아니라 종목별 검색 대상에도 없었습니다.
 *
 * 야후의 종목 피드는 티커로 물어보므로 회사 이름을 몰라도 되고, 이름이 흔한
 * 낱말이어도 엉뚱한 기사가 안 섞입니다. 소형주에는 이게 유일하게 닿는 길입니다.
 */
function usSymbolFeed(symbol) {
  return async () => {
    const xml = await fetchText(
      `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(symbol)}&region=US&lang=en-US`,
      { timeoutMs: 4000, headers: { "User-Agent": "Mozilla/5.0" } }
    );

    return {
      items: [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)]
        .slice(0, 8)
        .map((match) => ({
          category: symbol,
          description: firstXmlValue(match[1], "description")?.replace(/<[^>]+>/g, " ").trim(),
          label: "종목 뉴스",
          originalUrl: firstXmlValue(match[1], "link"),
          provider: "Yahoo Finance",
          pubDate: firstXmlValue(match[1], "pubDate"),
          region: "US",
          // 이 피드로 온 기사는 그 종목의 기사입니다. 본문에서 티커를 다시
          // 찾을 필요가 없으므로 여기서 바로 붙입니다.
          relatedSymbols: [symbol],
          source: "Yahoo Finance",
          title: firstXmlValue(match[1], "title")?.replace(/<[^>]+>/g, "").trim()
        }))
        .filter((item) => item.title)
    };
  };
}
export async function loadLeaderNewsHeadlines(config, leaders) {
  // Taken per market, not off the front of the combined list. The domestic
  // leaders arrive first and there are sixty of them, so slicing the whole list
  // spent every query on KR and left US company news out of the feed entirely.
  // 국내 12개로 늘렸습니다. 앞쪽에 종가배팅·짝꿍 후보가 오므로, 8이면 그날 실제로
  // 판단이 필요한 종목이 잘려 나갑니다.
  const leadersFor = (market) => leaders.filter((leader) => leader.market === market).slice(0, market === "KR" ? 12 : 6);
  const leaderQueries = uniqueBy(
    [...leadersFor("KR"), ...leadersFor("US")].map((leader) => (leader.market === "KR"
      ? { query: `${leaderSearchName(leader)} 주식`, region: "KR", language: "ko", label: "종목 뉴스" }
      : { query: `${leaderCompanySearchName(leader)} stock news`, region: "US", language: "en", label: "종목 뉴스" })),
    (item) => `${item.region}:${item.query}`
  ).slice(0, 18);
  const themeQueries = uniqueBy(
    leaders.flatMap((leader) => {
      const theme = leaderTheme(leader);

      if (!theme) return [];

      const terms = themeSearchTerms[theme];

      return [{
        query: leader.market === "KR" ? terms?.ko ?? `${theme} 주식` : terms?.en ?? `${theme} stocks`,
        region: leader.market,
        language: leader.market === "KR" ? "ko" : "en",
        label: `${theme} 테마`
      }];
    }),
    (item) => `${item.region}:${item.query}`
  ).slice(0, 4);
  /*
   * 미국 종목은 티커 피드로 한 번 더 훑습니다.
   *
   * 이름 검색과 겹치는 것 같지만 겹치지 않습니다 -- 이름 검색은 상위 6개까지만
   * 가고 소형주 이름은 검색에 잘 안 걸립니다. 티커 피드는 값싸고 정확하므로
   * 오늘 움직인 미국 종목 전부에 겁니다.
   */
  const usSymbols = uniqueBy(
    leaders.filter((leader) => leader.market === "US" && leader.symbol),
    (leader) => leader.symbol
  ).slice(0, 12).map((leader) => leader.symbol);
  const loaders = [
    ...[...leaderQueries, ...themeQueries].map((item) =>
      googleNewsRssFeed(item.query, { region: item.region, language: item.language, label: item.label })),
    ...usSymbols.map(usSymbolFeed)
  ];
  const listed = await loadListedNames(config);
  const headlines = dedupeNews((await settleFeeds(loaders))
    .filter((item) => isMarketRelevant(item, listed))
    // 화면이 쓰던 30건이었습니다. 이제 이 목록은 저장까지 가고, 종목별 피드
    // 열두 개가 여기서 자리를 다툽니다 -- 좁게 두면 정작 급등주 기사가 주도주
    // 기사에 밀려 잘립니다. 화면은 뒤에서 따로 자르므로 여기서 아낄 이유가 없습니다.
    .map((item) => ({ ...item, label: themeLabelFor(item, listed) }))).slice(0, 150);
  const tagged = attachLeaderNewsTags(headlines, leaders);
  const newHeadlineIds = await recordHeadlines(tagged.map((item) => item.id));

  return tagged.map((item) => ({ ...item, isNew: newHeadlineIds.has(item.id) }));
}

/** Today's moving themes, and never a failure that costs the whole news pull. */
async function activeThemeQueries(config) {
  try {
    return await loadActiveThemes(config, sessionDate("KR"), { limit: activeThemeQueryLimit });
  } catch (error) {
    console.warn("active theme queries unavailable", error instanceof Error ? error.message : error);

    return [];
  }
}

export async function loadNewsHeadlines(config) {
  return readThroughCache("news:headlines", cacheTtlMs, async () => {
    const loaders = [];

    if (config.news.feedUrl) {
      loaders.push(() => fetchJson(config.news.feedUrl, { timeoutMs: 2500 }));
    }

    naverQueries.forEach((query) => loaders.push(naverApiHubFeed(config, query)));
    naverQueries.forEach((query) => loaders.push(naverDevelopersFeed(config, query)));
    koreanRssQueries.forEach((query) => loaders.push(googleNewsRssFeed(query)));
    koreanPressFeeds.forEach((feed) => loaders.push(koreanPressFeed(feed)));
    usPressFeeds.forEach((feed) => loaders.push(usRssFeed(feed)));
    usMediaFeeds.forEach((feed) => loaders.push(usRssFeed(feed)));

    // The fixed queries above name eighteen themes because somebody thought of
    // them. These are the themes carrying money today, whatever they are, so
    // 탈모 치료 and 페라이트 get searched on the day they run rather than never.
    // The Google feed only: Naver's search has a quota and the fixed list
    // already spends it.
    for (const { theme } of await activeThemeQueries(config)) {
      const terms = themeSearchTerms[theme];

      loaders.push(googleNewsRssFeed(terms?.ko ?? themeQueryTerm(theme), { label: `${theme} 테마` }));
    }

    if (Date.now() - lastNewsApiAt >= newsApiIntervalMs) {
      lastNewsApiAt = Date.now();
      newsApiQueries.forEach((query) => loaders.push(newsApiFeed(config, query, { language: "en", region: "US" })));
    }

    loaders.push(finnhubFeed(config, "general"));
    loaders.push(finnhubFeed(config, "forex"));
    loaders.push(benzingaFeed(config));

    const listed = await loadListedNames(config);
    const relevant = (await settleFeeds(loaders))
      .filter((item) => isMarketRelevant(item, listed))
      .map((item) => ({ ...item, label: themeLabelFor(item, listed) }));
    /*
     * 모으는 것과 보여주는 것을 나눕니다.
     *
     * 여태 수집기는 화면에 그릴 목록을 그대로 저장했습니다. 그 목록은 국내 45건,
     * 라벨당 10~16건으로 잘려 있습니다 -- 화면이 읽을 만하려고 있는 한도인데,
     * 저장까지 같은 것을 쓰는 바람에 **표시 한도가 곧 수집 한도**였습니다.
     * 소스를 아무리 늘려도 45건에서 잘리므로 늘린 만큼이 버려집니다.
     *
     * corpus는 안 자릅니다. 화면은 예전 그대로입니다.
     */
    const corpus = dedupeNews(relevant);
    const headlineFlow = await translateUsHeadlines(config, balanceByRegion(limitDominantLabels(corpus)));
    const newHeadlineIds = await recordHeadlines(headlineFlow.map((item) => item.id));
    const detectedAt = new Date().toISOString();
    const withState = headlineFlow.map((item) => ({ ...item, isNew: newHeadlineIds.has(item.id) }));

    await recordHeadlineEvents(withState.filter((item) => item.isNew).map((item) => ({
      id: item.id,
      source: item.source,
      label: item.label,
      text: item.text,
      publishedAt: item.publishedAt,
      originalUrl: item.originalUrl,
      detectedAt
    })));

    const calendarItems = await loadEarningsCalendar(config).catch(() => []);

    return {
      ...(withState.length > 0 ? { headlineFlow: withState } : {}),
      ...(corpus.length > 0 ? { newsCorpus: corpus } : {}),
      ...(calendarItems.length > 0 ? { calendarItems } : {})
    };
  });
}

const hangulChar = (ch) => ch !== undefined && /[가-힣]/.test(ch);
const latinChar = (ch) => ch !== undefined && /[A-Za-z0-9]/.test(ch);
const alphabetChar = (ch) => ch !== undefined && /[A-Za-z]/.test(ch);

// 회사명 뒤에 붙을 수 있는 조사. 이게 아닌 한글이 이어지면 다른 단어입니다 --
// 태양광의 `태양`, 디스플레이의 `레이`, 하이닉스의 `이닉스`가 전부 그렇게 걸립니다.
const koreanParticles = new Set([
  "가", "는", "은", "이", "을", "를", "의", "에", "와", "과",
  "도", "만", "로", "으", "나", "보", "부", "까", "선", "주"
]);

/**
 * 이 이름이 **낱말로서** 등장하는가.
 *
 * 앞 글자가 한글이면 더 긴 낱말의 꼬리입니다. 뒤 글자는 조사면 괜찮고 그 밖의
 * 한글이면 다른 낱말입니다. 알파벳 이름은 앞뒤가 영숫자가 아니어야 합니다 --
 * 이걸 빼면 CEG 안의 EG가 걸립니다.
 */
function nameAppears(text, name) {
  const isLatin = /^[A-Za-z0-9.&\- ]+$/.test(name);
  const hasHangul = /[가-힣]/.test(name);

  for (let from = 0;;) {
    const at = text.indexOf(name, from);

    if (at < 0) return false;

    const before = text[at - 1];
    const after = text[at + name.length];
    // 한글 경계는 알파벳 이름에도 걸립니다. 빼면 `SK하닉`의 SK가 지주사 SK로
    // 붙습니다 -- 기사는 SK하이닉스 얘기인데 다른 종목에 태그가 갑니다.
    const koreanClear = !hangulChar(before) && (!hangulChar(after) || koreanParticles.has(after));
    const latinClear = !isLatin || (!latinChar(before) && !latinChar(after));
    /*
     * 한글 이름 옆에 붙은 **알파벳**도 경계입니다.
     *
     * 위 두 줄이 못 보던 자리입니다. `원익` 뒤의 `I`는 한글이 아니라 koreanClear를
     * 통과하고, `원익`은 라틴 이름이 아니라 latinClear도 통과합니다. 그래서
     * 2026-09-04에 "원익IPS, 임시주총서 사외이사 선임" 기사가 종목 `원익`에
     * 붙었습니다 -- 원익은 그날 상한가 근접이었고, 화면에는 그 기사가 이유로
     * 올라왔습니다. `신스틸`/`신스틸러`와 같은 종류이고 방향만 다릅니다.
     *
     * 숫자는 허용합니다. `삼성전자3분기`의 3까지 막으면 멀쩡한 태그가 빠집니다.
     */
    const alphabetClear = !hasHangul || (!alphabetChar(before) && !alphabetChar(after));

    if (koreanClear && latinClear && alphabetClear) return true;

    from = at + 1;
  }
}

/**
 * 기사 본문에서 전 종목 이름을 찾아 붙입니다.
 *
 * `attachLeaderNewsTags`가 못 채우는 자리를 메웁니다. 그쪽은 주도주만 상대하고
 * 미국 종목의 별칭까지 보지만, 순위권 밖 종목은 손도 못 댑니다.
 *
 * **제목과 본문만 읽습니다.** 발행처(`source`)와 우리가 붙인 라벨은 안 봅니다 --
 * 조선일보가 실은 기사가 `조선`으로 잡혀 한화오션의 이유로 뜬 적이 있고, 검색어를
 * 근거로 삼으면 검색어가 자기가 데려온 기사를 보증하는 순환이 됩니다.
 *
 * 이미 붙은 종목은 건드리지 않고 모자란 자리만 채웁니다.
 */
/*
 * 미국 기사에 종목 붙이기 -- **티커로 붙입니다, 회사 이름이 아니라.**
 *
 * 국내는 이름으로 붙일 수 있습니다. 한글 회사명은 일상어와 잘 안 겹치니까요.
 * 영어는 안 됩니다. Apple, Target, Gap, Ford, Visa, Block, Match는 전부 상장사
 * 이름이면서 흔한 낱말입니다. 이름으로 붙이면 기사 절반에 엉뚱한 종목이 붙습니다.
 *
 * 대신 미국에는 국내에 없는 관행이 있습니다 -- 보도자료가 회사를 처음 언급할 때
 * 반드시 거래소와 티커를 괄호에 적습니다. FNGR의 8월 27일 자료도 정확히
 * "FingerMotion, Inc. (Nasdaq: FNGR)"였습니다. 이건 오탐이 거의 없습니다.
 *
 * 캐시태그($FNGR)도 같이 봅니다. 상장 티커에 있는 것만 통과시키므로 $10 같은
 * 것은 걸리지 않습니다.
 */
const exchangeTicker = /\((?:Nasdaq|NASDAQ|NYSE(?:\s+American|\s+Arca)?|NYSEAMERICAN|AMEX|OTCQB|OTCQX|OTC\s+Markets|OTC|CSE|TSX(?:V)?)\s*[:\s]\s*([A-Z][A-Z.\-]{0,6})\s*\)/g;
const cashTag = /\$([A-Z]{1,5})/g;

export function attachUsUniverseTags(headlines, tickers, { limit = 4 } = {}) {
  if (tickers.size === 0) return headlines;

  return headlines.map((headline) => {
    if (headline.region !== "US") return headline;

    const already = headline.relatedSymbols ?? [];

    if (already.length >= limit) return headline;

    // 제목만으로는 부족합니다. 티커는 본문 첫 문단에 있습니다.
    const text = `${headline.text ?? ""} ${headline.raw?.description ?? ""}`;
    const found = [];

    for (const pattern of [exchangeTicker, cashTag]) {
      pattern.lastIndex = 0;

      for (const match of text.matchAll(pattern)) {
        const symbol = match[1];

        if (!tickers.has(symbol)) continue;
        if (already.includes(symbol) || found.includes(symbol)) continue;

        found.push(symbol);

        if (already.length + found.length >= limit) break;
      }
    }

    return found.length > 0 ? { ...headline, relatedSymbols: [...already, ...found] } : headline;
  });
}
export function attachKrUniverseTags(headlines, nameIndex, { limit = 4 } = {}) {
  if (nameIndex.length === 0) return headlines;

  return headlines.map((headline) => {
    if (headline.region !== "KR") return headline;

    const already = headline.relatedSymbols ?? [];

    if (already.length >= limit) return headline;

    let text = `${headline.text ?? ""} ${headline.originalText ?? ""}`;
    const found = [];
    const matchedNames = new Set();

    for (const entry of nameIndex) {
      if (already.includes(entry.symbol) || found.includes(entry.symbol)) continue;
      // 이름이 같은 항목은 함께 걸립니다. 손으로 넣은 별칭이 다른 종목의 상호와
      // 같을 수 있고(기사의 "OCI"는 태양광이면 OCI홀딩스), 앞 항목이 이름을
      // 지운 뒤라 다시 찾으면 놓칩니다. migrations/039에 사례를 적었습니다.
      const hit = matchedNames.has(entry.name)
        // 영문 별칭은 규칙이 다릅니다 -- 뒤에 영문 낱말이 이어지면 다른 회사입니다
        // ("NANO Nuclear"는 나노가 아닙니다). symbol-alias.mjs에 실측을 적었습니다.
        || (entry.isAlias ? aliasAppears(text, entry.name) : nameAppears(text, entry.name));

      if (!hit) continue;

      found.push(entry.symbol);
      matchedNames.add(entry.name);
      // 맞춘 이름은 지웁니다. 안 지우면 삼성전자를 맞춘 자리에서 삼성전기까지
      // 걸릴 여지가 남습니다.
      text = text.split(entry.name).join(" ");

      if (already.length + found.length >= limit) break;
    }

    return found.length > 0 ? { ...headline, relatedSymbols: [...already, ...found] } : headline;
  });
}
