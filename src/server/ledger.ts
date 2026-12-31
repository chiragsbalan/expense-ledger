import { Db, bad, notFound } from './db';
import { fmtMoney, isDate, isMonth, sum, today } from '../shared/util';

export const isMoney = (v: any) => Number.isSafeInteger(v) && Math.abs(v) <= 1e14;
export function money(v: any, label = 'Amount', min = 1): number {
  if (!isMoney(v) || v < min) bad(`${label} is invalid`);
  return v;
}
const str = (v: any, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const id = (v: any) => (v === null || v === undefined || v === '' ? null : Number.isInteger(Number(v)) ? Number(v) : bad('Invalid reference'));

export async function get(db: Db, table: string, rid: any, what = 'Record') {
  const n = id(rid);
  if (n === null) bad(`${what} is required`);
  return (await db.one(`select * from ${table} where id=$1`, [n])) ?? notFound(what);
}

export async function fxRate(db: Db, code: string): Promise<number> {
  if (!code || code === 'INR') return 1;
  const r = await db.one('select rate from fx_rates where code=$1', [code]);
  if (!r) bad(`Add an exchange rate for ${code} under Wealth → Currencies first`);
  return r.rate;
}
export async function fxMap(db: Db): Promise<(code: string) => number> {
  const m: Record<string, number> = { INR: 1 };
  for (const r of await db.q('select code, rate from fx_rates')) m[r.code] = r.rate;
  return (c) => m[c] ?? 0;
}

/** Find a system item by name, creating it if the user removed it. */
export async function systemItem(db: Db, name: string, group: string, kind: 'spend' | 'save' | 'income') {
  const found = await db.one(`select i.* from items i join categories c on c.id=i.category_id where lower(i.name)=lower($1) and c.kind=$2 order by i.archived, i.id limit 1`, [name, kind]);
  if (found) return found;
  const grp = (await db.one('select * from groups where lower(name)=lower($1)', [group])) ?? (await db.insert('groups', { name: group }));
  const cat = (await db.one('select * from categories where kind=$1 order by essential desc, sort, id limit 1', [kind]))
    ?? (await db.insert('categories', { name: kind === 'save' ? 'Savings' : kind === 'income' ? 'Income' : 'Mandatory', kind, essential: kind === 'spend' }));
  return db.insert('items', { name, icon: grp.icon, group_id: grp.id, category_id: cat.id });
}

export interface SplitIn { item_id: number; category_id?: number | null; amount: number; goal_id?: number | null; holding_id?: number | null; units?: number | null; to_account_id?: number | null; exclude_budget?: boolean | null }
export interface TxnIn {
  kind: string; date?: string; amount: number; payee?: string; note?: string;
  account_id?: number | null; to_account_id?: number | null; to_amount?: number | null; rate?: number | null;
  splits?: SplitIn[]; item_id?: number; category_id?: number | null; goal_id?: number | null;
  shares?: { person_id: number; amount: number; kind?: string; due_date?: string | null }[];
  payer_id?: number | null; refund_of?: number | null;
  loan_id?: number | null; interest?: number | null;
  person_id?: number | null; direction?: 'out' | 'in'; due_kind?: string; due_date?: string | null;
  count_saving?: boolean; holding_id?: number | null; units?: number | null; exclude_budget?: boolean | null;
  settle_expense_ids?: number[];
  count_month?: string | null;
}

export const KINDS = ['expense', 'income', 'transfer', 'refund', 'emi', 'person', 'allocate', 'release', 'sell'];

/** Distribute `total` across weights, keeping the exact sum. */
export function apportion(total: number, weights: number[]): number[] {
  const W = sum(weights, (w) => w);
  if (!W) return weights.map(() => 0);
  let acc = 0, given = 0;
  return weights.map((w) => { acc += w; const upto = Math.round((total * acc) / W); const part = upto - given; given = upto; return part; });
}

export async function loanOutstanding(db: Db, loan: any, excludeTxn?: number) {
  const r = await db.one(`select a.opening + coalesce((select sum(delta) from v_moves m where m.account_id=a.id and m.txn_id <> $2),0)::bigint b from accounts a where a.id=$1`, [loan.account_id, excludeTxn ?? 0]);
  return Math.max(0, -(r?.b ?? 0));
}

export async function accountBalance(db: Db, accountId: number, excludeTxnId = 0): Promise<number> {
  const r = await db.one(
    `select a.opening + coalesce((select sum(delta) from v_moves m where m.account_id=a.id and m.txn_id <> $2),0)::bigint b from accounts a where a.id=$1`,
    [accountId, excludeTxnId],
  );
  return r?.b ?? 0;
}

export async function goalsEarmarkedInAccount(db: Db, accountId: number, excludeTxnId = 0): Promise<number> {
  const r = await db.one(
    `select coalesce(sum(gm.delta),0)::bigint v from goal_moves gm
     join txns t on t.id=gm.txn_id and t.deleted_at is null and t.id<>$2
     join goals g on g.id=gm.goal_id and g.account_id=$1`,
    [accountId, excludeTxnId],
  );
  return r?.v ?? 0;
}

export async function goalSaved(db: Db, goalId: number, excludeTxnId = 0): Promise<number> {
  const r = await db.one(
    `select coalesce(sum(gm.delta),0)::bigint v from goal_moves gm
     join txns t on t.id=gm.txn_id and t.deleted_at is null and t.id<>$2 where gm.goal_id=$1`,
    [goalId, excludeTxnId],
  );
  return r?.v ?? 0;
}

const goalEarmarkMap = async (db: Db) => {
  const rows = await db.q(
    `select g.account_id id, coalesce(sum(gm.delta),0)::bigint earmarked from goals g
     join goal_moves gm on gm.goal_id=g.id join txns t on t.id=gm.txn_id and t.deleted_at is null
     where g.account_id is not null group by g.account_id`,
  );
  return new Map<number, number>(rows.map((r) => [r.id, Number(r.earmarked)]));
};

export const CASHLIKE = ['bank', 'cash', 'wallet'];

export async function availableOutflow(db: Db, accountId: number, excludeTxnId = 0): Promise<number> {
  const acct = await get(db, 'accounts', accountId, 'Account');
  const bal = await accountBalance(db, accountId, excludeTxnId);
  if (CASHLIKE.includes(acct.type)) return Math.max(0, bal);
  if (acct.type === 'credit_card' && acct.credit_limit) return Math.max(0, acct.credit_limit - Math.max(0, -bal));
  return Number.MAX_SAFE_INTEGER;
}

/** Block debits that would overdraw cash accounts or exceed a card limit. */
export async function assertOutflow(db: Db, accountId: number, amount: number, excludeTxnId = 0) {
  if (!(amount > 0)) return;
  const acct = await get(db, 'accounts', accountId, 'Account');
  const bal = await accountBalance(db, accountId, excludeTxnId);
  if (CASHLIKE.includes(acct.type)) {
    if (bal < amount) bad(`Not enough in ${acct.name}; only ${fmtMoney(bal, acct.currency)} available`);
    return;
  }
  if (acct.type === 'credit_card' && acct.credit_limit) {
    const owed = Math.max(0, -bal);
    if (owed + amount > acct.credit_limit) bad(`${acct.name} limit exceeded; only ${fmtMoney(acct.credit_limit - owed, acct.currency)} available`);
  }
}

export async function goalEarmarkRoom(db: Db, goal: any, excludeTxnId: number, extraEarmarked = 0, incoming = 0): Promise<number> {
  const held = goal.account_id;
  if (!held) return Number.MAX_SAFE_INTEGER;
  const earmarked = (await goalsEarmarkedInAccount(db, held, excludeTxnId)) + extraEarmarked;
  const balHeld = await accountBalance(db, held, excludeTxnId);
  return Math.max(0, balHeld + incoming - earmarked);
}

export async function listAccounts(db: Db) {
  const fx = await fxMap(db);
  const earmarked = await goalEarmarkMap(db);
  const accounts = await db.q('select * from v_balances order by archived, sort, id');
  return accounts.map((a) => {
    const goal_earmarked = Math.max(0, earmarked.get(a.id) ?? 0);
    return { ...a, goal_earmarked, free_for_goals: a.balance - goal_earmarked, base: Math.round(a.balance * fx(a.currency)) };
  });
}

async function personKindBalance(db: Db, personId: number, kind: string, excludeTxnId: number) {
  const r = await db.one(
    `select coalesce(sum(d.delta),0)::bigint v from dues d join txns t on t.id=d.txn_id and t.deleted_at is null and t.id<>$3 where d.person_id=$1 and d.kind=$2`,
    [personId, kind, excludeTxnId],
  );
  return r?.v ?? 0;
}

async function checkPersonTxn(db: Db, personId: number, direction: string, kind: string, amount: number, excludeTxnId: number) {
  const open = await personKindBalance(db, personId, kind, excludeTxnId);
  if (!open) return;
  const delta = (direction === 'out' ? 1 : -1) * amount;
  if (open > 0 && delta < 0 && -delta > open) bad(`They only owe ${fmtMoney(open)} (${kind.replace('_', ' ')})`);
  if (open < 0 && delta > 0 && delta > -open) bad(`You only owe ${fmtMoney(-open)} (${kind.replace('_', ' ')})`);
}

async function checkGoalHeldEarmark(db: Db, goal: any, earmarkDelta: number, fromId: number | null, destOverride: number | null | undefined, incoming: number, excludeTxnId: number) {
  if (!goal.account_id || earmarkDelta <= 0) return;
  const held = goal.account_id;
  const dest = destOverride || held;
  const from = fromId ?? null;
  const inc = incoming || (from && dest === held && from !== held ? earmarkDelta : 0);
  const box = await get(db, 'accounts', held, 'Account');
  const earmarked = await goalsEarmarkedInAccount(db, held, excludeTxnId);
  const balHeld = await accountBalance(db, held, excludeTxnId);
  const free = balHeld + inc - earmarked;
  if (earmarkDelta > free) {
    const msg = earmarked > 0
      ? `Only ${fmtMoney(free, box.currency)} is unallocated in ${box.name}; goals already earmark ${fmtMoney(earmarked, box.currency)}.`
      : `Not enough in ${box.name}; only ${fmtMoney(free, box.currency)} available.`;
    bad(msg);
  }
}

async function checkGoalSpend(db: Db, goalId: number, spendDelta: number, excludeTxnId: number, name?: string) {
  if (spendDelta <= 0) return;
  const saved = await goalSaved(db, goalId, excludeTxnId);
  if (spendDelta > saved) {
    const g = name || (await get(db, 'goals', goalId, 'Goal')).name;
    bad(`Only ${fmtMoney(saved)} is earmarked in ${g}`);
  }
}

async function checkGoalAllocate(db: Db, goal: any, amount: number, fromId: number | null | undefined, toOverride: number | null | undefined, excludeTxnId: number) {
  const held = goal.account_id;
  const dest = toOverride || held;
  const from = fromId ?? null;
  if (from && dest && from !== dest) await assertOutflow(db, from, amount, excludeTxnId);
  if (held) await checkGoalHeldEarmark(db, goal, amount, from, dest, from && dest === held && from !== held ? amount : 0, excludeTxnId);
}

async function checkGoalRelease(db: Db, goal: any, amount: number, intoId: number | null | undefined, toOverride: number | null | undefined, excludeTxnId: number) {
  const saved = await goalSaved(db, goal.id, excludeTxnId);
  if (amount > saved) bad(`Only ${fmtMoney(saved)} is earmarked in ${goal.name}`);
  const held = toOverride || goal.account_id;
  const into = intoId ?? null;
  if (into && held && into !== held) await assertOutflow(db, held, amount, excludeTxnId);
}

export async function saveTxn(db: Db, input: TxnIn, opts: { id?: number; source?: string } = {}) {
  if (!input || typeof input !== 'object') bad('Invalid transaction');
  const kind = input.kind;
  if (!KINDS.includes(kind)) bad('Unknown transaction type');
  const date = input.date || today();
  if (!isDate(date)) bad('Invalid date');
  const amount = money(input.amount);
  const ex = opts.id ?? 0;

  const moves: { account_id: number; delta: number }[] = [];
  const splits: any[] = [];
  const dues: any[] = [];
  const gmoves: any[] = [];
  const trades: any[] = [];

  const payer = kind === 'expense' && input.payer_id ? await get(db, 'people', input.payer_id, 'Person') : null;
  const optionalAcct = kind === 'allocate' || kind === 'release';
  const acct = payer || (optionalAcct && !input.account_id) ? null : await get(db, 'accounts', input.account_id, 'Account');
  const currency = acct?.currency ?? 'INR';
  let rate = 1;
  if (currency !== 'INR') rate = input.rate && Number(input.rate) > 0 && Number.isFinite(Number(input.rate)) ? Number(input.rate) : await fxRate(db, currency);
  const toBase = (v: number) => Math.round(v * rate);
  const base = toBase(amount);
  let toAcct: any = null, loanId: number | null = null, refundOf: number | null = null;
  let payee = str(input.payee, 120);

  const credit = async (target: any, gross: number, explicit?: number | null) => {
    let v = gross;
    if (target.currency !== currency) v = explicit ? money(explicit, 'Received amount') : Math.round(toBase(gross) / (await fxRate(db, target.currency)));
    moves.push({ account_id: target.id, delta: v });
    return v;
  };
  const buy = async (h: any, gross: number, units?: number | null) => {
    const inH = h.currency === currency ? gross : Math.round(toBase(gross) / (await fxRate(db, h.currency)));
    let u = Number(units) || 0;
    if (u < 0 || !Number.isFinite(u)) bad('Units are invalid');
    if (!u) {
      if (!h.price) bad(`Enter units or set a price for ${h.name}`);
      u = inH / 100 / h.price;
    }
    trades.push({ holding_id: h.id, date, kind: 'buy', units: u, amount: inH });
  };

  const loadSplits = async () => {
    let list: SplitIn[] = input.splits?.length ? input.splits : input.item_id ? [{ item_id: input.item_id, category_id: input.category_id, amount, goal_id: input.goal_id, holding_id: input.holding_id, units: input.units, to_account_id: input.to_account_id, exclude_budget: input.exclude_budget }] : [];
    if (!Array.isArray(list) || !list.length) bad('Choose an item');
    if (list.length > 50) bad('Too many parts');
    const out: { s: SplitIn; item: any; cat: any }[] = [];
    for (const s of list) {
      money(s.amount, 'Part amount');
      const item = await get(db, 'items', s.item_id, 'Item');
      const cat = await get(db, 'categories', s.category_id || item.category_id, 'Category');
      if ((kind === 'income') !== (cat.kind === 'income')) bad(kind === 'income' ? 'Choose an income item' : `${cat.name} is an income category`);
      out.push({ s, item, cat });
    }
    if (sum(out, (o) => o.s.amount) !== amount) bad('The parts must add up to the total');
    return out;
  };

  if (kind === 'expense') {
    const list = await loadSplits();
    const shares = Array.isArray(input.shares) ? input.shares : [];
    if (payer && shares.length) bad('When someone else paid, enter only your own share');
    let shared = 0;
    for (const sh of shares) {
      const p = await get(db, 'people', sh.person_id, 'Person');
      shared += money(sh.amount, 'Share');
      if (sh.due_date && !isDate(sh.due_date)) bad('Invalid due date');
      dues.push({ person_id: p.id, delta: toBase(sh.amount), kind: sh.kind === 'reimbursement' || (!sh.kind && p.kind === 'employer') ? 'reimbursement' : 'shared', due_date: sh.due_date || null });
    }
    if (shared > amount) bad("Other people's shares exceed the total");
    const mine = apportion(toBase(amount - shared), list.map((o) => o.s.amount));
    for (let i = 0; i < list.length; i++) {
      const { s, item, cat } = list[i];
      const goal = s.goal_id ? await get(db, 'goals', s.goal_id, 'Goal') : null;
      if (goal && cat.kind === 'save') {
        const dest = s.to_account_id || (!s.holding_id && goal.account_id) || null;
        const incoming = dest && dest !== acct?.id && acct ? s.amount : 0;
        await checkGoalHeldEarmark(db, goal, mine[i], acct?.id ?? null, dest, incoming, ex);
      } else if (goal && cat.kind === 'spend') await checkGoalSpend(db, goal.id, mine[i], ex, goal.name);
    }
    if (!payer && acct) await assertOutflow(db, acct.id, amount, ex);
    if (payer) dues.push({ person_id: payer.id, delta: -base, kind: 'shared', due_date: null });
    else moves.push({ account_id: acct.id, delta: -amount });
    for (let i = 0; i < list.length; i++) {
      const { s, item, cat } = list[i];
      const goal = s.goal_id ? await get(db, 'goals', s.goal_id, 'Goal') : null;
      const row: any = { item_id: item.id, category_id: cat.id, gross: s.amount, counted: mine[i], bucket: cat.kind, goal_id: goal?.id ?? null, exclude_budget: !!s.exclude_budget };
      if (cat.kind === 'save') {
        if (goal) gmoves.push({ goal_id: goal.id, delta: mine[i] });
        if (s.holding_id) {
          const h = await get(db, 'holdings', s.holding_id, 'Holding');
          row.holding_id = h.id;
          await buy(h, s.amount, s.units);
        } else if (s.to_account_id && acct && s.to_account_id !== acct.id) {
          await credit(await get(db, 'accounts', s.to_account_id, 'Account'), s.amount);
        }
        row.exclude_budget = false;
      } else if (goal) {
        gmoves.push({ goal_id: goal.id, delta: -mine[i] });
        row.exclude_budget = s.exclude_budget ?? true;
      }
      splits.push(row);
    }
  } else if (kind === 'income') {
    const list = await loadSplits();
    moves.push({ account_id: acct.id, delta: amount });
    const parts = apportion(base, list.map((o) => o.s.amount));
    list.forEach(({ s, item, cat }, i) => splits.push({ item_id: item.id, category_id: cat.id, gross: s.amount, counted: parts[i], bucket: 'income' }));
  } else if (kind === 'refund') {
    let orig: any[] = [];
    if (input.refund_of) {
      const o = await get(db, 'txns', input.refund_of, 'Original transaction');
      if (o.kind !== 'expense' || o.id === opts.id) bad('Refunds can only be linked to an expense');
      refundOf = o.id;
      orig = await db.q('select * from splits where txn_id=$1 order by id', [o.id]);
      const prev = await db.one(`select coalesce(sum(base_amount),0)::bigint v from txns where refund_of=$1 and deleted_at is null and id<>$2`, [o.id, opts.id ?? 0]);
      if (prev.v + base > o.base_amount) bad('Refunds would exceed the original payment');
      if (!payee) payee = o.payee;
      if (!input.splits?.length && !input.item_id && orig.length) {
        const parts = apportion(amount, orig.map((s) => s.gross));
        input = { ...input, splits: orig.map((s, i) => ({ item_id: s.item_id, category_id: s.category_id, amount: parts[i], goal_id: s.goal_id, exclude_budget: s.exclude_budget })).filter((s) => s.amount > 0) };
      }
    }
    const list = await loadSplits();
    moves.push({ account_id: acct.id, delta: amount });
    const parts = apportion(base, list.map((o) => o.s.amount));
    for (let i = 0; i < list.length; i++) {
      const { s, item, cat } = list[i];
      const o = orig.find((x) => x.item_id === item.id);
      const goal = s.goal_id ? await get(db, 'goals', s.goal_id, 'Goal') : null;
      if (goal && cat.kind === 'spend') gmoves.push({ goal_id: goal.id, delta: parts[i] });
      splits.push({ item_id: item.id, category_id: cat.id, gross: s.amount, counted: -parts[i], bucket: cat.kind, goal_id: goal?.id ?? null, exclude_budget: s.exclude_budget ?? o?.exclude_budget ?? false });
    }
  } else if (kind === 'transfer') {
    toAcct = await get(db, 'accounts', input.to_account_id, 'Destination account');
    if (toAcct.id === acct.id) bad('Choose two different accounts');
    await assertOutflow(db, acct.id, amount, ex);
    moves.push({ account_id: acct.id, delta: -amount });
    await credit(toAcct, amount, input.to_amount);
    splits.push({ gross: amount, counted: 0, bucket: 'neutral', label: 'Transfer' });
  } else if (kind === 'emi') {
    const loan = await get(db, 'loans', input.loan_id, 'Loan');
    loanId = loan.id;
    toAcct = await get(db, 'accounts', loan.account_id, 'Loan account');
    if (toAcct.currency !== currency) bad('Pay EMIs from an account in the same currency');
    if (toAcct.id === acct.id) bad('Choose a different account to pay from');
    const out = await loanOutstanding(db, loan, ex);
    if (out <= 0) bad('This loan is already paid off');
    let interest = input.interest === null || input.interest === undefined ? Math.min(amount, Math.round((out * loan.rate) / 1200)) : money(input.interest, 'Interest', 0);
    if (interest > amount) bad('Interest exceeds the payment');
    const maxPay = interest + out;
    if (amount > maxPay) bad(`Payment exceeds ${fmtMoney(maxPay)} remaining on the loan`);
    const principal = amount - interest;
    await assertOutflow(db, acct.id, amount, ex);
    moves.push({ account_id: acct.id, delta: -amount });
    if (principal) moves.push({ account_id: toAcct.id, delta: principal });
    if (!payee) payee = loan.lender || loan.name;
    if (interest) {
      const nm = loan.kind === 'home' ? 'Home loan interest' : loan.kind === 'education' ? 'Education loan interest' : 'Loan interest';
      const item = input.item_id ? await get(db, 'items', input.item_id, 'Item') : await systemItem(db, nm, 'Loans', 'spend');
      const cat = await get(db, 'categories', input.category_id || item.category_id, 'Category');
      if (cat.kind !== 'spend') bad('Interest must use a spending category');
      splits.push({ item_id: item.id, category_id: cat.id, gross: interest, counted: toBase(interest), bucket: 'spend', label: 'Interest' });
    }
    if (principal) splits.push({ gross: principal, counted: 0, bucket: 'neutral', label: 'Principal' });
    input = { ...input, interest };
  } else if (kind === 'person') {
    const p = await get(db, 'people', input.person_id, 'Person');
    if (input.direction !== 'in' && input.direction !== 'out') bad('Choose a direction');
    const dir: 'in' | 'out' = input.direction === 'in' ? 'in' : 'out';
    const dk = ['loan', 'shared', 'reimbursement'].includes(input.due_kind!) ? input.due_kind! : 'loan';
    if (input.due_date && !isDate(input.due_date)) bad('Invalid due date');
    checkPersonTxn(db, p.id, dir, dk, base, ex);
    const sign = dir === 'out' ? 1 : -1;
    if (sign > 0) await assertOutflow(db, acct.id, amount, ex);
    moves.push({ account_id: acct.id, delta: -sign * amount });
    dues.push({ person_id: p.id, delta: sign * base, kind: dk, due_date: input.due_date || null });
    if (!payee) payee = p.name;
    splits.push({ gross: amount, counted: 0, bucket: 'neutral', label: sign > 0 ? `Paid to ${p.name}` : `Received from ${p.name}` });
  } else if (kind === 'allocate' || kind === 'release') {
    const goal = await get(db, 'goals', input.goal_id, 'Goal');
    const dest = input.to_account_id || goal.account_id;
    if (kind === 'allocate') await checkGoalAllocate(db, goal, amount, acct?.id ?? null, input.to_account_id ?? null, ex);
    else await checkGoalRelease(db, goal, amount, acct?.id ?? null, input.to_account_id ?? null, ex);
    if (acct && dest && dest !== acct.id) {
      toAcct = await get(db, 'accounts', dest, 'Destination account');
      moves.push({ account_id: acct.id, delta: kind === 'allocate' ? -amount : amount });
      await credit(toAcct, kind === 'allocate' ? amount : -amount);
    }
    if (kind === 'allocate') {
      gmoves.push({ goal_id: goal.id, delta: base });
      if (input.count_saving === false) splits.push({ gross: amount, counted: 0, bucket: 'neutral', goal_id: goal.id, label: `Earmarked for ${goal.name}` });
      else {
        const item = input.item_id ? await get(db, 'items', input.item_id, 'Item') : await systemItem(db, 'Goal savings', 'Savings', 'save');
        const cat = await get(db, 'categories', item.category_id, 'Category');
        if (cat.kind !== 'save') bad('Choose a savings item');
        splits.push({ item_id: item.id, category_id: cat.id, gross: amount, counted: base, bucket: 'save', goal_id: goal.id });
      }
    } else {
      gmoves.push({ goal_id: goal.id, delta: -base });
      splits.push({ gross: amount, counted: 0, bucket: 'neutral', goal_id: goal.id, label: `Released from ${goal.name}` });
    }
  } else if (kind === 'sell') {
    const h = await get(db, 'holdings', input.holding_id, 'Holding');
    const u = Number(input.units);
    if (!(u > 0) || !Number.isFinite(u)) bad('Enter the units sold');
    const held = (await db.one(`select coalesce(sum(case when kind='buy' then units else -units end),0) u from v_trades where holding_id=$1 and (txn_id is null or txn_id<>$2)`, [h.id, opts.id ?? 0])).u;
    if (u > held + 1e-6) bad(`You only hold ${+held.toFixed(4)} units`);
    moves.push({ account_id: acct.id, delta: amount });
    const inH = h.currency === currency ? amount : Math.round(base / (await fxRate(db, h.currency)));
    trades.push({ holding_id: h.id, date, kind: 'sell', units: u, amount: inH });
    if (!payee) payee = h.name;
    splits.push({ gross: amount, counted: 0, bucket: 'neutral', holding_id: h.id, label: `Sold ${h.name}` });
  }

  let countMonth: string | null = null;
  if (kind === 'income' && input.count_month != null && input.count_month !== '') {
    if (!isMonth(input.count_month)) bad('Count toward month must be YYYY-MM');
    countMonth = input.count_month;
  }
  const row = {
    date, kind, payee, note: str(input.note), account_id: acct?.id ?? null, to_account_id: toAcct?.id ?? null,
    currency, rate, amount, base_amount: base, payer_id: payer?.id ?? null, refund_of: refundOf, loan_id: loanId,
    count_month: countMonth,
    input: { ...input, date, payee, rate: currency === 'INR' ? undefined : rate, count_month: countMonth ?? undefined },
  };
  let t: any;
  if (opts.id) {
    t = (await db.update('txns', opts.id, row)) ?? notFound('Transaction');
    for (const tb of ['splits', 'moves', 'dues', 'goal_moves', 'trades']) await db.q(`delete from ${tb} where txn_id=$1`, [t.id]);
  } else t = await db.insert('txns', { ...row, source: opts.source ?? null });
  const put = async (tb: string, rows: any[]) => { for (const r of rows) await db.insert(tb, { ...r, txn_id: t.id }); };
  await put('splits', splits); await put('moves', moves); await put('dues', dues); await put('goal_moves', gmoves); await put('trades', trades);
  return t;
}

export interface TxnFilter { q?: string; from?: string; to?: string; kind?: string; account?: string; category?: string; group?: string; item?: string; person?: string; goal?: string; min?: string; max?: string; deleted?: string; limit?: string; offset?: string; bucket?: string }

export function txnWhere(f: TxnFilter) {
  const w: string[] = [f.deleted === '1' ? 't.deleted_at is not null' : 't.deleted_at is null'];
  const p: any[] = [];
  const add = (sql: string, v: any) => { p.push(v); w.push(sql.replaceAll('?', '$' + p.length)); };
  const num = (v?: string) => (v && Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null);
  if (isDate(f.from)) add('t.date >= ?', f.from);
  if (isDate(f.to)) add('t.date <= ?', f.to);
  if (f.kind) add('t.kind = ?', f.kind);
  if (num(f.account)) add('(t.account_id = ? or t.to_account_id = ? or exists(select 1 from moves m where m.txn_id=t.id and m.account_id=?))', num(f.account));
  if (num(f.category)) add('exists(select 1 from splits s where s.txn_id=t.id and s.category_id=?)', num(f.category));
  if (num(f.item)) add('exists(select 1 from splits s where s.txn_id=t.id and s.item_id=?)', num(f.item));
  if (num(f.group)) add('exists(select 1 from splits s join items i on i.id=s.item_id where s.txn_id=t.id and i.group_id=?)', num(f.group));
  if (num(f.goal)) add('exists(select 1 from goal_moves g where g.txn_id=t.id and g.goal_id=?)', num(f.goal));
  if (num(f.person)) add('exists(select 1 from dues d where d.txn_id=t.id and d.person_id=?)', num(f.person));
  if (f.bucket) add('exists(select 1 from splits s where s.txn_id=t.id and s.bucket=?)', f.bucket);
  if (num(f.min) !== null) add('t.base_amount >= ?', num(f.min));
  if (num(f.max) !== null) add('t.base_amount <= ?', num(f.max));
  if (f.q?.trim()) add(`(t.payee ilike ? or t.note ilike ? or exists(select 1 from splits s left join items i on i.id=s.item_id left join groups g on g.id=i.group_id left join categories c on c.id=s.category_id where s.txn_id=t.id and (i.name ilike ? or g.name ilike ? or c.name ilike ? or s.label ilike ?)))`, '%' + f.q.trim().replace(/[\\%_]/g, '\\$&') + '%');
  return { where: w.join(' and '), params: p };
}

const TXN_SELECT = `select t.*, a.name account, b.name to_account, pp.name payer,
  coalesce((select json_agg(json_build_object('id',s.id,'item_id',s.item_id,'item',i.name,'group',g.name,'icon',g.icon,'category_id',s.category_id,'category',c.name,'gross',s.gross,'counted',s.counted,'bucket',s.bucket,'goal_id',s.goal_id,'goal',gl.name,'exclude_budget',s.exclude_budget,'label',s.label) order by s.id)
    from splits s left join items i on i.id=s.item_id left join groups g on g.id=i.group_id left join categories c on c.id=s.category_id left join goals gl on gl.id=s.goal_id where s.txn_id=t.id),'[]') splits,
  coalesce((select json_agg(json_build_object('person_id',d.person_id,'person',p.name,'delta',d.delta,'kind',d.kind,'due_date',d.due_date)) from dues d join people p on p.id=d.person_id where d.txn_id=t.id),'[]') dues,
  (select count(*)::int from attachments x where x.owner_type='txns' and x.owner_id=t.id) attachments
  from txns t left join accounts a on a.id=t.account_id left join accounts b on b.id=t.to_account_id left join people pp on pp.id=t.payer_id`;

export async function listTxns(db: Db, f: TxnFilter) {
  const { where, params } = txnWhere(f);
  const limit = Math.min(Math.max(Number(f.limit) || 100, 1), 1000), offset = Math.max(Number(f.offset) || 0, 0);
  const rows = await db.q(`${TXN_SELECT} where ${where} order by ${f.deleted === '1' ? 't.deleted_at desc' : 't.date desc, t.id desc'} limit ${limit} offset ${offset}`, params);
  const tot = await db.one(`select count(distinct t.id)::int n,
    coalesce(sum(s.counted) filter (where s.bucket='spend'),0)::bigint spend,
    coalesce(sum(s.counted) filter (where s.bucket='save'),0)::bigint save,
    coalesce(sum(s.counted) filter (where s.bucket='income'),0)::bigint income
    from txns t left join splits s on s.txn_id=t.id where ${where}`, params);
  return { rows, total: tot.n, totals: tot };
}
export async function getTxn(db: Db, tid: number) {
  const t = (await db.one(`${TXN_SELECT} where t.id=$1`, [tid])) ?? notFound('Transaction');
  t.refunds = await db.q('select id, date, amount, currency from txns where refund_of=$1 and deleted_at is null', [tid]);
  if (t.kind === 'transfer' && t.to_account_id) {
    t.settle_expense_ids = (await db.q('select expense_txn_id id from card_settlements where settle_txn_id=$1 order by expense_txn_id', [tid])).map((r) => r.id);
  }
  return t;
}

export async function recategorise(db: Db, ids: number[], categoryId?: number | null, itemId?: number | null) {
  if (!Array.isArray(ids) || !ids.length) bad('Select some transactions');
  const item = itemId ? await get(db, 'items', itemId, 'Item') : null;
  const cat = categoryId ? await get(db, 'categories', categoryId, 'Category') : item ? await get(db, 'categories', item.category_id) : bad('Choose a category');
  let changed = 0, skipped = 0;
  for (const tid of ids) {
    const t = await db.one('select * from txns where id=$1 and deleted_at is null', [Number(tid)]);
    if (!t || !['expense', 'income', 'refund', 'emi'].includes(t.kind) || (t.kind === 'income') !== (cat.kind === 'income') || (t.kind === 'emi' && cat.kind !== 'spend')) { skipped++; continue; }
    const inp: TxnIn = { ...t.input };
    const fix = (s: any) => {
      const n = { ...s, category_id: cat.id, item_id: item?.id ?? s.item_id };
      if (cat.kind !== 'save') { n.holding_id = null; n.to_account_id = null; n.units = null; }
      return n;
    };
    if (inp.splits?.length) inp.splits = inp.splits.map(fix);
    else if (t.kind === 'emi') { inp.category_id = cat.id; if (item) inp.item_id = item.id; }
    else Object.assign(inp, fix(inp));
    try { await db.savepoint(() => saveTxn(db, inp, { id: t.id })); changed++; } catch { skipped++; }
  }
  return { changed, skipped };
}

export function csv(rows: any[][]): string {
  const cell = (v: any) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

export async function txnsCsv(db: Db, f: TxnFilter) {
  const { where, params } = txnWhere(f);
  const rows = await db.q(`select t.id, t.date, t.kind, t.payee, t.note, a.name account, b.name to_account, t.currency, s.gross, s.counted, s.bucket, s.label, s.exclude_budget,
    i.name item, g.name grp, c.name category, gl.name goal
    from txns t join splits s on s.txn_id=t.id left join accounts a on a.id=t.account_id left join accounts b on b.id=t.to_account_id
    left join items i on i.id=s.item_id left join groups g on g.id=i.group_id left join categories c on c.id=s.category_id left join goals gl on gl.id=s.goal_id
    where ${where} order by t.date, t.id, s.id`, params);
  const counts: Record<string, string> = { spend: 'Spending', save: 'Set aside', income: 'Income', neutral: 'Not counted' };
  return csv([['ID', 'Date', 'Type', 'Payee', 'Note', 'Account', 'To account', 'Item', 'Group', 'Category', 'Currency', 'Amount', 'Counts as', 'Counted (INR)', 'Goal', 'Excluded from budget'],
    ...rows.map((r) => [r.id, r.date, r.kind, r.payee, r.note, r.account, r.to_account, r.item ?? r.label, r.grp, r.category, r.currency, r.gross / 100, counts[r.bucket], r.counted / 100, r.goal, r.exclude_budget ? 'yes' : ''])]);
}
