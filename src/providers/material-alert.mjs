import { collectCandidates, tradableUniverse } from "./overnight-collect.mjs";
import { isOwnershipHeadline } from "./overnight-classify.mjs";
import { query } from "../db/client.mjs";
import { rankPicks, tierOf } from "./overnight-rank.mjs";
import { materialPhase } from "./overnight-gate.mjs";
import { isKrMarketOpen } from "./kis.mjs";
import { loadListedRelatives } from "./ownership-links.mjs";
import { seoulMinuteNow, sessionDate as krSessionDate } from "./market-session.mjs";
import { attachThemeSpread, spreadLine } from "./theme-spread.mjs";
import { sendTelegram, telegramConfigured } from "./telegram.mjs";
import { sessionsAsOf, upcomingWindow } from "./overnight-window.mjs";

/**
 * 장이 닫혀 있는 동안 나온 재료를 계속 지켜보다가, 새로 잡힌 것만 보냅니다.
 *
 * 하루 한 번 몰아 보내지 않는 이유는 재료가 하루 한 번 나오지 않기 때문입니다.
 * 15:40에 장이 끝나면 애프터마켓(NXT)이 20:00까지 열려 있고, 공시는 20:10까지
 * 들어오며, 뉴스는 밤새 나옵니다. 아침 프리마켓까지도 새 기사가 붙습니다. 몰아
 * 보내면 그 사이에 살 수 있었던 자리를 전부 지나칩니다.
 *
 * **같은 종목을 두 번 보내지 않는 것은 표식이 아니라 저장이 합니다.**
 * kr_signal_outcomes의 (kind, session_date, symbol) 유일 제약에 걸려 두 번째
 * INSERT가 0행을 돌려주고, 우리는 실제로 들어간 행만 보냅니다. 채점하려고 어차피
 * 남기는 것이라 중복 방지용 상태를 따로 두면 둘이 어긋날 자리만 늘어납니다.
 */

const alertIntervalMs = 5 * 60_000;

/*
 * 켜자마자 보내지 않습니다.
 *
 * 콜드 부팅 직후에는 껐던 동안의 뉴스가 아직 안 들어와 있습니다 -- start-collector가
 * 백엔드를 띄운 **뒤에** backfill-news.mjs를 부르고, 그것이 이틀치를 받아오는 데
 * 몇 분이 걸립니다. 그 전에 훑으면 얇은 corpus로 후보를 정해 놓고, 정작 주말에 나온
 * 재료는 "이미 보낸 세션"이 되어 영영 안 갑니다. 첫 판정을 한 간격 미룹니다.
 */
let lastRunAt = Date.now();
let running = false;

export function materialAlertDue(now = Date.now()) {
  return now - lastRunAt >= alertIntervalMs;
}

