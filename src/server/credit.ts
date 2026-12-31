import { Db, bad } from './db';
import { addDays, addMonths, amortise, dayInMonth, diffDays, monthEnd, monthOf, monthStart, shiftMonth, sum, today } from '../shared/util';
import { fxMap, get } from './ledger';

const UNSETTLED_SQL = `
select t.id, t.date, t.amount, t.currency, t.payee,
  coalesce(nullif(string_agg(distinct coalesce(i.name, s.label), ', ' order by coalesce(i.name, s.label)), ''), t.payee, '') item_name
from txns t
join splits s on s.txn_id = t.id and s.bucket = 'spend' and s.counted < 0
left join items i on i.id = s.item_id
where t.deleted_at is null and t.kind = 'expense' and t.account_id = $1
  and (
    not exists (
      select 1 from card_settlements cs
      join txns st on st.id = cs.settle_txn_id and st.deleted_at is null
      where cs.expense_txn_id = t.id
    )
    or ($2::int is not null and exists (select 1 from card_settlements cs where cs.expense_txn_id = t.id and cs.settle_txn_id = $2))
  )
group by t.id
order by t.date, t.id`;

export async function unsettledCardCharges(db: Db, cardId: number, forSettleTxnId?: number | null) {
  const card = await get(db, 'accounts', cardId, 'Card');
  if (card.type !== 'credit_card') bad('Not a credit card');
  return db.q(UNSETTLED_SQL, [cardId, forSettleTxnId ?? null]);
}

export async function settlementIdsForTransfer(db: Db, settleTxnId: number) {
  return (await db.q('select expense_txn_id id from card_settlements where settle_txn_id=$1 order by expense_txn_id', [settleTxnId])).map((r) => r.id);
}

