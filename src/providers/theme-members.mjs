/**
 * 테마 알림에 붙이는 종목 줄을 대형·중소형으로 나눠 고릅니다.
 *
 * 거래대금 순으로만 세우면 늘 대형주가 자리를 다 차지합니다. 12/04 종가 기준 냉각시스템 테마
 * 6자리가 한화에어로스페이스·LG전자·SK·SK이노베이션·GS·S-Oil로 전부 대형이었고(삼성 냉각업체
 * 인수 주말), 한중엔시에스·GST·유니셈 같은 중소형은 빠졌습니다. ESS도 6자리가 전부 대형이었습니다.
 * 사용자(12/07): "중형 소형주들도 포함이야."
 *
 * 경계는 시총 1조 -- 손절 규칙(대형 −2%, 중소형 −3%)과 같은 선입니다. 각 칸 안에서는 거래대금
 * 순이고, 한쪽이 모자라면 다른 쪽으로 자리를 채웁니다.
 */

export const largeCapWon = 1_000_000_000_000;

export function pickThemeMembers(rows, { large = 2, total = 6 } = {}) {
  const byTurnover = [...rows].sort((a, b) => (Number(b.turnover) || 0) - (Number(a.turnover) || 0));
  const isLarge = (row) => Number(row.market_cap) >= largeCapWon;
  const big = byTurnover.filter(isLarge);
  const small = byTurnover.filter((row) => !isLarge(row));
  const bigTake = Math.min(big.length, Math.max(large, total - small.length));
  const picked = [...big.slice(0, bigTake), ...small.slice(0, total - bigTake)];

  return picked.map((row) => ({ ...row, size: isLarge(row) ? "대형" : "중소형" }));
}

const move = (row) => `${row.name} ${row.change_rate >= 0 ? "+" : ""}${Number(row.change_rate).toFixed(1)}%`;

/** "대형 A +1.0% · B −2.0% / 중소형 C +5.0% · D +3.1%" */
export function themeMembersLine(members) {
  const parts = ["대형", "중소형"]
    .map((size) => [size, members.filter((row) => row.size === size)])
    .filter(([, rows]) => rows.length)
    .map(([size, rows]) => `${size} ${rows.map(move).join(" · ")}`);

  return parts.join(" / ");
}
