-- 국내 분봉. KIS가 준 1분 봉을 그대로 적습니다.
--
-- 수집기의 market_price_samples는 우리가 그 순간 찍은 스냅샷이라, 컴퓨터가 꺼졌거나
-- KIS가 죽은 시간은 영영 빕니다(2026-12-04 19:16~20:00 KIS 장애). KIS는 1년 전까지의
-- 분봉을 NXT 프리·애프터까지 다시 주므로, 다음 날 아침에 전날 하루를 이 표로 받아
-- 둡니다. 표본과 섞지 않으려고 표를 따로 둡니다 -- 표본에는 순위·회전율처럼 그
-- 순간에만 알 수 있는 값이 붙어 있습니다.
--
-- venue는 KIS 시장 구분입니다. UN = KRX+NXT 통합(08:00~20:00 한 줄), J = KRX(NXT에 없는 종목은
-- 통합으로 물으면 거의 비어서 J로 받음), NX = NXT.
CREATE TABLE IF NOT EXISTS kr_minute_bars (
  symbol text NOT NULL,
  venue text NOT NULL DEFAULT 'UN',
  session_date date NOT NULL,
  minute timestamptz NOT NULL,     -- 봉이 시작하는 분(KST 시각을 그대로 담음)
  open numeric,
  high numeric,
  low numeric,
  close numeric,
  volume bigint,                   -- 그 1분 동안의 체결량
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (symbol, venue, minute)
);

CREATE INDEX IF NOT EXISTS kr_minute_bars_session_idx ON kr_minute_bars (session_date, symbol);