export async function notifyNewMaterial(config, { url } = {}) {
  if (running || !telegramConfigured(config)) return 0;

  running = true;
  lastRunAt = Date.now();

  try {
    const sessions = await sessionsAsOf(config);
    const window = upcomingWindow(sessions);
    const candidates = await collectCandidates(config, window);
    const universe = await tradableUniverse(config, window.previous, minTurnoverWithFiling);
    const picks = rankPicks(candidates, universe)
      // 소유권 변동 기사는 공시처럼 1억 바닥(12/04): 1억~10억 12건이 시가 상회 75%, 1억 미만은 21%.
      .filter((pick) => pick.good.length > 0 || pick.listing.turnover >= minTurnover
        || (pick.material.some((article) => isOwnershipHeadline(article.headline)) && pick.listing.turnover >= minTurnoverWithFiling));
    /*
     * 휴장일엔 시계가 09:00~15:40을 가리켜도 장중이 아닙니다. 2026-09-13(일) 10:51에
     * "[장중 재료]" 7종목이 나갔습니다 -- 내용은 맞았고(저녁에 같은 종목이 다음 장
     * 후보로 다시 갔음) 사용자도 휴장일 알림을 원합니다: 월요일 진입을 미리 볼 수
     * 있으니까요. 그래서 막지 않고 **이름만** 바로잡습니다. 휴장일에 나온 재료는
     * 전부 다음 장을 겨냥한 것이라 overnight이고, 그쪽 기록(overnight_material)과
     * 창(직전 거래일 15:40~)으로 들어가야 채점도 같은 표본에 붙습니다.
     */
    const phase = (await isKrMarketOpen(config)) ? materialPhase() : "overnight";
    /*
     * 장중 재료는 **오늘** 장에 붙입니다.
     *
     * 창의 previous는 "직전에 끝난 장"이라 장중에는 어제입니다. 2026-11-11에 보니
     * 장중 재료가 전부 어제 날짜로 들어가 있었고(10/27~ 11일치 450건), 채점이 "어제
     * 종가 → 오늘 시가", 곧 **뉴스가 나오기 전의 갭**을 재고 있었습니다(금호건설
     * 11:37 공급계약을 09:00 시가로 채점). 오늘 날짜로 두면 nightly-review가
     * detected_at 뒤 분봉으로 장중 흐름을, 다음 장 시가로 종가배팅 성적을 잽니다.
     */
    const day = phase === "intraday" ? krSessionDate("KR") : window.previous;
    const fresh = await unsent(config, day, phase, picks);

    if (!fresh.length) return 0;

    /*
     * 지분으로 이어진 상장사를 같이 적습니다.
     *
     * 2026-09-13(일) 20:23에 위메이드가 B등급 다음 장 후보로 갔습니다 -- 킹넷 4000억.
     * 월요일 상한가는 위메이드가 아니라 36.83% 자회사 **위메이드맥스**였고, 그 이름은
     * 알림 어디에도 없었습니다. 재료는 모회사에 붙고 값은 작은 쪽에서 터지는 일이
     * 흔한데, 그 연결은 DART 지분 그래프가 이미 갖고 있습니다.
     *
     * 후보로 올리지는 않고 **줄만 붙입니다.** 지주사 하나에 상장 자회사가 여섯이면
     * 후보가 여섯 배가 되고, 그중 무엇이 움직일지는 재 본 적이 없습니다. 이름과
     * 지분율, 어제 거래대금을 적어 두면 판단은 받는 쪽이 합니다.
     */
    const relatives = await loadListedRelatives(config, fresh.map((pick) => pick.symbol));

    for (const pick of fresh) {
      pick.relatives = (relatives.get(pick.symbol) ?? [])
        .map((relative) => ({ ...relative, listing: universe.get(relative.symbol) }))
        .slice(0, 3);
    }

    /*
     * 저녁 시세를 같이 적습니다.
     *
     * 2026-09-15 미투온: 종가 −4.98%로 끝난 뒤 15:57 카카오게임즈 인수 공시가 나왔고,
     * KRX 애프터마켓에서 17:07 +26.9%(종가 대비 +33%)까지 갔습니다. "다음 장 후보"의
     * 값은 익일 시가 갭인데, 애프터마켓(9/14~)이 그 갭을 저녁에 먹습니다. 종가만 적힌
     * 알림은 이미 지나간 자리를 새 자리처럼 보여 줍니다. KRX(J)와 NXT 둘 다 적습니다 --
     * 최선집행으로 어느 책에서 체결됐는지가 종목마다 다릅니다.
     */
    const after = await loadAfterMarket(config, fresh.map((pick) => pick.symbol));

    // 기사가 가리키는 테마의 다른 종목(11/26 스페이스X → 한화시스템만 뜨고 스피어·나라스페이스는 없었음).
    await attachThemeSpread(config, fresh, window.previous).catch(() => fresh);

    for (const pick of fresh) pick.after = after.get(pick.symbol) ?? null;

    /*
     * **보낸 뒤에 기록합니다.**
     *
     * 처음엔 기록이 먼저였습니다 -- 유일 제약이 중복을 걸러 주니 INSERT가 들어간
     * 것만 보내면 된다는 계산이었는데, 발송이 실패하면 이미 기록된 채라 다음
     * 틱에 "이미 보낸 것"으로 건너뜁니다. 텔레그램이 한 번 삐끗하면 그 후보는
     * 영영 안 갑니다. 같은 프로세스 안의 중복은 running 플래그가 막으므로 순서를
     * 바꿔도 두 번 가지 않습니다.
     */
    const sent = await sendTelegram(config, { text: message(fresh, window, phase, url) });

    if (!sent) return 0;

    for (const pick of fresh) await record(config, day, phase, pick);

    console.log(`알림: 재료 · ${fresh.map((pick) => pick.listing.name).join(", ")}`);

    return fresh.length;
  } catch (error) {
    console.warn("material alert failed", error instanceof Error ? error.message : error);

    return 0;
  } finally {
    running = false;
  }
}

// 거래대금 바닥. 판단 조건이 아니라 모집단 조건입니다 -- 이보다 얇으면 주문이
// 나가지 않습니다. [[leader-pool-filters]]
const minTurnover = 1_000_000_000;

