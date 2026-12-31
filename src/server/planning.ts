import { Db, bad, getSetting } from './db';
import { addDays, addMonths, diffDays, emiFor, nextOccurrence, sum, today } from '../shared/util';
import { assertOutflow, fxMap, get, goalSaved, money, saveTxn } from './ledger';
import { averages, pendingOccurrences } from './routine';
import { cards, loans } from './credit';
import { goals } from './goals';
import { LIQUID, netWorth } from './wealth';

export async function cashflow(db: Db, days = 90) {
  days = Math.min(Math.max(Math.trunc(days) || 90, 7), 365);
  const t = today(), end = addDays(t, days);
  const fx = await fxMap(db);
  const accts = await db.q('select * from v_balances where not archived');
  const A = new Map<number, any>(accts.map((a) => [a.id, a]));
  const liquid = (id: number | null) => !!id && LIQUID.includes(A.get(id)?.type);
  const start = Math.round(sum(accts.filter((a) => LIQUID.includes(a.type)), (a) => a.balance * fx(a.currency)));
  const ev: { date: string; label: string; amount: number; type: string }[] = [];
  const push = (date: string, label: string, amount: number, type: string) => { if (amount && date <= end) ev.push({ date: date < t ? t : date, label, amount: Math.round(amount), type }); };
  const base = (id: number | null, v: number) => v * fx(A.get(id!)?.currency ?? 'INR');
  // Card spending is treated as leaving cash when charged, since it will be repaid within the window.
  const effect = (r: any) => {
    const v = base(r.account_id, r.amount);
    if (r.kind === 'income') return liquid(r.account_id) ? v : 0;
    if (r.kind === 'transfer') return (liquid(r.to_account_id) ? v : 0) - (liquid(r.account_id) ? v : 0);
    return -v;
  };
  const rec = await db.q('select * from recurring where active');
  for (const o of await pendingOccurrences(db)) { const r = rec.find((x) => x.id === o.recurring_id) ?? (await get(db, 'recurring', o.recurring_id)); push(o.due_date, o.name + ' (pending)', effect(r), r.kind); }
  for (const r of rec) {
    let d = r.next_date, n = 0;
    const payday = (r.when_in_month === 'last' || r.when_in_month === 'penultimate') ? r.when_in_month : null;
    while (d && d <= end && (!r.end_date || d <= r.end_date) && n++ < 400) { push(d, r.name, effect(r), r.kind); d = nextOccurrence(d, r.freq, Number(r.start_date.slice(8)), payday); }
  }
  for (const s of await db.q(`select * from subscriptions where status in ('active','trial') and next_renewal is not null`)) {
    let d = s.next_renewal, n = 0;
    while (d <= end && (!s.end_date || d <= s.end_date) && n++ < 400) { push(d, s.name, -base(s.account_id, s.price), 'subscription'); d = nextOccurrence(d, s.cycle, s.anchor_day ?? undefined); }
  }
  for (const c of await cards(db)) if (c.owed > 0 && !rec.some((r) => r.kind === 'transfer' && r.to_account_id === c.id)) {
    if (c.remaining > 0) push(c.due_date, `${c.name} bill`, -base(c.id, c.remaining), 'card');
    const rest = c.owed - (c.remaining || 0);
    if (rest > 0) push(c.next_due ?? addDays(t, 30), `${c.name} unbilled`, -base(c.id, rest), 'card');
  }
  for (const l of await loans(db)) if (!l.closed && !l.scheduled && l.outstanding > 0) {
    let d = l.next_date;
    for (let i = 0; i < l.months_left && d <= end; i++) { push(d, `${l.name} EMI`, -l.emi, 'emi'); d = addMonths(d, 1, Number(l.start_date.slice(8))); }
  }
  for (const p of await db.q(`select * from policies where status='active' and renewal is not null and premium > 0`)) {
    if (rec.some((r) => r.name.toLowerCase().includes(p.name.toLowerCase()))) continue;
    let d = p.renewal, n = 0;
    while (d < t && n++ < 400) d = nextOccurrence(d, p.cycle, Number(p.renewal.slice(8)));
    while (d <= end && n++ < 800) { push(d, `${p.name} premium`, -p.premium, 'insurance'); d = nextOccurrence(d, p.cycle, Number(p.renewal.slice(8))); }
  }
  // Everyday spending not covered by schedules.
  const first = (await db.one(`select min(date) d from txns where deleted_at is null`)).d;
  const lookFrom = addDays(t, -90);
  const span = first ? Math.max(1, Math.min(90, diffDays(first, t))) : 0;
  const variable = (await db.one(`select coalesce(sum(counted),0)::bigint v from v_splits where bucket='spend' and source is null and kind in ('expense','refund') and not exclude_budget and date >= $1 and date < $2`, [lookFrom, t])).v;
  const daily = span >= 7 ? Math.max(0, Math.round(variable / span)) : 0;
  ev.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));
  const series: { date: string; balance: number }[] = [];
  let bal = start, i = 0, low = { date: t, balance: start };
  for (let k = 0; k <= days; k++) {
    const d = addDays(t, k);
    while (i < ev.length && ev[i].date <= d) bal += ev[i++].amount;
    if (k > 0) bal -= daily;
    series.push({ date: d, balance: bal });
    if (bal < low.balance) low = { date: d, balance: bal };
  }
  return { start, end: bal, low, daily, events: ev, series, inflow: sum(ev, (e) => Math.max(0, e.amount)), outflow: -sum(ev, (e) => Math.min(0, e.amount)), hasIncome: rec.some((r) => r.kind === 'income') };
}

