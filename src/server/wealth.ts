import { Db, bad } from './db';
import { diffDays, isDate, monthOf, sum, today } from '../shared/util';
import { fxMap, get, isMoney } from './ledger';
import { history } from './crud';
import { applyStockPrices, stockApiEnabled } from './stocks';
import { holdingAllocClass } from '../shared/resources';

/** FIFO lot matching. */
export function fifo(trades: any[]) {
  const lots: { date: string; units: number; cost: number }[] = [];
  const realised: { buy_date: string; sell_date: string; units: number; cost: number; proceeds: number }[] = [];
  const sorted = [...trades].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === b.kind ? a.id - b.id : a.kind === 'buy' ? -1 : 1));
  for (const t of sorted) {
    if (t.kind === 'buy') { lots.push({ date: t.date, units: t.units, cost: t.amount }); continue; }
    let left = t.units;
    while (left > 1e-9 && lots.length) {
      const l = lots[0];
      const u = Math.min(left, l.units);
      const cost = l.units - u < 1e-9 ? l.cost : (l.cost * u) / l.units;
      realised.push({ buy_date: l.date, sell_date: t.date, units: u, cost: Math.round(cost), proceeds: Math.round((t.amount * u) / t.units) });
      l.units -= u; l.cost -= cost; left -= u;
      if (l.units < 1e-9) lots.shift();
    }
  }
  return { lots, realised };
}

export function xirr(flows: { date: string; v: number }[]): number | null {
  if (flows.length < 2 || !flows.some((f) => f.v < 0) || !flows.some((f) => f.v > 0)) return null;
  const t0 = flows.reduce((m, f) => (f.date < m ? f.date : m), flows[0].date);
  if (Math.max(...flows.map((f) => diffDays(t0, f.date))) < 30) return null;
  const npv = (r: number) => sum(flows, (f) => f.v / Math.pow(1 + r, diffDays(t0, f.date) / 365));
  let lo = -0.99, hi = 10;
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2; if (npv(mid) > 0) lo = mid; else hi = mid; }
  return ((lo + hi) / 2) * 100;
}

export async function portfolio(db: Db) {
  const fx = await fxMap(db);
  const t = today();
  const hs = await db.q('select * from holdings order by archived, name');
  const trades = await db.q('select * from v_trades order by date, id');
  const allFlows: { date: string; v: number }[] = [];
  const rows = hs.map((h) => {
    const tr = trades.filter((x) => x.holding_id === h.id);
    const { lots, realised } = fifo(tr);
    const units = sum(lots, (l) => l.units);
    const cost = Math.round(sum(lots, (l) => l.cost));
    const value = h.price ? Math.round(units * h.price * 100) : cost;
    const r = fx(h.currency);
    const flows = [...tr.map((x) => ({ date: x.date, v: x.kind === 'buy' ? -x.amount : x.amount })), ...(value ? [{ date: t, v: value }] : [])];
    allFlows.push(...flows.map((f) => ({ date: f.date, v: f.v * r })));
    return { ...h, units, cost, value, gain: value - cost, cost_base: Math.round(cost * r), value_base: Math.round(value * r), xirr: xirr(flows),
      realised: Math.round(sum(realised, (x) => x.proceeds - x.cost) * r),
      trades: tr.slice().reverse(),
      lots: lots.map((l) => ({ ...l, cost: Math.round(l.cost) })),
      sales: realised.map((x) => ({ ...x, cost: Math.round(x.cost * r), proceeds: Math.round(x.proceeds * r) })) };
  });
  const byClass: Record<string, number> = {};
  for (const r of rows) if (r.value_base) { const k = holdingAllocClass(r.asset_class); byClass[k] = (byClass[k] || 0) + r.value_base; }
  const value = sum(rows, (r) => r.value_base);
  const cost = sum(rows, (r) => r.cost_base);
  const snaps = await db.q('select date, value, cost from portfolio_snaps order by date');
  const prior = snaps.filter((s) => s.date < today()).at(-1);
  const dayPnl = prior ? value - prior.value : null;
  return { rows, value, cost, realised: sum(rows, (r) => r.realised), xirr: xirr(allFlows), byClass, snaps, dayPnl, dayRef: prior?.date ?? null, stockApi: stockApiEnabled() };
}

export async function addTrade(db: Db, hid: number, b: any) {
  const h = await get(db, 'holdings', hid, 'Holding');
  const units = Number(b.units), amount = Number(b.amount);
  if (!(units > 0) || !Number.isFinite(units)) bad('Enter units');
  if (!isMoney(amount) || amount < 0) bad('Enter the amount');
  if (!isDate(b.date)) bad('Enter a date');
  const kind = b.kind === 'sell' ? 'sell' : 'buy';
  if (kind === 'sell') {
    const held = (await db.one(`select coalesce(sum(case when kind='buy' then units else -units end),0) u from v_trades where holding_id=$1`, [h.id])).u;
    if (units > held + 1e-6) bad(`You only hold ${+held.toFixed(4)} units`);
  }
  return db.insert('trades', { holding_id: h.id, date: b.date, kind, units, amount });
}

