import { Db, bad } from './db';
import { addMonths, diffDays, fmtMoney, monthsToTarget, requiredMonthly, today } from '../shared/util';
import { accountBalance, apportion, assertOutflow, availableOutflow, get, goalEarmarkRoom, money, saveTxn } from './ledger';
import { averages } from './routine';

export async function goals(db: Db) {
  const t = today();
  const avg = await averages(db);
  const rows = await db.q(`select g.*, a.name account,
    coalesce((select sum(delta) from v_goal_moves m where m.goal_id=g.id),0)::bigint saved,
    coalesce((select sum(delta) from v_goal_moves m where m.goal_id=g.id and delta>0 and kind<>'refund' and m.date > $1),0)::bigint recent,
    (select min(date) from v_goal_moves m where m.goal_id=g.id) first
    from goals g left join accounts a on a.id=g.account_id order by g.archived, g.priority, g.target_date nulls last, g.id`, [addMonths(t, -3)]);
  const monthlyNeed = avg.essential || avg.spend;
  return {
    avg, monthlyNeed,
    rows: rows.map((g) => {
      const target = g.kind === 'emergency' && !g.target ? Math.round(monthlyNeed * (g.cover_months || 6)) : g.target || 0;
      const span = g.first ? Math.min(3, Math.max(1, diffDays(g.first, t) / 30.44)) : 1;
      const pace = Math.round(g.recent / span);
      const rate = g.monthly || pace;
      const ret = g.expected_return || 0;
      const eta = monthsToTarget(g.saved, target, rate, ret);
      const left = g.target_date ? Math.max(0, Math.round(diffDays(t, g.target_date) / 30.44)) : null;
      const need = left === null ? null : requiredMonthly(g.saved, target, left, ret);
      const remaining = Math.max(0, target - g.saved);
      const status = target > 0 && remaining === 0 ? 'done' : left === null ? 'open' : g.target_date < t ? 'overdue' : rate >= (need ?? 0) * 0.98 ? 'ontrack' : 'behind';
      return { ...g, effective_target: target, auto_target: g.kind === 'emergency' && !g.target, pace, rate, remaining, eta, eta_date: eta === null ? null : addMonths(t, eta), months_left: left, need, status, cover: g.kind === 'emergency' && monthlyNeed ? g.saved / monthlyNeed : null };
    }),
  };
}

async function proposeEmptyReason(db: Db, all: any[], open: any[], fromAccountId: number | null | undefined, amount: number) {
  if (!all.length) return { code: 'no_goals', message: 'Add a goal first, then try again.' };
  const active = all.filter((g) => !g.archived);
  if (!active.length) return { code: 'all_archived', message: 'All your goals are archived. Restore one or add a new goal.' };
  if (!open.length) return { code: 'all_reached', message: 'Every active goal has already reached its target.' };
  if (fromAccountId) {
    const acct = await get(db, 'accounts', fromAccountId, 'Account');
    const avail = await availableOutflow(db, fromAccountId, 0);
    if (avail <= 0) return { code: 'from_empty', message: `Can't take money from ${acct.name} — ${fmtMoney(0, acct.currency)} available there.` };
    const needsMove = open.some((g) => g.account_id && g.account_id !== fromAccountId);
    if (needsMove && avail < amount) {
      return { code: 'from_insufficient', message: `Only ${fmtMoney(avail, acct.currency)} is available in ${acct.name}, but you asked to allocate ${fmtMoney(amount, acct.currency)}.` };
    }
  }
  if (open.some((g) => !g.account_id)) {
    return { code: 'blocked', message: "Can't allocate to any goal right now. Try Add money on a single goal, or check your amounts." };
  }
  let anyRoom = false;
  let tight: any = null;
  for (const g of open) {
    const room = await goalEarmarkRoom(db, g, 0, 0, fromAccountId && fromAccountId !== g.account_id ? amount : 0);
    if (room > 0) anyRoom = true;
    else if (!tight) tight = g;
  }
  if (!anyRoom && tight) {
    const name = tight.account || 'the held account';
    const bal = await accountBalance(db, tight.account_id, 0);
    const broke = bal <= 0;
    return {
      code: broke ? 'held_no_cash' : 'held_full',
      message: broke
        ? `Can't allocate — ${name} has no cash left to earmark. Add money to that account first, or pick a from account that has funds.`
        : `Can't earmark more in ${name} — every rupee there is already assigned to goals.`,
    };
  }
  return { code: 'blocked', message: "Can't allocate to any goal with the current limits. Try a smaller amount or a different from account." };
}

