-- 한투(KIS) 외국인 = 키움 외국인(frgnr_invsr) + 기타외국인(natfor). 2026-12-10 실측으로 확인.
-- 거래소별 수급 표를 한투 일별 수급(kr_investor_flow)과 같은 기준으로 비교하려고 합친 값을 따로 둡니다.
ALTER TABLE kr_investor_flow_venue ADD COLUMN IF NOT EXISTS foreign_total_qty numeric;

UPDATE kr_investor_flow_venue
   SET foreign_total_qty = foreign_qty + COALESCE(NULLIF(replace(raw->>'natfor', ',', ''), '')::numeric, 0)
 WHERE foreign_total_qty IS NULL AND foreign_qty IS NOT NULL;