/*
 * 호재 공시가 붙은 종목은 바닥을 1억까지 내립니다.
 *
 * 2026-09-11(금) 인피니트헬스케어가 거래대금 2억에 16:19 공정공시로 654억 배당
 * (시총의 31%)을 알렸고, 월요일 시가 상한가였습니다. 공시는 갖고 있었는데 10억
 * 바닥에서 걸려 후보 목록에 오르지도 못했습니다. 재료가 **공시**면 얇은 종목이
 * 오히려 더 크게 움직이고, 알림에 거래대금이 같이 찍히므로 얇다는 것은 받는 쪽이
 * 봅니다. 뉴스만 붙은 종목은 그대로 10억입니다 -- 뉴스는 얇은 종목에 붙을수록
 * 홍보성이 늘고, 그쪽은 아직 재 본 적이 없습니다.
 */
const minTurnoverWithFiling = 100_000_000;

/** 아직 기록에 없는 것만. 기록은 보낸 뒤에 하므로 "기록 없음"이 곧 "안 보냈음"입니다. */
async function unsent(config, sessionDate, phase, picks) {
  if (!picks.length) return [];

  const { rows } = await query(config, `
    SELECT symbol FROM kr_signal_outcomes
     WHERE kind = $1 AND session_date = $2::date AND symbol = ANY($3)`,
    [`${phase}_material`, sessionDate, picks.map((pick) => pick.symbol)]);
  const seen = new Set(rows.map((row) => row.symbol));

  return picks.filter((pick) => !seen.has(pick.symbol));
}

/*
 * 남깁니다. 유일 제약은 그대로 두어 재시작 직후 같은 것을 두 번 넣지 않게 합니다.
 *
 * kind에 구간을 넣는 것은 나중에 갈라 재기 위해서입니다. 유일 제약이
 * (kind, session_date, symbol)이므로 같은 종목이 장중에 한 번, 마감 뒤에 한 번
 * 잡히면 둘 다 남고 알림도 두 번 갑니다 -- 다른 사건이니 맞습니다.
 */
async function record(config, sessionDate, phase, pick) {
  const evidence = pick.good[0]?.title?.split("·").pop().trim()
    ?? pick.material[0]?.headline
    ?? "";

  // 장중이면 listing은 어제 봉이라 등락도 어제 것입니다. 잡힌 시각의 오늘 등락을 씁니다.
  const entryRate = phase === "intraday"
    ? await liveRate(config, sessionDate, pick.symbol)
    : pick.listing.change_rate;

  const result = await query(config, `
    INSERT INTO kr_signal_outcomes (kind, session_date, symbol, detected_at, tier, theme, entry_rate)
    VALUES ($1, $2::date, $3, now(), $4, $5, $6)
    ON CONFLICT (kind, session_date, symbol) DO NOTHING`,
    [`${phase}_material`, sessionDate, pick.symbol, tierOf(pick), evidence.slice(0, 200), entryRate]);

  return (result.rowCount ?? 0) > 0;
}

/** 그 장의 가장 최근 KRX 등락. 표본이 없으면 null -- 어제 값을 대신 넣지 않습니다. */
async function liveRate(config, day, symbol) {
  const { rows } = await query(config, `
    SELECT change_rate FROM market_price_samples
     WHERE symbol = $1 AND session_date = $2::date AND market = 'KR' AND source LIKE 'kis:krx%'
     ORDER BY observed_at DESC LIMIT 1`, [symbol, day]);

  return rows[0]?.change_rate ?? null;
}

const won = (value) => Number(value ?? 0).toLocaleString("ko-KR");

/** 종목별 마지막 저녁 표본, KRX 애프터(J)와 NXT 애프터 따로. 여섯 시간 안의 것만. */
async function loadAfterMarket(config, symbols) {
  if (!symbols.length) return new Map();

  const { rows } = await query(config, `
    SELECT DISTINCT ON (symbol, source) symbol, source, change_rate::float8, turnover::float8,
           to_char(observed_at AT TIME ZONE 'Asia/Seoul', 'HH24:MI') AS at
      FROM market_price_samples
     WHERE market = 'KR' AND symbol = ANY($1) AND source IN ('kis:after:krx', 'kis:nxt:after')
       AND observed_at >= now() - interval '6 hours'
     ORDER BY symbol, source, observed_at DESC`, [symbols]);
  const bySymbol = new Map();

  for (const row of rows) {
    if (!bySymbol.has(row.symbol)) bySymbol.set(row.symbol, {});
    bySymbol.get(row.symbol)[row.source === "kis:after:krx" ? "krx" : "nxt"] = row;
  }

  return bySymbol;
}