export async function syncCardSettlements(db: Db, settleTxnId: number, settleExpenseIds: number[] | undefined, txn: { kind: string; to_account_id?: number | null; amount: number }) {
  await db.q('delete from card_settlements where settle_txn_id=$1', [settleTxnId]);
  const ids = [...new Set((settleExpenseIds ?? []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) return;
  if (txn.kind !== 'transfer' || !txn.to_account_id) bad('Link charges only on credit card payments');
  const to = await get(db, 'accounts', txn.to_account_id, 'Destination account');
  if (to.type !== 'credit_card') bad('Choose a credit card as the destination');
  const charges = await db.q(`select id, amount from txns where id = any($1) and deleted_at is null and kind = 'expense' and account_id = $2`, [ids, to.id]);
  if (charges.length !== ids.length) bad('One or more charges are missing or on a different card');
  const taken = await db.q(`select expense_txn_id id from card_settlements cs join txns st on st.id = cs.settle_txn_id and st.deleted_at is null where cs.expense_txn_id = any($1) and cs.settle_txn_id <> $2`, [ids, settleTxnId]);
  if (taken.length) bad('One or more charges are already linked to another payment');
  const total = sum(charges, (c) => c.amount);
  if (total !== txn.amount) bad('Payment amount must match the selected charges');
  for (const c of charges) await db.insert('card_settlements', { expense_txn_id: c.id, settle_txn_id: settleTxnId });
}

export function cardCycle(statementDay: number, dueDay: number, t = today()) {
  let stmt = dayInMonth(monthOf(t), statementDay);
  if (stmt > t) stmt = dayInMonth(shiftMonth(monthOf(t), -1), statementDay);
  const dueFor = (s: string) => { const d = dayInMonth(monthOf(s), dueDay); return d > s ? d : dayInMonth(shiftMonth(monthOf(s), 1), dueDay); };
  const next = dayInMonth(shiftMonth(monthOf(stmt), 1), statementDay);
  return { stmt, due: dueFor(stmt), next, nextDue: dueFor(next), prev: dayInMonth(shiftMonth(monthOf(stmt), -1), statementDay) };
}

export async function cards(db: Db) {
  const t = today();
  const rows = await db.q(`select * from v_balances where type='credit_card' and not archived order by sort, id`);
  for (const c of rows) {
    c.owed = Math.max(0, -c.balance);
    c.available = c.credit_limit ? c.credit_limit - c.owed : null;
    c.utilisation = c.credit_limit ? (c.owed / c.credit_limit) * 100 : null;
    if (c.statement_day && c.due_day) {
      const cy = cardCycle(c.statement_day, c.due_day, t);
      const r = await db.one(`select coalesce(sum(delta) filter (where date <= $2),0)::bigint upto,
        coalesce(sum(delta) filter (where date > $2 and delta > 0),0)::bigint paid,
        coalesce(-sum(delta) filter (where date > $2 and delta < 0),0)::bigint unbilled from v_moves where account_id=$1`, [c.id, cy.stmt]);
      const billed = Math.max(0, -(c.opening + r.upto));
      const remaining = Math.max(0, billed - r.paid);
      Object.assign(c, { statement_date: cy.stmt, due_date: cy.due, next_statement: cy.next, next_due: cy.nextDue, billed, paid: r.paid, remaining, unbilled: r.unbilled,
        min_due: remaining ? Math.min(remaining, Math.max(Math.round((billed * (c.min_due_pct ?? 5)) / 100) - r.paid, 0)) : 0, days_left: diffDays(t, cy.due) });
    }
  }
  return rows;
}

export async function loans(db: Db) {
  const t = today();
  const rows = await db.q(`select l.*, greatest(0, -a.balance)::bigint outstanding, p.name pay_from_name,
    coalesce((select sum(s.counted) from v_splits s join txns x on x.id=s.txn_id where x.loan_id=l.id and s.bucket='spend'),0)::bigint interest_paid,
    coalesce((select sum(m.delta) from v_moves m where m.account_id=l.account_id and m.delta>0),0)::bigint principal_paid,
    (select count(*)::int from txns x where x.loan_id=l.id and x.deleted_at is null) payments,
    (select min(next_date) from recurring r where r.loan_id=l.id and r.active) scheduled
    from loans l join v_balances a on a.id=l.account_id left join accounts p on p.id=l.pay_from order by l.closed, l.id`);
  for (const l of rows) {
    let next = l.scheduled || l.start_date;
    if (!l.scheduled) while (next < t) next = addMonths(next, 1, Number(l.start_date.slice(8)));
    const sched = l.closed ? [] : amortise(l.outstanding, l.rate, l.emi || 0, next);
    l.next_date = next;
    l.months_left = sched.length;
    l.payoff = sched.length && sched[sched.length - 1].balance === 0 ? sched[sched.length - 1].date : null;
    l.interest_left = sum(sched, (r) => r.interest);
    l.next_interest = Math.round((l.outstanding * l.rate) / 1200);
  }
  return rows;
}
export async function loanSchedule(db: Db, id: number) {
  const l = (await loans(db)).find((x) => x.id === id) ?? (await get(db, 'loans', id, 'Loan'));
  return { loan: l, schedule: amortise(l.outstanding, l.rate, l.emi || 0, l.next_date) };
}

export async function people(db: Db) {
  const rows = await db.q(`select p.*, coalesce(sum(d.delta),0)::bigint balance, max(d.date) last,
    coalesce(sum(d.delta) filter (where d.kind='shared'),0)::bigint shared,
    coalesce(sum(d.delta) filter (where d.kind='reimbursement'),0)::bigint reimbursement,
    coalesce(sum(d.delta) filter (where d.kind='loan'),0)::bigint loan
    from people p left join v_dues d on d.person_id=p.id group by p.id, p.user_id order by p.archived, abs(coalesce(sum(d.delta),0)) desc, p.name`);
  const entries = await db.q(`select d.id, d.txn_id, d.person_id, p.name person, d.delta, d.kind, d.due_date, d.date, d.payee, d.note, d.txn_kind,
    (select string_agg(coalesce(i.name,s.label), ', ') from splits s left join items i on i.id=s.item_id where s.txn_id=d.txn_id) what
    from v_dues d join people p on p.id=d.person_id order by d.date, d.id`);
  // Settle oldest claims first within each person and kind.
  const open: any[] = [];
  const groups = new Map<string, any[]>();
  for (const e of entries) { const k = e.person_id + e.kind; groups.set(k, [...(groups.get(k) ?? []), e]); }
  for (const list of groups.values()) {
    const net = sum(list, (e) => e.delta);
    if (!net) continue;
    const sign = Math.sign(net);
    let credit = sum(list.filter((e) => Math.sign(e.delta) !== sign), (e) => Math.abs(e.delta));
    for (const e of list.filter((e) => Math.sign(e.delta) === sign)) {
      const a = Math.abs(e.delta), used = Math.min(a, credit);
      credit -= used;
      if (a - used > 0) open.push({ ...e, open: sign * (a - used), age: diffDays(e.date, today()) });
    }
  }
  return { rows, open, history: entries.slice(-200).reverse(), owedToMe: sum(rows, (r) => Math.max(0, r.balance)), iOwe: sum(rows, (r) => Math.max(0, -r.balance)) };
}

export async function rewards(db: Db, month = monthOf(today())) {
  const fx = await fxMap(db);
  const t = today();
  const cs = await db.q(`select * from accounts where type='credit_card' and not archived order by id`);
  const rules = await db.q('select r.*, g.name grp from reward_rules r left join groups g on g.id=r.group_id order by (r.payee is null), r.rate desc');
  const reds = await db.q('select * from redemptions order by date desc');
  const spend = await db.q(`select s.account_id, to_char(s.date,'YYYY-MM') m, s.date, s.group_id, lower(s.payee) payee, s.gross, s.rate, s.kind from v_splits s join accounts a on a.id=s.account_id
    where a.type='credit_card' and s.kind in ('expense','refund') and s.bucket='spend'`);
  const match = (rs: any[], group: number | null, payee: string) => rs.find((r) => (!r.group_id || r.group_id === group) && (!r.payee || payee.includes(r.payee.toLowerCase())));
  const out = cs.map((c) => {
    const rs = rules.filter((r) => r.account_id === c.id);
    const mine = spend.filter((s) => s.account_id === c.id);
    const earned: Record<string, number> = {};
    const used: Record<string, number> = {};
    for (const s of mine) {
      const v = s.gross * s.rate * (s.kind === 'refund' ? -1 : 1);
      const r = match(rs, s.group_id, s.payee);
      let e = (v * (r ? r.rate : c.reward_rate || 0)) / 100;
      if (r?.monthly_cap) { const k = r.id + s.m; e = Math.min(e, Math.max(0, r.monthly_cap - (used[k] || 0))); used[k] = (used[k] || 0) + e; }
      earned[s.m] = (earned[s.m] || 0) + e;
    }
    let yearStart = `${t.slice(0, 4)}-01-01`;
    if (c.anniversary) { yearStart = addMonths(c.anniversary, 12 * (Number(t.slice(0, 4)) - Number(c.anniversary.slice(0, 4)))); if (yearStart > t) yearStart = addMonths(yearStart, -12); }
    const total = Math.round(sum(Object.values(earned), (x) => x));
    const redeemed = sum(reds.filter((r) => r.account_id === c.id), (r) => r.value);
    const pv = c.point_value || 1;
    return { id: c.id, name: c.name, base_rate: c.reward_rate || 0, point_value: pv, rules: rs, month_earned: Math.round(earned[month] || 0), total, redeemed, balance: total - redeemed, points: Math.round((total - redeemed) / 100 / pv),
      month_spend: Math.round(sum(mine.filter((s) => s.m === month), (s) => s.gross * s.rate * (s.kind === 'refund' ? -1 : 1))),
      year_start: yearStart, year_end: addDays(addMonths(yearStart, 12), -1), year_spend: Math.round(sum(mine.filter((s) => s.date >= yearStart), (s) => s.gross * s.rate * (s.kind === 'refund' ? -1 : 1))),
      annual_fee: c.annual_fee ? Math.round(c.annual_fee * fx(c.currency)) : 0, fee_waiver: c.fee_waiver || 0, redemptions: reds.filter((r) => r.account_id === c.id) };
  });
  const groups = await db.q(`select g.id, g.name, coalesce(sum(s.counted),0)::bigint v from groups g join v_splits s on s.group_id=g.id where s.bucket='spend' and s.date between $1 and $2 group by g.id, g.name order by v desc limit 10`, [monthStart(shiftMonth(month, -2)), monthEnd(month)]);
  const best = groups.map((g) => {
    const ranked = out.map((c) => ({ card: c.name, rate: match(c.rules, g.id, '')?.rate ?? c.base_rate })).sort((a, b) => b.rate - a.rate);
    return { group: g.name, monthly: Math.round(g.v / 3), ...ranked[0] };
  }).filter((b) => b.card);
  return { cards: out, best };
}
