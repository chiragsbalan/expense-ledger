import { Db } from './db';
import { addDays, diffDays, fmtMoney, isDate, monthEnd, monthOf, monthStart, shiftMonth, sum, today } from '../shared/util';
import { averages, breakdown, budgets, monthlySeries, totals } from './routine';
import { loadPlanningPeriod, resolvePlanningMonth } from './period';
import { formatPeriodSubtitle } from '../shared/period';
import { cards, loans } from './credit';
import { goals } from './goals';
import { netWorth } from './wealth';

const M = (v: number) => fmtMoney(Math.round(v / 100) * 100);

export async function analytics(db: Db, months = 6) {
  months = [3, 6, 12, 24].includes(months) ? months : 6;
  const t = today(), m = monthOf(t);
  const from = monthStart(shiftMonth(m, -(months - 1)));
  const series = await monthlySeries(db, m, months);
  const byGroup = await db.q(`select to_char(date,'YYYY-MM') as month, grp, sum(counted)::bigint v from v_splits where bucket='spend' and date>=$1 group by 1,2`, [from]);
  const byCat = await db.q(`select to_char(date,'YYYY-MM') as month, category, sum(counted)::bigint v from v_splits where bucket in ('spend','save') and date>=$1 group by 1,2`, [from]);
  const daily = await db.q(`select date, sum(counted)::bigint v from v_splits where bucket='spend' and date between $1 and $2 group by 1 order by 1`, [from, t]);
  const first = (await db.one(`select min(date) d from txns where deleted_at is null`)).d ?? t;
  const startD = first > from ? first : from;
  const span = Math.max(1, diffDays(startD, t) + 1);
  const wd = Array.from({ length: 7 }, (_, i) => ({ day: i, total: 0, n: 0 }));
  for (let i = 0; i < span; i++) wd[new Date(addDays(startD, i) + 'T00:00:00Z').getUTCDay()].n++;
  for (const d of daily) wd[new Date(d.date + 'T00:00:00Z').getUTCDay()].total += d.v;
  const items = await db.q(`select item_id, item, grp, sum(counted)::bigint v, count(*)::int n, round(avg(counted))::bigint avg from v_splits where bucket='spend' and date>=$1 group by 1,2,3 order by v desc limit 15`, [from]);
  const payees = await db.q(`select min(payee) payee, sum(counted)::bigint v, count(distinct txn_id)::int n from v_splits where bucket='spend' and date>=$1 and payee<>'' group by lower(payee) order by v desc limit 10`, [from]);
  const fixed = await db.q(`select to_char(date,'YYYY-MM') as month, coalesce(sum(counted) filter (where source is not null or kind='emi'),0)::bigint fixed, coalesce(sum(counted) filter (where source is null and kind<>'emi'),0)::bigint variable from v_splits where bucket='spend' and date>=$1 group by 1`, [from]);
  const accounts = await db.q(`select coalesce(a.name,'Paid by others') name, sum(s.counted)::bigint v from v_splits s left join accounts a on a.id=s.account_id where s.bucket='spend' and s.date>=$1 group by 1 order by 2 desc`, [from]);
  const unusual = await db.q(`with st as (select item_id, percentile_cont(0.5) within group (order by counted) med, count(*) n from v_splits where bucket='spend' and counted>0 and date>=$1 group by 1)
    select s.txn_id, s.date, s.item, s.payee, s.counted, round(st.med)::bigint med from v_splits s join st using (item_id)
    where s.bucket='spend' and st.n>=5 and s.counted > st.med*2.5 and s.counted - st.med > 50000 and s.date>=$2 order by s.counted/st.med desc limit 10`, [addDays(t, -365), addDays(t, -60)]);
  const small = await db.one(`select count(*)::int n, coalesce(sum(counted),0)::bigint v from v_splits where bucket='spend' and counted between 1 and 20000 and date>=$1`, [from]);
  const spendDays = daily.filter((d) => d.v > 0).length;
  return { from, series, byGroup, byCat, daily, weekday: wd.map((w) => ({ day: w.day, avg: w.n ? Math.round(w.total / w.n) : 0 })), items, payees,
    fixed: series.map((s) => fixed.find((f) => f.month === s.month) ?? { month: s.month, fixed: 0, variable: 0 }), accounts, unusual, small,
    noSpendDays: Math.max(0, span - spendDays), span, avgDaily: Math.round(sum(daily, (d) => d.v) / span) };
}

