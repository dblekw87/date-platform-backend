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
    pattern: /알래스카|alaska/i,
    theme: "강관업체(Steel pipe)"
  }
];

export function eventWordsFor(text) {
  return eventWords.filter((entry) => entry.pattern.test(String(text ?? "")));
}
