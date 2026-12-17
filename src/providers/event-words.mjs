/*
 * 사건 이름 → 국내 수혜 테마 손 사전.
 *
 * 2026-12-16 새벽 03:54부터 "트럼프, 한일 정상 앞에서 알래스카 LNG 투자 압박" 기사가 국내 뉴스에,
 * 05:02부터 영문 발언 피드(geo_news)에 들어왔는데 어느 알림도 국내 종목으로 잇지 않았습니다. 그날
 * KBI동양철관(강관) 상한가 터치 +27.2, 디티에스(LNG) +24.3, 화성밸브(가스관) +17.1. 같은 그룹
 * KBI메탈은 동 선재라 +0.9 -- 이름으로 고르면 틀립니다.
 *
 * 낱말 세기로 테마를 고르는 건 일곱 번 반증됐으니(memory news-to-theme-verdict) 사건 하나에 테마
 * 묶음 하나를 사람이 정해 한 줄씩 늘립니다. theme은 07:35 ⚡ 줄의 주 테마, companions는 같이 움직인
 * 테마로 중소형 대표만 붙입니다.
 */
export const eventWords = [
  {
    companions: ["LNG(액화천연가스)", "남-북-러 가스관사업"],
    label: "알래스카 LNG",
    // 알래스카 혼자는 넓습니다: 12/17 새벽 영문 피드에 알래스카 주 예산·기관 인사 기사가 들어왔습니다.
    pattern: /알래스카.*(LNG|가스|파이프)|(LNG|가스관).*알래스카|alaska.*(lng|gas|pipeline)|(lng|gas|pipeline).*alaska/i,
    theme: "강관업체(Steel pipe)"
  }
];

/*
 * 오른 뒤 쓰는 시세 정리 기사는 사건이 아닙니다. 12/17 07:35 ⚡강관이 새 발언 없이 떴는데,
 * 12/16 16:04 "[특징주] 중소 철강주, 트럼프 '알래스카 LNG' 재언급에 강세(종합)"와 17:00
 * "하이스틸·넥스틸로 번진 알래스카 LNG 수급" 같은 그날 상승 복기 기사가 걸린 것이었습니다.
 */
const recapPattern = /특징주|강세|급등|들썩|수급|주가|관련주|상승|상한가|껑충|펄펄|번진|\bup \d+%|surge|soar|rall(y|ies)|jump|stocks? (rise|gain)/i;

export function matchesEvent(entry, text) {
  const value = String(text ?? "");

  return entry.pattern.test(value) && !recapPattern.test(value);
}

export function eventWordsFor(text) {
  return eventWords.filter((entry) => matchesEvent(entry, text));
}
