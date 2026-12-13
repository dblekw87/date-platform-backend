-- 하이퍼리퀴드 무기한 선물 시세 -- 주식 토큰(xyz: S&P500·나스닥100·코스피200·삼성·하이닉스·섹터 종목 등 155개)과
-- BTC·ETH. 2026-12-13 사용자: "하이퍼리퀴드 붙이자, 야간선물이랑 어떻게 되가고 있는지, 미국장 애들이 주말 토큰에서
-- 가격이 어떻게 되고 있는지". 주말·밤에 실물 장이 닫혀 있을 때 유일한 값이라 15분마다 24시간 남깁니다.
-- 같은 날 실측: SP500 토큰 vs ES=F 1시간 수익률 상관 0.987(906시간), KR200 토큰 vs 코스피200 장중 0.974,
-- 주말 KR200 토큰 방향이 월요일 코스피200 시가 방향과 8주 중 7번 같음.
CREATE TABLE IF NOT EXISTS hl_token_samples (
  coin text NOT NULL,
  observed_at timestamptz NOT NULL,
  dex text NOT NULL,
  mark numeric,
  oracle numeric,
  prev_day numeric,
  funding numeric,
  open_interest numeric,
  day_volume numeric,
  PRIMARY KEY (coin, observed_at)
);

CREATE INDEX IF NOT EXISTS hl_token_samples_time ON hl_token_samples (observed_at);
