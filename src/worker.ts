import { migrate, pool } from './server/db';
import { refreshAllPrices, runAllJobs } from './server/jobs';
// Prices: full snap + stocks at nightly (see maybeNightlyPortfolioRefresh); NAV/FX only every 6h.

let lastPrices = 0;
let stopping = false;
async function tick() {
  try { await runAllJobs(); console.log(new Date().toISOString(), 'jobs done'); } catch (e) { console.error('jobs error', e); }
  if (Date.now() - lastPrices > 6 * 3600e3) {
    lastPrices = Date.now();
    try { await refreshAllPrices({ snap: false, stocks: false }); } catch (e) { console.error('prices error', e); }
  }
}
async function main() {
  for (let i = 0; ; i++) {
    try { await migrate(); break; } catch (e) { if (i > 30) throw e; await new Promise((r) => setTimeout(r, 2000)); }
  }
  console.log('worker started');
  while (!stopping) {
    await tick();
    await new Promise((r) => setTimeout(r, 10 * 60e3));
  }
}
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { stopping = true; pool().end().finally(() => process.exit(0)); });
main().catch((e) => { console.error(e); process.exit(1); });
