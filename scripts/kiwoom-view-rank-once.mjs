// 키움 조회순위를 한 번 받아 kr_view_rank 에 넣고 최근 판을 보여 줍니다(수집기와 같은 함수, 알림 없음).
import { readConfig } from "../src/config.mjs";
import { query } from "../src/db/client.mjs";
import { sampleKiwoomViewRank } from "../src/providers/kiwoom-view-rank.mjs";

const config = readConfig();
console.log(`saved ${await sampleKiwoomViewRank(config)} rows`);

const { rows } = await query(config, `
  SELECT query_type, to_char(source_time AT TIME ZONE 'Asia/Seoul', 'HH24:MI:SS') t, rank, name, rank_change, change_rate
    FROM kr_view_rank
   WHERE (query_type, source_time) IN (SELECT query_type, max(source_time) FROM kr_view_rank GROUP BY 1)
   ORDER BY query_type, rank LIMIT 40`);

for (const row of rows) console.log(`${row.query_type} ${row.t} ${String(row.rank).padStart(2)} ${row.name} ${row.rank_change ?? ""} ${row.change_rate ?? ""}`);
process.exit(0);