/*
 * 마지막 거래일 마감 뒤에 보낸 재료 후보를 보드 스냅샷에 싣습니다.
 *
 * 18:00·19:30 클라우드 루틴은 정규장 상승률 순위와 DART 공시만 훑어서, 공시 없이
 * 기사로만 나온 재료를 구조적으로 놓칩니다 -- 2026-10-27 빛과전자(정규장 −0.15%,
 * 15:44 美 H사 공급 기사, 애프터 +7%)가 그랬습니다. 우리 수집기는 기사를 종목에
 * 붙여 15:53에 이미 알렸으므로, 루틴은 DB에 닿지 못하는 대신 이 목록을 읽습니다.
 * 애프터 등락은 KIS 값 그대로 전일 종가 기준이고, 종가 대비는 따로 계산해 둡니다.
 */
export async function loadEveningMaterial(config) {
  const sessions = await sessionsAsOf(config);
  const sessionDate = upcomingWindow(sessions).previous;
  const { rows } = await query(config, `
    SELECT o.symbol, u.name, u.market, o.tier, o.theme AS evidence, o.entry_rate::float8 AS close_rate,
           u.turnover::float8, to_char(o.detected_at AT TIME ZONE 'Asia/Seoul', 'HH24:MI') AS detected_at
      FROM kr_signal_outcomes o
      LEFT JOIN kr_daily_universe u ON u.symbol = o.symbol AND u.session_date = o.session_date
     WHERE o.kind = 'overnight_material' AND o.session_date = $1::date
     ORDER BY o.detected_at`, [sessionDate]);
  const after = await loadAfterMarket(config, rows.map((row) => row.symbol));
  const versusClose = (row, rate) => rate === undefined
    ? null
    : Math.round(((1 + rate / 100) / (1 + (row.close_rate ?? 0) / 100) - 1) * 10000) / 100;

  return rows.map((row) => {
    const evening = after.get(row.symbol) ?? {};

    return {
      afterAt: evening.krx?.at ?? evening.nxt?.at ?? null,
      afterKrxRate: evening.krx?.change_rate ?? null,
      afterNxtRate: evening.nxt?.change_rate ?? null,
      afterVersusClose: versusClose(row, evening.krx?.change_rate ?? evening.nxt?.change_rate),
      closeRate: row.close_rate,
      detectedAt: row.detected_at,
      evidence: row.evidence,
      market: row.market,
      name: row.name ?? row.symbol,
      sessionDate,
      symbol: row.symbol,
      tier: row.tier,
      turnover: row.turnover
    };
  });
}

/** 그 세션 당일 15:30~15:59(서울)인가. 시간외종가는 15:40부터지만 그 전에 잡힌 것도 살 수 있습니다. */
function inCloseAuction(sessionDate, now = new Date()) {
  const today = now.toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
  const minute = seoulMinuteNow(now);

  return today === String(sessionDate) && minute >= 15 * 60 + 30 && minute < 16 * 60;
}

/* 종가 대비 저녁 등락. 둘 다 전일 종가 기준 등락률이라 나눠서 잇습니다. */
function afterLine(pick) {
  const after = pick.after;

  if (!after) return null;

  const close = Number(pick.listing.change_rate ?? 0);
  const versusClose = (rate) => ((1 + rate / 100) / (1 + close / 100) - 1) * 100;
  const part = (label, row) => row
    ? `${label} ${row.change_rate >= 0 ? "+" : ""}${row.change_rate.toFixed(1)}% (종가 대비 ${versusClose(row.change_rate) >= 0 ? "+" : ""}${versusClose(row.change_rate).toFixed(1)}%)`
    : null;
  const parts = [part("KRX", after.krx), part("NXT", after.nxt)].filter(Boolean);
  const at = after.krx?.at ?? after.nxt?.at;

  return parts.length ? `  애프터 ${at} ${parts.join(" · ")}` : null;
}

/*
 * 근거를 종목 밑에 같이 적습니다. 종목 코드만 온 알림은 새벽에 받아도 무엇을 보고
 * 고른 것인지 되짚을 수 없고, 되짚을 수 없으면 틀렸을 때 무엇을 고쳐야 하는지도
 * 알 수 없습니다.
 */
