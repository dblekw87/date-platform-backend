-- 코스피200 야간선물 표본(KIS 시장 구분 CM, 연결선물 101000). 2026-12-13 사용자: "코스피 야간선물도 알 수 있으려나"
-- → 수집 승인. 평일 18:00~익일 06:10, 15분마다. base_price 는 그날 주간 종가(KIS futs_sdpr).
-- 주말엔 하이퍼리퀴드 KR200 토큰(hl_token_samples)이 대신입니다.
CREATE TABLE IF NOT EXISTS kr_night_futures (
  observed_at timestamptz PRIMARY KEY,
  name text,
  price numeric NOT NULL,
  base_price numeric,
  change_rate numeric,
  volume numeric
);