export async function review(db: Db, month: string) {
  const cfg = await loadPlanningPeriod(db);
  const { from, to } = resolvePlanningMonth(month, cfg);
  const prevM = shiftMonth(month, -1);
  const prevB = resolvePlanningMonth(prevM, cfg);
  const periodKey = cfg.anchor === 'calendar' ? null : month;
  const prevKey = cfg.anchor === 'calendar' ? null : prevM;
  const cur = await totals(db, from, to, periodKey), prev = await totals(db, prevB.from, prevB.to, prevKey);
  const hist = (await monthlySeries(db, prevM, 3, cfg)).filter((h) => h.spend || h.income);
  const avg3 = hist.length ? Math.round(sum(hist, (h) => h.spend) / hist.length) : 0;
  const g = await db.q(`select grp, coalesce(sum(counted) filter (where date>=$2),0)::bigint cur, coalesce(sum(counted) filter (where date<$2),0)::bigint prev from v_splits where bucket='spend' and date between $1 and $3 group by grp`, [prevB.from, from, to]);
  const top = await db.q(`select txn_id, date, item, payee, counted from v_splits where bucket='spend' and date between $1 and $2 order by counted desc limit 5`, [from, to]);
  const b = await budgets(db, month, cfg);
  const gl = await db.q(`select g.name, coalesce(sum(delta) filter (where delta>0),0)::bigint added, coalesce(-sum(delta) filter (where delta<0),0)::bigint used from v_goal_moves m join goals g on g.id=m.goal_id where m.date between $1 and $2 group by g.name`, [from, to]);
  const days = (await db.one(`select count(distinct date)::int n from v_splits where bucket='spend' and counted>0 and date between $1 and $2`, [from, to])).n;
  const t = today();
  const span = t < from ? 0 : diffDays(from, t < to ? t : to) + 1;
  const notes: string[] = [];
  if (prev.spend && cur.spend) { const d = ((cur.spend - prev.spend) / prev.spend) * 100; notes.push(Math.abs(d) < 3 ? 'Spending was about the same as last month.' : `Spending was ${Math.abs(d).toFixed(0)}% ${d > 0 ? 'higher' : 'lower'} than last month.`); }
  if (cur.income) { const r = ((cur.income - cur.spend) / cur.income) * 100; notes.push(r >= 0 ? `You kept ${r.toFixed(0)}% of your income.` : `You spent ${M(cur.spend - cur.income)} more than you earned.`); }
  const movers = g.map((x) => ({ ...x, diff: x.cur - x.prev })).filter((x) => x.diff).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  const up = movers.find((x) => x.diff > 0 && x.prev > 0);
  if (up && prev.spend) notes.push(`${up.grp} rose the most, by ${M(up.diff)}.`);
  const over = b.filter((x) => x.kind === 'spend' && x.left < 0);
  if (b.length) notes.push(over.length ? `Over budget: ${over.map((x) => x.name).join(', ')}.` : 'Every budget stayed within its limit.');
  const saved = (await db.one('select rating, wins, improve, done from reviews where month=$1', [month])) ?? { rating: null, wins: '', improve: '', done: false };
  const past = await db.q('select month, rating, done from reviews order by month desc limit 24');
  const periodSubtitle = cfg.anchor === 'calendar' ? null : formatPeriodSubtitle(from, to);
  return { month, from, to, periodSubtitle, planningPeriod: cfg, cur, prev, avg3, groups: g.filter((x) => x.cur).sort((a, b) => b.cur - a.cur), movers: movers.slice(0, 6), top, budgets: b, goals: gl, noSpendDays: Math.max(0, span - days), notes, saved, past };
}
export async function saveReview(db: Db, month: string, b: any) {
  const rating = Number(b.rating) >= 1 && Number(b.rating) <= 5 ? Math.trunc(b.rating) : null;
  await db.q(`insert into reviews(month,rating,wins,improve,done) values ($1,$2,$3,$4,$5) on conflict (user_id,month) do update set rating=excluded.rating,wins=excluded.wins,improve=excluded.improve,done=excluded.done`,
    [month, rating, String(b.wins ?? '').slice(0, 5000), String(b.improve ?? '').slice(0, 5000), !!b.done]);
  return { ok: true };
}

