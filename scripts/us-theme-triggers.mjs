import { loadUsThemeNight, usThemeMessage } from "../src/providers/us-theme-alert.mjs";
import { readConfig } from "../src/config.mjs";

/**
 * 어젯밤 미국 테마 묶음 상태와, 07:20 알림이 보낼 글을 **보내지 않고** 찍습니다.
 *
 *   node scripts/us-theme-triggers.mjs
 *
 * 아침 학습 크론이 us-night-triggers.mjs 옆에서 이걸 같이 돌려 장부에 적습니다. 알림 모듈의
 * notify를 부르지 않으므로 드라이런해도 텔레그램으로 나가지 않습니다.
 */
const config = readConfig();
const night = await loadUsThemeNight();
const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

console.log(`미국 ${night.day} 밤 · SPY ${night.market?.toFixed(2)}%`);

for (const row of night.rows.sort((a, b) => b.relative - a.relative)) {
  console.log(`  ${row.fired ? "▶" : " "} ${row.basket.label}: 묶음 ${row.mean.toFixed(2)}% · SPY 대비 ${row.relative.toFixed(2)}%p (문턱 +${row.cut}) · +5%↑ ${row.movers.map((quote) => quote.symbol).join(",") || "없음"}`);
}

if (night.rows.some((row) => row.fired)) {
  console.log("\n--- 07:20 알림 글(보내지 않음) ---");
  console.log(await usThemeMessage(config, night, today));
} else {
  console.log("방아쇠 없음 — 07:20 알림은 나가지 않습니다.");
}

process.exit(0);
