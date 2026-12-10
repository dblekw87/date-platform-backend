-- 거래소별 투자자 순매수(키움 ka10059). 2026-12-10 사용자: "3시 40분에도 나오던데", "8시 장 끝나고도
-- 나오고" -- KIS 일별(kr_investor_flow, 16:10)은 KRX 정규장 잠정치뿐이었습니다. 키움은 같은 종목을
-- KRX 코드와 _NX 코드로 따로 주고(_AL = 둘의 합), _NX 에는 NXT 프리·정규·애프터(~20:00)가 다 들어갑니다.
-- 12/10 하이닉스 외국인 KRX −406,458 · NXT +98,449 처럼 거래소마다 방향이 갈리는 날이 있습니다.
-- 수량은 주, 거래대금은 백만원. 기타 투자자 칸(금융투자·보험·투신·연기금 등)은 raw 에 그대로 둡니다.
CREATE TABLE IF NOT EXISTS kr_investor_flow_venue (
  symbol text NOT NULL,
  session_date date NOT NULL,
  venue text NOT NULL,
  close numeric,
  volume bigint,
  turnover_mil numeric,
  individual_qty bigint,
  foreign_qty bigint,
  institution_qty bigint,
  raw jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (symbol, session_date, venue)
);

CREATE INDEX IF NOT EXISTS kr_investor_flow_venue_day ON kr_investor_flow_venue (session_date, venue);