export async function planningBase(db: Db) {
  const avg = await averages(db);
  const nw = await netWorth(db);
  const g = (await goals(db)).rows.filter((x) => !x.archived);
  const ls = (await loans(db)).filter((l) => !l.closed && l.outstanding > 0);
  const fx = await fxMap(db);
  const rec = await db.q(`select r.*, a.currency from recurring r join accounts a on a.id=r.account_id where r.active and r.kind='income'`);
  const per: Record<string, number> = { daily: 30, weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, halfyearly: 1 / 6, yearly: 1 / 12 };
  const recIncome = Math.round(sum(rec, (r) => r.amount * fx(r.currency) * per[r.freq]));
  const cardDebt = nw.breakdown.liabilities.find((x) => x.label === 'Credit cards')?.v ?? 0;
  const emergency = sum(g.filter((x) => x.kind === 'emergency'), (x) => x.saved);
  const earmarked = sum(g, (x) => Math.max(0, x.saved));
  return { avg, income: avg.income || recIncome, liquid: nw.liquid, investable: nw.investable, net: nw.net, cardDebt, emergency, earmarked,
    planned: sum(g.filter((x) => x.remaining > 0), (x) => x.monthly || 0), emi: sum(ls, (l) => l.emi || 0), essential: avg.essential || avg.spend };
}

export async function affordability(db: Db, b: any) {
  const price = Number(b.price);
  if (!(price > 0)) bad('Enter a price');
  const p = await planningBase(db);
  const income = Number(b.income) || p.income;
  const spend = Number(b.spend) || p.avg.spend;
  const months = Math.max(0, Math.trunc(Number(b.months) || 0));
  const down = months ? Math.min(price, Math.max(0, Number(b.down) || 0)) : price;
  const emi = months ? emiFor(price - down, Number(b.rate) || 0, months) : 0;
  const surplus = income - spend - p.planned;
  const free = p.liquid - p.cardDebt - p.earmarked;
  const after = free - down;
  const runway = p.essential ? (p.liquid - p.cardDebt - down) / p.essential : null;
  const ratio = income ? ((p.emi + emi) / income) * 100 : null;
  const checks: { ok: 'good' | 'ok' | 'bad'; text: string }[] = [];
  checks.push(after >= 0 ? { ok: 'good', text: 'You can pay upfront without touching money set aside for goals.' } : p.liquid - p.cardDebt - down >= 0 ? { ok: 'ok', text: 'Paying upfront dips into money set aside for goals.' } : { ok: 'bad', text: 'You do not have enough available cash for the upfront payment.' });
  if (runway !== null) checks.push({ ok: runway >= 6 ? 'good' : runway >= 3 ? 'ok' : 'bad', text: `Afterwards your cash covers ${Math.max(0, runway).toFixed(1)} months of essential spending.` });
  if (months) {
    checks.push(emi <= surplus * 0.5 ? { ok: 'good', text: 'The EMI fits comfortably in your monthly surplus.' } : emi <= surplus ? { ok: 'ok', text: 'The EMI uses more than half of your monthly surplus.' } : { ok: 'bad', text: 'The EMI is larger than your monthly surplus.' });
    if (ratio !== null) checks.push({ ok: ratio <= 30 ? 'good' : ratio <= 40 ? 'ok' : 'bad', text: `All EMIs together would be ${ratio.toFixed(0)}% of your income.` });
  } else if (surplus > 0) {
    const m = price / surplus;
    checks.push({ ok: m <= 3 ? 'good' : m <= 12 ? 'ok' : 'bad', text: `This equals ${m.toFixed(1)} months of your surplus.` });
  }
  const verdict = checks.some((c) => c.ok === 'bad') ? 'bad' : checks.some((c) => c.ok === 'ok') ? 'ok' : 'good';
  const shortfall = Math.max(0, -after);
  return { verdict, checks, emi, interest: months ? emi * months + down - price : 0, surplus, free, after, waitMonths: shortfall && surplus > 0 ? Math.ceil(shortfall / surplus) : null, base: p };
}

