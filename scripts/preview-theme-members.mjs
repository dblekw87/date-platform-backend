// 알림을 보내지 않고 테마 종목 줄만 미리 봅니다(notify 를 부르지 않음).
//   node scripts/preview-theme-members.mjs 냉각시스템 양자암호/양자컴퓨팅
import { readConfig } from "../src/config.mjs";
import { query } from "../src/db/client.mjs";
import { pickThemeMembers, themeMembersLine } from "../src/providers/theme-members.mjs";

const config = readConfig();
const themes = process.argv.slice(2);
const { rows } = await query(config, `
  SELECT m.theme_name, u.name, u.turnover::float8 AS turnover, u.change_rate::float8 AS change_rate, u.market_cap::float8 AS market_cap
    FROM kr_theme_members m
    JOIN kr_daily_universe u ON u.symbol = m.symbol
     AND u.session_date = (SELECT max(session_date) FROM kr_daily_universe)
   WHERE m.theme_name = ANY($1) AND coalesce(u.trade_halted, false) = false`, [themes]);

for (const theme of themes) {
  const members = rows.filter((row) => row.theme_name === theme);
  const before = [...members].sort((a, b) => b.turnover - a.turnover).slice(0, 6)
    .map((row) => `${row.name} ${row.change_rate >= 0 ? "+" : ""}${row.change_rate.toFixed(1)}%`).join(" · ");

  console.log(`■ ${theme} (${members.length}종목)`);
  console.log(`  전: ${before}`);
  console.log(`  후: ${themeMembersLine(pickThemeMembers(members))}`);
}

process.exit(0);