function message(picks, window, phase, url) {
  /*
   * 첫 줄에 **어떤 알림인지**를 적습니다.
   *
   * 알림이 여섯 종류라 내용을 읽기 전에 종류부터 알아야 합니다 -- 종가배팅은
   * 오늘 종가에 사는 것이고, 다음 장 후보는 내일 아침에 판단하는 것이고, 둘이
   * 같은 얼굴로 오면 오늘 살 것을 내일로 미루거나 그 반대가 됩니다.
   */
  /*
   * 16:00 전에 나간 마감 뒤 재료는 **오늘 종가로 살 수 있습니다** -- 시간외종가매매
   * (15:40~16:00)가 정규장 종가로 체결됩니다. 2026-10-27 빛과전자가 15:53에
   * "[다음 장 후보]"로 갔고, 사용자는 내일 볼 것으로 읽어 지나쳤습니다(애프터 +7%,
   * 다음날 장중 +17%). 9/14~10/27 실측: 이 창에서 잡힌 B·C 43건의 다음날 시가가
   * 시장 대비 중앙 +0.4~+0.5, 상회 67~79%. 16~20시에 잡힌 C(178건)는 상회 42%라
   * 같은 표시를 붙이지 않습니다.
   */
  const closeAuction = phase === "overnight" && inCloseAuction(window.previous);
  const heading = phase === "intraday"
    ? `[장중 재료] 새 후보 ${picks.length}종목 · 오늘 장중에 나온 재료`
    : closeAuction
      ? `[시간외종가 가능 · 16:00까지] 새 후보 ${picks.length}종목 · 오늘 종가로 살 수 있는 마감 뒤 재료`
      : `[다음 장 후보] 새 후보 ${picks.length}종목 · ${window.previous} 마감 뒤 나온 재료`;
  const lines = [heading, ""];
  const printedThemes = new Set();

  for (const pick of picks) {
    const listing = pick.listing;

    lines.push(
      `[${tierOf(pick)}] ${listing.name} ${pick.symbol} · ${listing.market}`
      + ` ${won(listing.close_price)}원 (${listing.change_rate > 0 ? "+" : ""}${listing.change_rate}%)`
      + ` 거래대금 ${(listing.turnover / 1e8).toFixed(0)}억`
    );

    const evening = afterLine(pick);

    if (evening) lines.push(evening);

    /* 원문 주소를 같이 보냅니다. 제목만으로는 재료의 크기를 알 수 없고 -- 수주
     * 한 건이 300억인지 3,000억인지가 제목에서 빠지는 일이 흔합니다 -- 알림을
     * 받은 자리에서 바로 확인할 수 없으면 결국 다시 검색하게 됩니다. */
    for (const filing of pick.good.slice(0, 2)) {
      lines.push(`  공시 ${filing.title.split("·").pop().trim()}`);

      if (filing.original_url) lines.push(`       ${filing.original_url}`);
    }

    for (const article of pick.material.slice(0, 2)) {
      lines.push(`  뉴스 ${article.headline}`);

      if (article.original_url) lines.push(`       ${article.original_url}`);
    }

    if (pick.sourceCount > 1) lines.push(`  매체 ${pick.sourceCount}곳`);

    /* 제목에 중단·무산 같은 낱말이 있으면 한 줄 답니다. 걸러내지 않는 것은
       표본이 13건뿐이어서입니다(hasReversalWord 참고). 판단은 사람이 합니다. */
    if (pick.reversal) lines.push("  ※ 되돌림 낱말 -- 재료가 취소된 기사일 수 있습니다");

    for (const relative of pick.relatives ?? []) {
      const turnover = relative.listing ? ` · 거래대금 ${(relative.listing.turnover / 1e8).toFixed(0)}억` : "";

      lines.push(`  ${relative.role} ${relative.name} ${relative.symbol} · 지분 ${relative.stake_pct.toFixed(1)}%${turnover}`);
    }

    const spread = spreadLine(pick, printedThemes);

    if (spread) lines.push(spread);

    lines.push("");
  }

  /* 등급이 무엇을 뜻하는지 매번 적습니다. 알림은 한 통만 따로 읽히므로 앞 통에
   * 적어 둔 설명은 없는 것과 같습니다. */
  lines.push("A=호재공시+매체3곳↑ B=호재공시 또는 매체4곳↑ C=재료뉴스");
  lines.push("복기·희석·악재 공시, 직전 상한가는 제외했습니다.");

  /* 장중 구간은 아직 재본 적이 없습니다. 같은 얼굴로 오면 같은 근거가 있는 줄
   * 알게 되므로 알림에 적습니다. */
  if (phase === "intraday") {
    lines.push("※ 장중 재료는 아직 검증 전입니다. 마감 후 재료만 10세션으로 쟀습니다.");
  }

  if (url) lines.push(url);

  return lines.join("\n");
}
