import { asUser, Db, getState, setState, sys } from './db';
import { addDays, diffDays, fmtMoney, monthEnd, monthOf, monthStart, shiftMonth, today } from '../shared/util';
import { alert, budgets, runRecurring, runSubscriptions } from './routine';
import { goals } from './goals';
import { cards, loans, people } from './credit';
import { netWorth, refreshUserMarketData } from './wealth';
import { removeAttachments } from './files';
const when = (d: string) => { const n = diffDays(today(), d); return n < 0 ? `${-n} day${n === -1 ? '' : 's'} ago` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`; };

export async function generateAlerts(db: Db) {
  const t = today(), m = monthOf(t);
  for (const b of await budgets(db, m)) {
    if (b.kind !== 'spend') continue;
    if (b.spent > b.limit) await alert(db, `bud:${b.id}:${m}:over`, 'bad', `${b.name} is over budget`, `${fmtMoney(b.spent)} spent of ${fmtMoney(b.limit)}.`, '/budgets');
    else if (b.used >= (b.alert_pct || 90)) await alert(db, `bud:${b.id}:${m}:near`, 'warn', `${b.name} budget is ${Math.round(b.used)}% used`, `${fmtMoney(b.left)} left this month.`, '/budgets');
  }
  const pend = (await db.one(`select count(*)::int n, max(id) mx from occurrences where status='pending'`));
  if (pend.n) await alert(db, `pend:${pend.mx}`, 'info', `${pend.n} recurring ${pend.n === 1 ? 'entry needs' : 'entries need'} confirmation`, '', '/recurring');
  for (const s of await db.q(`select * from subscriptions where status in ('active','trial') and next_renewal between $1 and $2`, [t, addDays(t, 7)])) {
    if (s.status === 'trial') await alert(db, `trial:${s.id}:${s.next_renewal}`, 'warn', `${s.name} trial ends ${when(s.next_renewal)}`, `You'll be charged ${fmtMoney(s.price)} unless you cancel.`, '/subscriptions');
    else if (diffDays(t, s.next_renewal) <= 3 || s.cycle !== 'monthly' && s.cycle !== 'weekly') await alert(db, `sub:${s.id}:${s.next_renewal}`, 'info', `${s.name} renews ${when(s.next_renewal)}`, fmtMoney(s.price), '/subscriptions');
  }
  for (const c of await cards(db)) {
    if (c.remaining > 0 && c.days_left <= 5) await alert(db, `card:${c.id}:${c.due_date}:${c.days_left < 0 ? 'late' : 'soon'}`, c.days_left < 0 ? 'bad' : 'warn', c.days_left < 0 ? `${c.name} bill is overdue` : `${c.name} bill due ${when(c.due_date)}`, `${fmtMoney(c.remaining, c.currency)} remaining.`, '/credit');
    if (c.utilisation > 50) await alert(db, `util:${c.id}:${m}`, 'warn', `${c.name} is ${Math.round(c.utilisation)}% used`, 'High utilisation can affect your credit score.', '/credit');
  }
  for (const l of await loans(db)) if (!l.closed && !l.scheduled && l.outstanding > 0 && diffDays(t, l.next_date) <= 3) await alert(db, `emi:${l.id}:${l.next_date}`, 'info', `${l.name} EMI due ${when(l.next_date)}`, fmtMoney(l.emi), '/credit');
  for (const p of await db.q(`select * from policies where status='active' and renewal between $1 and $2`, [addDays(t, -7), addDays(t, 30)]))
    await alert(db, `pol:${p.id}:${p.renewal}`, 'warn', `${p.name} premium ${p.renewal < t ? 'was due' : 'due'} ${when(p.renewal)}`, p.premium ? fmtMoney(p.premium) : '', '/insurance');
  for (const o of (await people(db)).open) {
    if (o.due_date && o.due_date <= addDays(t, 2)) await alert(db, `due:${o.txn_id}:${o.person_id}`, o.due_date < t ? 'warn' : 'info', o.open > 0 ? `${o.person} owes you ${fmtMoney(o.open)}` : `You owe ${o.person} ${fmtMoney(-o.open)}`, `Due ${when(o.due_date)}.`, '/people');
    else if (o.kind === 'reimbursement' && o.open > 0 && o.age > 30) await alert(db, `reimb:${o.txn_id}:${o.person_id}`, 'info', `Reimbursement pending for ${o.age} days`, `${fmtMoney(o.open)} from ${o.person}.`, '/people');
  }
  for (const g of (await goals(db)).rows) {
    if (g.archived) continue;
    if (g.status === 'done') await alert(db, `goal:${g.id}:${g.effective_target}:${g.target_date}`, 'good', `Goal reached: ${g.name}`, `${fmtMoney(g.saved)} saved.`, '/goals');
    else if (g.kind === 'sinking' && g.target_date && diffDays(t, g.target_date) <= 30) await alert(db, `sink:${g.id}:${g.target_date}`, 'warn', `${g.name} is ${fmtMoney(g.remaining)} short`, `Needed ${when(g.target_date)}.`, '/goals');
  }
  for (const w of await db.q(`select * from wishlist where status='wanted' and wait_days>0 and added_on + wait_days between $1 and $2`, [addDays(t, -7), t]))
    await alert(db, `wish:${w.id}`, 'info', `Cooling-off period over for ${w.name}`, 'Still want it?', '/wishlist');
  if (Number(t.slice(8)) <= 10) {
    const prev = shiftMonth(m, -1);
    if ((await db.one('select 1 from txns where deleted_at is null and date between $1 and $2 limit 1', [monthStart(prev), monthEnd(prev)])) && !(await db.one('select 1 from reviews where month=$1 and done', [prev])))
      await alert(db, `review:${prev}`, 'info', 'Your monthly review is ready', 'Look back at last month.', `/review?month=${prev}`);
  }
}

export async function purgeDeleted(db: Db) {
  for (const r of await db.q(`select id from txns where deleted_at < now() - interval '30 days'`)) {
    await removeAttachments(db, 'txns', r.id);
    await db.q('delete from txns where id=$1', [r.id]);
  }
}

export async function runUserJobs(db: Db) {
  await runRecurring(db);
  await runSubscriptions(db);
  await purgeDeleted(db);
  await generateAlerts(db);
  await netWorth(db);
}

export async function refreshAllPrices(opts: { snap?: boolean; stocks?: boolean } = {}) {
  const s = await sys();
  const users = await s.q('select id from users where not disabled');
  for (const u of users) {
    try { await asUser(u.id, (db) => refreshUserMarketData(db, opts)); }
    catch (e: any) { console.error(`market refresh failed for user ${u.id}:`, e.message); }
  }
}

/** First worker run each IST calendar day: revalue all holdings and store portfolio snapshot. */
export async function maybeNightlyPortfolioRefresh() {
  const d = today();
  if ((await getState('portfolio_night', '')) === d) return;
  console.log('nightly portfolio refresh', d);
  await refreshAllPrices({ snap: true, stocks: true });
  await setState('portfolio_night', d);
}

export async function runAllJobs() {
  await maybeNightlyPortfolioRefresh();
  const s = await sys();
  let failed = 0;
  for (const u of await s.q('select id from users where not disabled')) {
    try { await asUser(u.id, runUserJobs); } catch (e) { failed++; console.error(`jobs failed for user ${u.id}:`, e); }
  }
  await s.q('delete from sessions where expires_at < now()');
  await s.q(`delete from login_attempts where first_at < now() - interval '1 day'`);
  await s.q(`delete from alerts where created_at < now() - interval '120 days'`);
  await setState('worker', { at: new Date().toISOString(), failed });
}
