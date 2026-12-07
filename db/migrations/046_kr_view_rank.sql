-- 키움 실시간 종목조회순위(ka00198). 2026-12-07 사용자: "실시간 조회 순위 같은걸 하고 싶긴 한데 키움꺼".
-- 한투 HTS조회상위는 당일 누적이라 30분간 구성이 안 바뀌었습니다(memory hts-view-ranking).
-- 키움이 준 시각(source_time)이 같으면 같은 판이라 한 번만 남깁니다.
CREATE TABLE IF NOT EXISTS kr_view_rank (
  session_date date NOT NULL,
  query_type text NOT NULL,
  source_time timestamptz NOT NULL,
  rank integer NOT NULL,
  symbol text NOT NULL,
  name text NOT NULL,
  rank_change integer,
  price numeric,
  change_rate numeric,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (query_type, source_time, rank)
);

CREATE INDEX IF NOT EXISTS kr_view_rank_day ON kr_view_rank (session_date, query_type, source_time);
CREATE INDEX IF NOT EXISTS kr_view_rank_symbol ON kr_view_rank (symbol, session_date);
