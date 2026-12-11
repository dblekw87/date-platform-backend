-- NXT(대체거래소) 거래 가능 종목 -- 키움 ka10099 nxtEnable, 매일 07:35. 2026-12-10 금호전기·AP위성을
-- 우리 표본 이력으로 NXT 종목이라 잘못 말한 뒤 "표본으로 판단하지 말고 플래그로" 가 규칙이 됐습니다.
-- KIS CTPF1002R cptt_trad_tr_psbl_yn 과 대조 일치(12/11: 삼성·하닉 Y, 금호건설·금호전기·AP위성·해태 N).
-- 한 번에 시장 전체(코스피 2,492·코스닥 1,836, NXT 599)를 주므로 날마다 통째로 남깁니다.
CREATE TABLE IF NOT EXISTS kr_nxt_eligibility (
  session_date date NOT NULL,
  symbol text NOT NULL,
  name text,
  market text,
  nxt_enable boolean NOT NULL,
  order_warning text,
  audit_info text,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_date, symbol)
);

CREATE INDEX IF NOT EXISTS kr_nxt_eligibility_symbol ON kr_nxt_eligibility (symbol, session_date);