const DIMS: Record<string, string> = { category: 'category', group: 'grp', item: 'item', month: `to_char(s.date,'YYYY-MM')`, payee: `coalesce(nullif(s.payee,''),'(none)')`, account: `coalesce(a.name,'Paid by others')`, week: `to_char(date_trunc('week',s.date),'YYYY-MM-DD')` };
export async function report(db: Db, q: any) {
  const t = today();
  const from = isDate(q.from) ? q.from : monthStart(shiftMonth(monthOf(t), -5)), to = isDate(q.to) ? q.to : t;
  const dim = DIMS[q.by] ? q.by : 'group';
  const bucket = ['spend', 'save', 'income'].includes(q.bucket) ? q.bucket : 'spend';
  const pivot = q.pivot === '1' && dim !== 'month';
  const rows = await db.q(`select coalesce(${DIMS[dim]},'(none)') k, ${pivot ? `to_char(s.date,'YYYY-MM')` : `''`} m, sum(s.counted)::bigint v, count(distinct s.txn_id)::int n
    from v_splits s left join accounts a on a.id=s.account_id where s.bucket=$1 and s.date between $2 and $3 group by 1,2`, [bucket, from, to]);
  const map = new Map<string, any>();
  for (const r of rows) { const e = map.get(r.k) ?? { key: r.k, total: 0, n: 0, cells: {} }; e.total += r.v; e.n += r.n; if (pivot) e.cells[r.m] = r.v; map.set(r.k, e); }
  const list = [...map.values()].sort((a, b) => (dim === 'month' || dim === 'week' ? a.key.localeCompare(b.key) : b.total - a.total));
  const cols: string[] = [];
  if (pivot) for (let m = monthOf(from); m <= monthOf(to) && cols.length < 60; m = shiftMonth(m, 1)) cols.push(m);
  return { from, to, by: dim, bucket, cols, rows: list, total: sum(list, (r) => r.total), totals: await totals(db, from, to) };
}