/** Propose how to split an amount across goals. */
export async function proposeAllocation(db: Db, amount: number, strategy: string, fromAccountId?: number | null) {
  money(amount);
  const all = (await goals(db)).rows;
  const open = all.filter((g) => !g.archived && g.remaining > 0);
  const out = new Map<number, number>(open.map((g) => [g.id, 0]));
  const heldPending = new Map<number, number>();
  let left = amount;
  let outLeft = fromAccountId ? await availableOutflow(db, fromAccountId, 0) : Number.MAX_SAFE_INTEGER;

  const give = async (g: any, v: number) => {
    if (left <= 0 || v <= 0) return;
    let x = Math.min(v, left, g.remaining - out.get(g.id)!);
    if (fromAccountId && g.account_id && fromAccountId !== g.account_id) x = Math.min(x, outLeft);
    if (g.account_id) {
      const incoming = fromAccountId && fromAccountId !== g.account_id ? x : 0;
      x = Math.min(x, await goalEarmarkRoom(db, g, 0, heldPending.get(g.account_id) || 0, incoming));
    }
    if (x <= 0) return;
    out.set(g.id, out.get(g.id)! + x);
    left -= x;
    if (fromAccountId && g.account_id && fromAccountId !== g.account_id) outLeft -= x;
    if (g.account_id) heldPending.set(g.account_id, (heldPending.get(g.account_id) || 0) + x);
  };

  if (strategy === 'even' || strategy === 'weighted') {
    for (let pass = 0; pass < 10 && left > 0; pass++) {
      const o = open.filter((g) => out.get(g.id)! < g.remaining);
      if (!o.length) break;
      const parts = apportion(left, o.map((g) => (strategy === 'even' ? 1 : 6 - (g.priority || 2))));
      for (let i = 0; i < o.length; i++) await give(o[i], parts[i]);
    }
  } else {
    for (const g of open) await give(g, g.monthly || g.need || 0);
    for (const g of open) await give(g, left);
  }
  const allocations = open.map((g) => ({ goal_id: g.id, name: g.name, amount: out.get(g.id)! })).filter((a) => a.amount > 0);
  const empty_reason = allocations.length ? null : await proposeEmptyReason(db, all, open, fromAccountId ?? null, amount);
  return { allocations, unallocated: left, empty_reason };
}

export async function applyAllocation(db: Db, body: any) {
  const list = (body.allocations ?? []).filter((a: any) => a.amount > 0);
  if (!list.length) bad('Nothing to allocate');
  const from = body.account_id || null;
  if (from) {
    let moveTotal = 0;
    for (const a of list) {
      const g = await get(db, 'goals', a.goal_id, 'Goal');
      if (g.account_id && g.account_id !== from) moveTotal += money(a.amount);
    }
    if (moveTotal > 0) await assertOutflow(db, from, moveTotal, 0);
  }
  for (const a of list) await saveTxn(db, { kind: 'allocate', goal_id: a.goal_id, amount: a.amount, account_id: from, count_saving: body.count_saving !== false, date: body.date, note: 'Allocation' });
  return { count: list.length };
}

export async function rollSinking(db: Db, id: number) {
  const g = await get(db, 'goals', id, 'Goal');
  if (g.kind !== 'sinking' || !g.target_date) bad('Only sinking funds repeat');
  let next = addMonths(g.target_date, g.repeat_months || 12);
  while (next < today()) next = addMonths(next, g.repeat_months || 12);
  return db.update('goals', id, { target_date: next });
}