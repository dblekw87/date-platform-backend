-- 증권사 리포트 목록(네이버 증권 리서치). 2026-12-14 사용자: 증권사 리포트를 볼 곳 → "원한다"
-- (매일 아침 수집 + 아침 알림 한 줄). 계기: 같은 날 07:41 SK증권 "보안株, 산업의 전환점"
-- 리포트 뒤 보안주 묶음이 09:29 누적 1,046억으로 쏠렸는데 우리는 기사 제목으로만 봤음.
-- 종목·산업 리포트는 상세에서 투자의견·목표가·작성일 주가·요약을 같이 받습니다.
CREATE TABLE IF NOT EXISTS kr_research_reports (
  category text NOT NULL,
  research_id integer NOT NULL,
  write_date date NOT NULL,
  broker text,
  title text NOT NULL,
  item_code text,
  item_name text,
  sector text,
  opinion text,
  goal_price numeric,
  price_at_write numeric,
  summary text,
  attach_url text,
  read_count integer,
  read_count_at timestamptz,
  detail_fetched boolean NOT NULL DEFAULT false,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (category, research_id)
);

CREATE INDEX IF NOT EXISTS kr_research_reports_date_idx ON kr_research_reports (write_date, category);
CREATE INDEX IF NOT EXISTS kr_research_reports_item_idx ON kr_research_reports (item_code, write_date);
