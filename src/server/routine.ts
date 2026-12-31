import { Db, bad, notFound } from './db';
import { monthEnd, monthOf, monthsBetween, monthStart, nextOccurrence, PER_YEAR, shiftMonth, sum, today, isDate } from '../shared/util';
import { fxMap, get, loanOutstanding, saveTxn, TxnIn } from './ledger';

export function recurringInput(r: any, date: string, amount = r.amount): TxnIn {
  const b = { kind: r.kind, date, amount, account_id: r.account_id, payee: r.name };
  if (r.kind === 'transfer') return { ...b, to_account_id: r.to_account_id };
  if (r.kind === 'emi') return { ...b, loan_id: r.loan_id };
  return { ...b, item_id: r.item_id, category_id: r.category_id, goal_id: r.goal_id, holding_id: r.holding_id, to_account_id: r.to_account_id };
}

async function postRecurring(db: Db, r: any, date: string, amount = r.amount) {
  const inp = recurringInput(r, date, amount);
  if (r.kind === 'emi') {
    const loan = await get(db, 'loans', r.loan_id, 'Loan');
    const out = await loanOutstanding(db, loan);
    if (loan.closed || out <= 0) { await db.q('update recurring set active=false where id=$1', [r.id]); return null; }
    const payoff = out + Math.round((out * loan.rate) / 1200);
    if (inp.amount > payoff) inp.amount = payoff;
  }
  return saveTxn(db, inp, { source: `rec:${r.id}:${date}` });
}

/** Post or queue every occurrence that has come due, including those missed during downtime. */
export async function runRecurring(db: Db, asOf = today()) {
  await db.q('select pg_advisory_xact_lock(7001, $1)', [db.uid]);
  let posted = 0, queued = 0;
  for (const r of await db.q('select * from recurring where active and next_date <= $1 order by next_date, id', [asOf])) {
    let next = r.next_date, n = 0, active = true;
    const payday = (r.when_in_month === 'last' || r.when_in_month === 'penultimate') ? r.when_in_month : null;
    const anchor = Number(r.start_date.slice(8));
    while (next <= asOf && n++ < 1000) {
      if (r.end_date && next > r.end_date) { active = false; break; }
      const occ = await db.one(`insert into occurrences(recurring_id,due_date,status) values ($1,$2,'pending') on conflict do nothing returning id`, [r.id, next]);
      if (occ) {
        if (r.mode === 'auto') {
          try {
            const t = await db.savepoint(() => postRecurring(db, r, next));
            if (!t) { await db.q('delete from occurrences where id=$1', [occ.id]); active = false; break; }
            await db.update('occurrences', occ.id, { status: 'posted', txn_id: t.id });
            posted++;
          } catch (e: any) { await db.update('occurrences', occ.id, { error: String(e.message).slice(0, 200) }); queued++; }
        } else queued++;
      }
      next = nextOccurrence(next, r.freq, anchor, payday);
    }
    if (r.end_date && next > r.end_date) active = false;
    await db.update('recurring', r.id, { next_date: next, active });
  }
  return { posted, queued };
}

export const pendingOccurrences = (db: Db) => db.q(`select o.*, r.name, r.kind, r.amount, a.currency, a.name account from occurrences o join recurring r on r.id=o.recurring_id join accounts a on a.id=r.account_id where o.status='pending' order by o.due_date`);

export async function resolveOccurrence(db: Db, id: number, action: string, body: any = {}) {
  const o = (await db.one(`select * from occurrences where id=$1 and status='pending' for update`, [id])) ?? notFound('Pending entry');
  if (action === 'skip') return db.update('occurrences', id, { status: 'skipped' });
  const r = await get(db, 'recurring', o.recurring_id);
  const date = isDate(body.date) ? body.date : o.due_date;
  const t = await postRecurring(db, r, date, body.amount ?? r.amount);
  if (!t) return db.update('occurrences', id, { status: 'skipped' });
  return db.update('occurrences', id, { status: 'posted', txn_id: t.id, error: null });
}

export async function runSubscriptions(db: Db, asOf = today()) {
  await db.q('select pg_advisory_xact_lock(7001, $1)', [db.uid]);
  for (const s of await db.q(`select * from subscriptions where status in ('active','trial') and next_renewal <= $1`, [asOf])) {
    let next = s.next_renewal, status = s.status, n = 0;
    while (next <= asOf && n++ < 500) {
      if (s.end_date && next > s.end_date) { status = 'cancelled'; break; }
      if (status === 'trial') { if (next === asOf) break; status = 'active'; }
      if (s.auto_post && s.item_id && s.account_id && s.price > 0) {
        const src = `sub:${s.id}:${next}`;
        if (!(await db.one('select 1 from txns where source=$1', [src]))) {
          try { await db.savepoint(() => saveTxn(db, { kind: 'expense', date: next, amount: s.price, account_id: s.account_id, item_id: s.item_id, payee: s.name }, { source: src })); }
          catch (e: any) { await alert(db, `suberr:${s.id}:${next}`, 'warn', `Couldn't record ${s.name}`, e.message, '/subscriptions'); }
        }
      }
      next = nextOccurrence(next, s.cycle, s.anchor_day ?? Number(next.slice(8)));
    }
    await db.update('subscriptions', s.id, { next_renewal: next, status });
  }
}