/** Set unit count after a split, merger, bonus shares, etc. (no cash moved). */
export async function reconcileUnits(db: Db, hid: number, b: any) {
  const h = await get(db, 'holdings', hid, 'Holding');
  if (!isDate(b.date)) bad('Enter a date');
  const target = Number(b.units_after);
  if (!Number.isFinite(target) || target < 0) bad('Enter units');
  const held = Number((await db.one(`select coalesce(sum(case when kind='buy' then units when kind='sell' then -units else 0 end),0)::float u from v_trades where holding_id=$1`, [h.id])).u);
  const delta = target - held;
  if (Math.abs(delta) < 1e-9) return { units: held, delta: 0 };
  if (delta > 0) return db.insert('trades', { holding_id: h.id, date: b.date, kind: 'buy', units: delta, amount: 0 });
  const sell = -delta;
  if (sell > held + 1e-6) bad(`You only hold ${+held.toFixed(4)} units`);
  return db.insert('trades', { holding_id: h.id, date: b.date, kind: 'sell', units: sell, amount: 0 });
}

export function assetValue(a: any, t = today()) {
  if (!a.growth || !a.valued_on || a.valued_on >= t) return a.value;
  return Math.round(a.value * Math.pow(1 + a.growth / 100, diffDays(a.valued_on, t) / 365));
}
export async function assets(db: Db) {
  const fx = await fxMap(db);
  return (await db.q(`select a.*, coalesce((select json_agg(json_build_object('date',h.date,'value',h.value) order by h.date) from price_history h where h.kind='asset' and h.ref_id=a.id),'[]') history from assets a order by value desc`))
    .map((a) => { const cur = assetValue(a); return { ...a, current: cur, current_base: Math.round(cur * fx(a.currency)) }; });
}

export const LIQUID = ['bank', 'cash', 'wallet'];

export async function netWorth(db: Db) {
  const fx = await fxMap(db);
  const accts = (await db.q('select * from v_balances where in_networth')).map((a) => ({ ...a, base: Math.round(a.balance * fx(a.currency)) }));
  const pf = await portfolio(db);
  const as = (await assets(db)).filter((a) => a.in_networth);
  const dues = await db.q('select sum(delta)::bigint v from v_dues group by person_id');
  const pos = (types: string[]) => sum(accts.filter((a) => types.includes(a.type) && a.base > 0), (a) => a.base);
  const neg = (types: string[]) => -sum(accts.filter((a) => types.includes(a.type) && a.base < 0), (a) => a.base);
  const A = [
    { label: 'Cash & bank', v: pos(LIQUID) },
    { label: 'Investments & deposits', v: pf.value + pos(['investment', 'deposit']) },
    { label: 'Other assets', v: sum(as, (a) => a.current_base) },
    { label: 'Owed to you', v: sum(dues, (d) => Math.max(0, d.v)) },
    { label: 'Credit balances', v: pos(['credit_card', 'loan']) },
  ];
  const L = [
    { label: 'Loans', v: neg(['loan']) },
    { label: 'Credit cards', v: neg(['credit_card']) },
    { label: 'You owe people', v: -sum(dues, (d) => Math.min(0, d.v)) },
    { label: 'Overdrafts', v: neg([...LIQUID, 'investment', 'deposit']) },
  ];
  const assetsT = sum(A, (x) => x.v), liab = sum(L, (x) => x.v);
  await db.q(`insert into networth_snaps(month,assets,liabilities) values ($1,$2,$3) on conflict (user_id,month) do update set assets=excluded.assets, liabilities=excluded.liabilities`, [monthOf(today()), assetsT, liab]);
  const hist = await db.q('select month, assets, liabilities, assets-liabilities net from networth_snaps order by month');
  const byCur: Record<string, number> = {};
  for (const a of accts) byCur[a.currency] = (byCur[a.currency] || 0) + a.base;
  for (const h of pf.rows) if (h.value_base) byCur[h.currency] = (byCur[h.currency] || 0) + h.value_base;
  for (const a of as) byCur[a.currency] = (byCur[a.currency] || 0) + a.current_base;
  return { assets: assetsT, liabilities: liab, net: assetsT - liab, breakdown: { assets: A.filter((x) => x.v), liabilities: L.filter((x) => x.v) }, history: hist, byCurrency: byCur,
    liquid: sum(accts.filter((a) => LIQUID.includes(a.type)), (a) => a.base), investable: pos([...LIQUID, 'investment', 'deposit']) + pf.value };
}