export async function fire(db: Db) {
  const p = await planningBase(db);
  const saved = await getSetting<any>(db, 'fire', {});
  return { defaults: { age: 30, retireAge: 50, lifeAge: 90, corpus: p.investable, monthly: p.avg.save, annualSpend: p.avg.spend * 12, ret: 11, postRet: 8, inflation: 6, swr: 3.5, stepUp: 5, pension: 0 }, saved };
}

export async function wishlist(db: Db) {
  const t = today();
  return (await db.q(`select w.*, (select coalesce(sum(delta),0)::bigint from v_goal_moves m where m.goal_id=w.goal_id) saved from wishlist w order by case status when 'wanted' then 0 when 'saving' then 1 when 'bought' then 2 else 3 end, priority, id`))
    .map((w) => { const ready = addDays(w.added_on || t, w.wait_days || 0); return { ...w, ready_on: ready, wait_left: Math.max(0, diffDays(t, ready)) }; });
}
export async function wishToGoal(db: Db, id: number, b: any) {
  const w = await get(db, 'wishlist', id, 'Wish');
  if (w.goal_id) bad('This wish already has a goal');
  if (!w.price) bad('Set a price first');
  const g = await db.insert('goals', { name: w.name, kind: 'goal', target: w.price, priority: w.priority, target_date: b.target_date || null, monthly: Number(b.monthly) || 0 });
  return db.update('wishlist', id, { goal_id: g.id, status: 'saving' });
}
export async function wishBuy(db: Db, id: number, b: any) {
  const w = await get(db, 'wishlist', id, 'Wish');
  const amt = money(b.amount || w.price);
  if (!b.account_id) bad('Choose an account');
  const saved = w.goal_id ? await goalSaved(db, w.goal_id, 0) : 0;
  if (w.goal_id && saved > 0 && amt > saved) bad('That amount exceeds what is earmarked in the linked goal');
  await assertOutflow(db, b.account_id, amt, 0);
  await saveTxn(db, { kind: 'expense', amount: amt, account_id: b.account_id, item_id: b.item_id || w.item_id, payee: w.name, goal_id: saved > 0 ? w.goal_id : null });
  if (w.goal_id) await db.update('goals', w.goal_id, { archived: true });
  return db.update('wishlist', id, { status: 'bought' });
}

export async function challenges(db: Db) {
  const t = today();
  const out: any[] = [];
  for (const c of await db.q('select c.*, g.name grp, k.name category from challenges c left join groups g on g.id=c.group_id left join categories k on k.id=c.category_id order by c.end_date desc')) {
    const bucket = c.kind === 'save' ? 'save' : 'spend';
    const rows = await db.q(`select date, txn_id, kind, counted from v_splits where bucket=$1 and date between $2 and $3 and ($4::int is null or group_id=$4) and ($5::int is null or category_id=$5)`, [bucket, c.start_date, c.end_date, c.group_id, c.category_id]);
    const total = diffDays(c.start_date, c.end_date) + 1;
    const elapsed = Math.max(0, Math.min(total, diffDays(c.start_date, t) + 1));
    const over = t > c.end_date;
    const spent = sum(rows, (r) => r.counted);
    const spendDays = new Set(rows.filter((r) => r.counted > 0).map((r) => r.date));
    let value = 0, target = 0, state = 'active';
    const days: { date: string; spent: boolean }[] = [];
    if (c.kind === 'nospend') {
      for (let i = 0; i < elapsed; i++) { const d = addDays(c.start_date, i); days.push({ date: d, spent: spendDays.has(d) }); }
      value = days.filter((d) => !d.spent).length; target = c.target_n;
      state = value >= target ? 'won' : value + (total - elapsed) < target ? 'lost' : 'active';
    } else if (c.kind === 'save') { value = spent; target = c.target; state = value >= target ? 'won' : over ? 'lost' : 'active'; }
    else {
      value = c.kind === 'cap' ? spent : new Set(rows.filter((r) => r.counted > 0).map((r) => r.txn_id)).size;
      target = c.kind === 'cap' ? c.target : c.target_n;
      state = value > target ? 'lost' : over ? 'won' : 'active';
    }
    if (t < c.start_date) state = 'upcoming';
    let streak = 0;
    for (let i = days.length - 1; i >= 0 && !days[i].spent; i--) streak++;
    out.push({ ...c, value, goal: target, state, elapsed, total, days, streak });
  }
  return out;
}