export async function health(db: Db) {
  const avg = await averages(db);
  const nw = await netWorth(db);
  const cs = (await cards(db)).filter((c) => c.credit_limit);
  const ls = (await loans(db)).filter((l) => !l.closed && l.outstanding > 0);
  const gs = (await goals(db)).rows.filter((g) => !g.archived);
  const pol = await db.q(`select kind, cover from policies where status='active'`);
  const prev = shiftMonth(monthOf(today()), -1);
  let b = (await budgets(db, avg.months ? prev : monthOf(today()))).filter((x) => x.kind === 'spend');
  if (!b.length) b = (await budgets(db)).filter((x) => x.kind === 'spend');
  const parts: { name: string; score: number; max: number; detail: string; tip: string; known: boolean }[] = [];
  const add = (name: string, max: number, frac: number | null, detail: string, tip: string) => parts.push({ name, max, score: frac === null ? 0 : Math.round(Math.max(0, Math.min(1, frac)) * max), detail, tip, known: frac !== null });

  const rate = avg.income ? (avg.income - avg.spend) / avg.income : null;
  add('Savings rate', 25, rate === null ? null : rate / 0.3, rate === null ? 'No income recorded yet' : `${(rate * 100).toFixed(0)}% of income kept`, 'Aim to keep at least 20–30% of your income.');
  const cardDebt = nw.breakdown.liabilities.find((x) => x.label === 'Credit cards')?.v ?? 0;
  const need = avg.essential || avg.spend;
  const reserve = Math.max(sum(gs.filter((g) => g.kind === 'emergency'), (g) => g.saved), nw.liquid - cardDebt);
  const cover = need ? Math.max(0, reserve) / need : null;
  add('Emergency cover', 20, cover === null ? null : cover / 6, cover === null ? 'No spending recorded yet' : `${cover.toFixed(1)} months of essential spending`, 'Build a reserve covering 6 months of essentials.');
  const emi = sum(ls, (l) => l.emi || 0);
  const dti = avg.income ? emi / avg.income : emi ? null : 0;
  add('Debt load', 15, dti === null ? null : 1 - (dti - 0.1) / 0.4, dti === null ? 'Record income to measure this' : emi ? `EMIs take ${(dti * 100).toFixed(0)}% of income` : 'No loan EMIs', 'Keep EMIs below 30–40% of income.');
  const util = cs.length ? sum(cs, (c) => c.owed) / sum(cs, (c) => c.credit_limit) : null;
  add('Credit use', 10, util === null ? (cs.length ? 1 : null) : 1 - (util - 0.3) / 0.5, util === null ? 'No cards with a limit set' : `${(util * 100).toFixed(0)}% of card limits used`, 'Keep card balances under 30% of the limit.');
  const hasH = pol.some((p) => p.kind === 'health'), life = sum(pol.filter((p) => p.kind === 'term' || p.kind === 'life'), (p) => p.cover || 0);
  const lifeNeed = avg.income * 120;
  add('Insurance', 10, (hasH ? 0.6 : 0) + (life ? 0.4 * (lifeNeed ? Math.min(1, life / lifeNeed) : 1) : 0), `${hasH ? 'Health cover recorded' : 'No health cover recorded'}, ${life ? M(life) + ' life cover' : 'no life cover recorded'}`, 'Record health cover, and life cover of about 10× yearly income if anyone depends on you.');
  const inv = nw.breakdown.assets.find((x) => x.label === 'Investments & deposits')?.v ?? 0;
  add('Investing', 10, avg.income ? inv / (avg.income * 24) * 0.6 + Math.min(1, avg.save / avg.income / 0.2) * 0.4 : null, avg.income ? `${M(inv)} invested, ${((avg.save / avg.income) * 100).toFixed(0)}% of income set aside monthly` : 'Record income to measure this', 'Invest regularly, ideally 20% of income.');
  const kept = b.filter((x) => x.left >= 0).length;
  const dated = gs.filter((g) => g.status !== 'open');
  const onTrack = dated.filter((g) => g.status === 'done' || g.status === 'ontrack').length;
  const disc = [b.length ? kept / b.length : null, dated.length ? onTrack / dated.length : null].filter((x) => x !== null) as number[];
  add('Budgets & goals', 10, disc.length ? sum(disc, (x) => x) / disc.length : null, disc.length ? [b.length ? `${kept}/${b.length} budgets kept` : '', dated.length ? `${onTrack}/${dated.length} goals on track` : ''].filter(Boolean).join(', ') : 'No budgets or dated goals', 'Set budgets and target dates to track progress.');
  const known = parts.filter((p) => p.known);
  const enough = avg.spend > 0 || avg.income > 0;
  const score = enough ? Math.round((sum(known, (p) => p.score) / sum(known, (p) => p.max)) * 100) : null;
  return { score, parts, grade: score === null ? 'Not enough data' : score >= 80 ? 'Excellent' : score >= 65 ? 'Good' : score >= 45 ? 'Fair' : 'Needs attention' };
}

export { breakdown };