export async function subscriptions(db: Db) {
  const fx = await fxMap(db);
  const rows = await db.q(`select s.*, coalesce(a.currency,'INR') currency, a.name account, i.name item,
    coalesce((select json_agg(json_build_object('date',h.date,'value',h.value) order by h.date, h.id) from price_history h where h.kind='sub' and h.ref_id=s.id),'[]') history
    from subscriptions s left join accounts a on a.id=s.account_id left join items i on i.id=s.item_id order by case s.status when 'trial' then 0 when 'active' then 1 when 'paused' then 2 else 3 end, s.next_renewal`);
  for (const r of rows) { r.yearly = Math.round(r.price * PER_YEAR[r.cycle]); r.yearly_base = Math.round(r.yearly * fx(r.currency)); }
  const t = today();
  const running = (r: any) => !r.end_date || r.end_date >= t;
  const yearly = sum(rows.filter((r) => r.status === 'active' && running(r)), (r) => r.yearly_base);
  return { rows, yearly, monthly: Math.round(yearly / 12), trialYearly: sum(rows.filter((r) => r.status === 'trial' && running(r)), (r) => r.yearly_base) };
}

export async function budgets(db: Db, month = monthOf(today())) {
  const list = await db.q(`select b.*, coalesce(c.name,g.name,i.name,'All spending') name, coalesce(c.kind, ic.kind, 'spend') kind
    from budgets b left join categories c on c.id=b.category_id left join groups g on g.id=b.group_id left join items i on i.id=b.item_id left join categories ic on ic.id=i.category_id
    where b.start_date <= $1 order by (b.scope='all') desc, b.id`, [monthEnd(month)]);
  if (!list.length) return [];
  const from = list.reduce((m, b) => (b.rollover && b.start_date < m ? b.start_date : m), monthStart(month));
  const data = await db.q(`select to_char(date,'YYYY-MM') m, category_id, group_id, item_id, bucket, sum(counted)::bigint v from v_splits
    where date between $1 and $2 and bucket in ('spend','save') and not exclude_budget group by 1,2,3,4,5`, [from, monthEnd(month)]);
  const t = today();
  const elapsed = month < monthOf(t) ? 1 : month > monthOf(t) ? 0 : Number(t.slice(8)) / Number(monthEnd(month).slice(8));
  return list.map((b) => {
    const match = (d: any) => (b.scope === 'category' ? d.category_id === b.category_id : b.scope === 'item' ? d.item_id === b.item_id : b.scope === 'group' ? d.group_id === b.group_id && d.bucket === 'spend' : d.bucket === 'spend');
    const rows = data.filter(match);
    const spent = sum(rows.filter((d) => d.m === month), (d) => d.v);
    const carry = b.rollover ? b.amount * monthsBetween(b.start_date, month) - sum(rows.filter((d) => d.m < month), (d) => d.v) : 0;
    const limit = b.amount + carry;
    return { ...b, spent, carry, limit, left: limit - spent, used: limit > 0 ? (spent / limit) * 100 : spent > 0 ? 100 : 0, projected: elapsed > 0 ? Math.round(spent / elapsed) : 0 };
  });
}

export async function alert(db: Db, key: string, level: string, title: string, body = '', link: string | null = null) {
  await db.q('insert into alerts(key,level,title,body,link) values ($1,$2,$3,$4,$5) on conflict (user_id,key) do nothing', [key, level, title, body, link]);
}

/** Card charges count as spent when you pay the bill; EMI principal counts when you pay. */
const SETTLE_PRORATE = `
  coalesce((select sum(s.counted) from v_splits s join accounts a on a.id=s.account_id
    where s.date between $1 and $2 and s.bucket='spend' and a.type='credit_card'),0)::bigint on_card,
  coalesce((select sum(s.counted) from v_splits s join accounts a on a.id=s.account_id
    where s.date between $1 and $2 and s.bucket='spend' and s.essential and a.type='credit_card'),0)::bigint on_card_essential,
  coalesce((select sum(t.base_amount) from txns t join accounts a on a.id=t.to_account_id
    where t.deleted_at is null and t.date between $1 and $2 and t.kind='transfer' and a.type='credit_card'),0)::bigint card_pay,
  coalesce((select sum(t.base_amount - coalesce((select sum(s.counted) from splits s where s.txn_id=t.id and s.bucket='spend'),0))
    from txns t where t.deleted_at is null and t.date between $1 and $2 and t.kind='emi'),0)::bigint emi_principal`;

function applySettledSpend(t: any, adj: any) {
  return {
    ...t,
    spend: Number(t.spend) - Number(adj.on_card) + Number(adj.card_pay) + Number(adj.emi_principal),
    essential: Number(t.essential) - Number(adj.on_card_essential),
  };
}

