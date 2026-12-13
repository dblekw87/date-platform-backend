// 하이퍼리퀴드 xyz 지수 토큰이 실제 선물·지수를 얼마나 따라가나 + 주말 움직임이 월요일 갭을 맞히나. 조회만.
//   node scripts/token-track.mjs
// 2026-12-13 첫 실행: SP500 vs ES=F 상관 0.987(906시간, 괴리 중앙 −0.30%), KR200 vs ^KS200 0.974(장중 210시간),
// 주말 KR200 토큰 방향 = 월요일 코스피200 시가 방향 8주 중 7번(크기는 ±1~2%p 어긋남). 코스피 야간선물은 무료
// 시계열이 없어 직접 대조 못 함 -- KR200 토큰이 그 시간대의 대용입니다.
const hl = async (coin, interval, start) => (await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval, startTime: start, endTime: Date.now() } }) }).then((r) => r.json())).map((c) => ({ t: c.t, o: +c.o, c: +c.c }));
const yh = async (sym, interval, range) => {
  const j = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${interval}&range=${range}`, { headers: { "user-agent": "Mozilla/5.0" } }).then((r) => r.json());
  const r = j.chart.result[0], q = r.indicators.quote[0];
  return r.timestamp.map((t, i) => ({ t: t * 1000, o: q.open[i], c: q.close[i] })).filter((x) => x.c != null);
};
const corr = (a, b) => { const n = a.length, ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n; let s = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { s += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; } return s / Math.sqrt(sa * sb); };
const f = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
const start = Date.now() - 60 * 86400000;
async function track(label, coin, ysym) {
  const [h, y] = await Promise.all([hl(coin, "1h", start), yh(ysym, "60m", "60d")]);
  const hm = new Map(h.map((x) => [Math.floor(x.t / 3600000), x.c]));
  const pairs = y.map((x) => [Math.floor(x.t / 3600000), x.c]).filter(([k]) => hm.has(k) && hm.has(k - 1));
  const ym = new Map(y.map((x) => [Math.floor(x.t / 3600000), x.c]));
  const ra = [], rb = [], basis = [];
  for (const [k, c] of pairs) if (ym.has(k - 1)) { ra.push(hm.get(k) / hm.get(k - 1) - 1); rb.push(c / ym.get(k - 1) - 1); basis.push((hm.get(k) / c - 1) * 100); }
  const absDiff = ra.map((x, i) => Math.abs(x - rb[i]) * 100).sort((a, b) => a - b);
  console.log(`${label}: 겹친 시간 ${ra.length}개 · 1시간 수익률 상관 ${corr(ra, rb).toFixed(3)} · 1시간 차이 중앙 ${absDiff[Math.floor(absDiff.length / 2)].toFixed(3)}%p · 90% ${absDiff[Math.floor(absDiff.length * 0.9)].toFixed(3)}%p · 가격 괴리(토큰/실물−1) 중앙 ${f(basis.sort((a, b) => a - b)[Math.floor(basis.length / 2)])}% 범위 ${f(basis[0])}~${f(basis.at(-1))}`);
  return { h, y };
}
const sp = await track("SP500 토큰 vs ES=F(S&P 선물)", "xyz:SP500", "ES=F");
const kr = await track("KR200 토큰 vs ^KS200(코스피200 현물, 장중만)", "xyz:KR200", "^KS200");
// 주말: 금 16:00 ET(=토 06:00 KST 근처) 실물 마지막 값 대비, 일 18:00 ET 재개 직전 토큰 → 재개 후 첫 실물 값
console.log("\n주말 예측 — S&P: 금요일 마지막 ES 값 → 일요일 재개 첫 ES 값, 같은 구간 토큰 변화(재개 직전까지)");
const esD = sp.y;
for (let i = 1; i < esD.length; i++) {
  const gapH = (esD[i].t - esD[i - 1].t) / 3600000;
  if (gapH < 40) continue;
  const fri = esD[i - 1], sun = esD[i];
  const tokAt = (t) => sp.h.filter((x) => x.t <= t).at(-1)?.c;
  const t0 = tokAt(fri.t), t1 = tokAt(sun.t - 3600000);
  if (!t0 || !t1) continue;
  console.log(`  ${new Date(fri.t).toISOString().slice(0, 10)} 주말: 토큰 ${f((t1 / t0 - 1) * 100)}% · 실제 ES 재개 ${f((sun.o / fri.c - 1) * 100)}%`);
}
console.log("\n주말 예측 — 코스피200: 금요일 마지막 ^KS200 → 월요일 첫 값, 토큰은 월요일 08:00 KST 직전");
const k = kr.y;
for (let i = 1; i < k.length; i++) {
  if ((k[i].t - k[i - 1].t) / 3600000 < 40) continue;
  const fri = k[i - 1], mon = k[i];
  const tokAt = (t) => kr.h.filter((x) => x.t <= t).at(-1)?.c;
  const t0 = tokAt(fri.t + 3600000), t1 = tokAt(mon.t - 3600000);
  if (!t0 || !t1) continue;
  console.log(`  ${new Date(fri.t + 9 * 3600000).toISOString().slice(0, 10)}→ 토큰 ${f((t1 / t0 - 1) * 100)}% · 실제 월 첫 시간 시가 ${f((mon.o / fri.c - 1) * 100)}%`);
}
process.exit(0);