// ---- Market data ----
type Nav = { code: string; name: string; nav: number; date: string };
const cache = globalThis as any;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseNav(text: string): Nav[] {
  const out: Nav[] = [];
  for (const line of text.split('\n')) {
    const p = line.trim().split(';');
    if (p.length < 6 || !/^\d+$/.test(p[0])) continue;
    const nav = parseFloat(p[p.length - 2]);
    const [d, m, y] = p[p.length - 1].split('-');
    const mi = MON.indexOf(m);
    if (!(nav > 0) || mi < 0) continue;
    out.push({ code: p[0], name: p.slice(3, p.length - 2).filter((x) => x && x !== '-').join(' - '), nav, date: `${y}-${String(mi + 1).padStart(2, '0')}-${d.padStart(2, '0')}` });
  }
  return out;
}
async function fetchText(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'Mozilla/5.0 (self-hosted finance tracker)' } });
  if (!r.ok) throw new Error(`${new URL(url).host} returned ${r.status}`);
  return r.text();
}
export async function navList(): Promise<Nav[]> {
  if (cache.__nav && Date.now() - cache.__nav.at < 3 * 3600e3) return cache.__nav.list;
  const list = parseNav(await fetchText('https://portal.amfiindia.com/spages/NAVAll.txt'));
  if (!list.length) throw new Error('AMFI returned no prices');
  cache.__nav = { at: Date.now(), list };
  return list;
}
export async function searchFunds(q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return (await navList()).filter((n) => n.code === q.trim() || words.every((w) => n.name.toLowerCase().includes(w))).slice(0, 20);
}
export async function marketFx(): Promise<Record<string, number>> {
  if (cache.__fx && Date.now() - cache.__fx.at < 3 * 3600e3) return cache.__fx.rates;
  const j = JSON.parse(await fetchText('https://open.er-api.com/v6/latest/INR'));
  if (j.result !== 'success') throw new Error('Exchange rate service failed');
  const rates: Record<string, number> = {};
  for (const [k, v] of Object.entries<number>(j.rates)) if (v > 0) rates[k] = +(1 / v).toFixed(6);
  cache.__fx = { at: Date.now(), rates };
  return rates;
}

export async function applyPrices(db: Db, navs: Nav[] | null, fx: Record<string, number> | null) {
  let funds = 0, rates = 0;
  if (navs) {
    const m = new Map(navs.map((n) => [n.code, n]));
    for (const h of await db.q('select id, amfi_code, price, price_date from holdings where amfi_code is not null and not archived')) {
      const n = m.get(h.amfi_code);
      if (n) { await db.update('holdings', h.id, { price: n.nav, price_date: n.date }); await history(db, 'holding', h.id, n.date, n.nav); funds++; }
    }
  }
  if (fx) for (const r of await db.q('select id, code from fx_rates where auto')) if (fx[r.code]) { await db.update('fx_rates', r.id, { rate: fx[r.code], updated: today() }); rates++; }
  return { funds, rates };
}

export async function savePortfolioSnap(db: Db) {
  const pf = await portfolio(db);
  await db.q(`insert into portfolio_snaps(date, value, cost) values ($1,$2,$3) on conflict (user_id, date) do update set value=excluded.value, cost=excluded.cost`, [today(), pf.value, pf.cost]);
  return pf;
}

/** Refresh fund NAVs, FX, optional Indian equities, and optional end-of-day portfolio snapshot. */
export async function refreshUserMarketData(db: Db, opts: { snap?: boolean; stocks?: boolean } = {}) {
  const snap = !!opts.snap;
  const stocks = opts.stocks ?? snap;
  const needNav = !!(await db.one('select 1 from holdings where amfi_code is not null and not archived limit 1'));
  const needFx = !!(await db.one('select 1 from fx_rates where auto limit 1'));
  const [navs, fx] = await Promise.all([
    needNav ? navList().catch((e) => { throw new Error('AMFI: ' + e.message); }) : null,
    needFx ? marketFx().catch((e) => { throw new Error('FX: ' + e.message); }) : null,
  ]);
  const { funds, rates } = await applyPrices(db, navs, fx);
  let stockRes = { stocks: 0, errors: [] as string[] };
  if (stocks && stockApiEnabled()) {
    try { stockRes = await applyStockPrices(db, history); }
    catch (e: any) { stockRes = { stocks: 0, errors: [e.message || 'Stock API failed'] }; }
  }
  let pf = null as Awaited<ReturnType<typeof portfolio>> | null;
  if (snap) pf = await savePortfolioSnap(db);
  else if (stocks && stockRes.stocks) pf = await portfolio(db);
  return { funds, rates, stocks: stockRes.stocks, stockErrors: stockRes.errors, snapped: snap, portfolio: pf ? { value: pf.value, dayPnl: pf.dayPnl } : null };
}