export async function totals(db: Db, from: string, to: string) {
  const t = await db.one(`select coalesce(sum(counted) filter (where bucket='spend'),0)::bigint spend,
    coalesce(sum(counted) filter (where bucket='save'),0)::bigint save,
    coalesce(sum(counted) filter (where bucket='income'),0)::bigint income,
    coalesce(sum(counted) filter (where bucket='spend' and essential),0)::bigint essential,
    coalesce(sum(counted) filter (where bucket='spend' and exclude_budget),0)::bigint from_goals
    from v_splits where date between $1 and $2`, [from, to]);
  const adj = await db.one(`select ${SETTLE_PRORATE}`, [from, to]);
  return applySettledSpend(t, adj);
}

export async function monthlySeries(db: Db, endMonth: string, n: number) {
  const start = shiftMonth(endMonth, -(n - 1));
  const from = monthStart(start), to = monthEnd(endMonth);
  const rows = await db.q(`select to_char(date,'YYYY-MM') as month,
    coalesce(sum(counted) filter (where bucket='spend'),0)::bigint spend,
    coalesce(sum(counted) filter (where bucket='save'),0)::bigint save,
    coalesce(sum(counted) filter (where bucket='income'),0)::bigint income,
    coalesce(sum(counted) filter (where bucket='spend' and essential),0)::bigint essential
    from v_splits where date between $1 and $2 group by 1`, [from, to]);
  const adj = await db.q(`select m.ym, coalesce(c.v,0)::bigint on_card, coalesce(ce.v,0)::bigint on_card_essential,
    coalesce(p.v,0)::bigint card_pay, coalesce(e.v,0)::bigint emi_principal
    from (select distinct to_char(d,'YYYY-MM') as ym from generate_series($1::date,$2::date,'1 day') d) m
    left join (select to_char(s.date,'YYYY-MM') as ym, sum(s.counted)::bigint v from v_splits s join accounts a on a.id=s.account_id
      where s.date between $1 and $2 and s.bucket='spend' and a.type='credit_card' group by 1) c using (ym)
    left join (select to_char(s.date,'YYYY-MM') as ym, sum(s.counted)::bigint v from v_splits s join accounts a on a.id=s.account_id
      where s.date between $1 and $2 and s.bucket='spend' and s.essential and a.type='credit_card' group by 1) ce using (ym)
    left join (select to_char(t.date,'YYYY-MM') as ym, sum(t.base_amount)::bigint v from txns t join accounts a on a.id=t.to_account_id
      where t.deleted_at is null and t.date between $1 and $2 and t.kind='transfer' and a.type='credit_card' group by 1) p using (ym)
    left join (select to_char(t.date,'YYYY-MM') as ym, sum(t.base_amount - coalesce((select sum(s.counted) from splits s where s.txn_id=t.id and s.bucket='spend'),0))::bigint v
      from txns t where t.deleted_at is null and t.date between $1 and $2 and t.kind='emi' group by 1) e using (ym)`, [from, to]);
  const byM = Object.fromEntries(adj.map((r: any) => [r.ym, r]));
  return Array.from({ length: n }, (_, i) => {
    const m = shiftMonth(start, i);
    const row = rows.find((r) => r.month === m) ?? { month: m, spend: 0, save: 0, income: 0, essential: 0 };
    return applySettledSpend(row, byM[m] ?? { on_card: 0, on_card_essential: 0, card_pay: 0, emi_principal: 0 });
  });
}

export async function dailySettledSpend(db: Db, from: string, to: string) {
  return db.q(`select date, sum(v)::bigint v from (
    select s.date, s.counted v from v_splits s
      left join accounts a on a.id=s.account_id where s.bucket='spend' and s.date between $1 and $2
      and (a.id is null or a.type <> 'credit_card')
    union all
    select t.date, t.base_amount v from txns t join accounts a on a.id=t.to_account_id
      where t.deleted_at is null and t.date between $1 and $2 and t.kind='transfer' and a.type='credit_card'
    union all
    select t.date, (t.base_amount - coalesce((select sum(s.counted) from splits s where s.txn_id=t.id and s.bucket='spend'),0)) v
      from txns t where t.deleted_at is null and t.date between $1 and $2 and t.kind='emi'
  ) x group by 1 order by 1`, [from, to]);
}

/** Average of up to the last 3 complete months with activity; falls back to the current month. */
export async function averages(db: Db) {
  const m = monthOf(today());
  const s = (await monthlySeries(db, shiftMonth(m, -1), 3)).filter((r) => r.spend || r.income || r.save);
  const use = s.length ? s : [await totals(db, monthStart(m), monthEnd(m))];
  const avg = (k: string) => Math.round(sum(use, (r: any) => r[k]) / use.length);
  return { spend: avg('spend'), save: avg('save'), income: avg('income'), essential: avg('essential'), months: s.length };
}

export async function breakdown(db: Db, from: string, to: string) {
  return db.q(`select category_id, category, bucket, group_id, grp, icon, item_id, item, sum(counted)::bigint v, count(*)::int n
    from v_splits where date between $1 and $2 and bucket <> 'neutral' group by 1,2,3,4,5,6,7,8 order by v desc`, [from, to]);
}
