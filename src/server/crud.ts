import { Db, bad, notFound } from './db';
import { RESOURCES, Field, isHoldingMf } from '../shared/resources';
import { monthPaydayDate, nextOccurrence, emiFor, isDate, isMonth, today, monthStart, monthOf } from '../shared/util';

const MONTHLY_FREQ = new Set(['monthly', 'quarterly', 'halfyearly', 'yearly']);
const monthPayday = (r: any) => (MONTHLY_FREQ.has(r.freq) && (r.when_in_month === 'last' || r.when_in_month === 'penultimate') ? r.when_in_month : null);
import { fxRate, get, isMoney } from './ledger';
import { removeAttachments } from './files';

export function resource(name: string) {
  return Object.prototype.hasOwnProperty.call(RESOURCES, name) ? RESOURCES[name] : notFound('Resource');
}

function clean(f: Field, v: any) {
  const empty = v === null || v === undefined || v === '';
  if (f.type === 'bool') return v === true || v === 'true' || v === 1;
  if (empty) {
    if (f.req) { if (f.def !== undefined) return f.def; bad(`${f.label} is required`); }
    return f.type === 'select' ? f.def ?? null : null;
  }
  switch (f.type) {
    case 'text': return String(v).trim().slice(0, 300);
    case 'textarea': return String(v).slice(0, 5000);
    case 'currency': { const c = String(v).trim().toUpperCase(); if (!/^[A-Z]{3}$/.test(c)) bad('Use a 3-letter currency code'); return c; }
    case 'date': if (!isDate(v)) bad(`${f.label} is not a valid date`); return v;
    case 'select': if (!f.options!.some(([k]) => k === v)) bad(`${f.label} is invalid`); return v;
    case 'ref': { const n = Number(v); if (!Number.isInteger(n)) bad(`${f.label} is invalid`); return n; }
    default: {
      const n = Number(v);
      if (!Number.isFinite(n) || (f.type === 'money' && !isMoney(n)) || (f.type === 'int' && !Number.isInteger(n))) bad(`${f.label} is invalid`);
      if (f.min !== undefined && n < f.min) bad(`${f.label} is too small`);
      if (f.max !== undefined && n > f.max) bad(`${f.label} is too large`);
      if (f.type === 'int' && Math.abs(n) > 2e9) bad(`${f.label} is too large`);
      return n;
    }
  }
}

async function validate(db: Db, name: string, body: any, existing?: any) {
  const r = resource(name);
  const out: any = {};
  for (const f of r.fields) {
    if (f.name in body) out[f.name] = clean(f, body[f.name]);
    else if (!existing) out[f.name] = f.def !== undefined ? f.def : clean(f, null);
    if (f.type === 'ref' && out[f.name]) await get(db, f.ref!, out[f.name], f.label);
  }
  const merged = { ...existing, ...out };
  for (const f of r.fields) {
    if (!f.reqWhen?.(merged)) continue;
    const v = merged[f.name];
    if (v === null || v === undefined || v === '') bad(`${f.label} is required`);
  }
  return out;
}

export const list = (db: Db, name: string) => { const r = resource(name); return db.q(`select * from ${r.table} order by ${r.order ?? 'id'}`); };

async function before(db: Db, name: string, v: any, old: any, body: any) {
  const m = { ...old, ...v };
  const t = today();
  switch (name) {
    case 'categories':
      if (old && v.kind && v.kind !== old.kind && (await db.one('select 1 from splits where category_id=$1 limit 1', [old.id]))) bad('This category is in use, so how it counts cannot change');
      if (m.kind !== 'spend') v.essential = false;
      break;
    case 'accounts':
      await fxRate(db, m.currency);
      if (old && v.currency && v.currency !== old.currency && (await db.one('select 1 from moves where account_id=$1 limit 1', [old.id]))) bad('Currency cannot change once the account has transactions');
      if (old && old.type === 'loan' && v.type && v.type !== 'loan' && (await db.one('select 1 from loans where account_id=$1', [old.id]))) bad('This account belongs to a loan');
      break;
    case 'fx_rates':
      if (m.code === 'INR') bad('INR is the base currency');
      if (await db.one('select 1 from fx_rates where code=$1 and id<>$2', [m.code, old?.id ?? 0])) bad(`${m.code} already exists`);
      v.updated = t;
      break;
    case 'goals':
      if (m.kind === 'sinking' && !m.target_date) bad('A sinking fund needs a target date');
      if (m.kind !== 'emergency' && !m.target) bad('Enter a target amount');
      break;
    case 'holdings':
      if (isHoldingMf(m.asset_class)) v.asset_class = 'mf';
      if (!old && !m.tax_class) v.tax_class = 'equity';
      if (old && v.currency && v.currency !== old.currency && (await db.one('select 1 from trades where holding_id=$1 limit 1', [old.id]))) bad('Currency cannot change once the holding has trades');
      await fxRate(db, m.currency);
      if (v.amfi_code && !/^\d{3,8}$/.test(v.amfi_code)) bad('AMFI scheme codes are numeric');
      if (v.price && (!old || v.price !== old.price) && !body.price_date) v.price_date = t;
      if (v.price && old && v.price !== old.price && body.price_date === old.price_date) v.price_date = t;
      break;
    case 'assets':
      await fxRate(db, m.currency);
      if (!m.valued_on || (old && v.value !== undefined && v.value !== old.value && m.valued_on === old.valued_on)) v.valued_on = t;
      break;
    case 'loans': {
      delete v.account_id;
      if (!m.emi || (old && body.emi === old.emi && (m.rate !== old.rate || m.tenure !== old.tenure || m.principal !== old.principal) && old.emi === emiFor(old.principal, old.rate, old.tenure))) v.emi = emiFor(m.principal, m.rate, m.tenure);
      if (!old) {
        const out = body.outstanding !== undefined && body.outstanding !== null && body.outstanding !== '' ? Number(body.outstanding) : m.principal;
        if (!isMoney(out) || out < 0) bad('Outstanding amount is invalid');
        v.account_id = (await db.insert('accounts', { name: m.name, type: 'loan', opening: -out, sort: 50 })).id;
      } else await db.update('accounts', old.account_id, { name: m.name, archived: !!m.closed });
      break;
    }
    case 'recurring': {
      delete v.next_date;
      const saveLike = m.kind === 'saving' || m.kind === 'sip';
      if (saveLike) v.kind = 'expense';
      const rk = saveLike ? 'expense' : m.kind;
      if (m.kind === 'saving' || m.kind === 'sip') v.category_id = null;
      if (m.kind === 'expense') { v.goal_id = null; v.holding_id = null; v.to_account_id = null; }
      if (m.kind === 'saving') v.holding_id = null;
      if (m.kind === 'sip') v.to_account_id = null;
      if ((rk === 'expense' || m.kind === 'income') && !m.item_id) bad('Choose an item');
      if (m.kind === 'transfer' && (!m.to_account_id || m.to_account_id === m.account_id)) bad('Choose a different destination account');
      if (m.kind === 'emi' && !m.loan_id) bad('Choose a loan');
      if (m.item_id && (rk === 'expense' || m.kind === 'income')) {
        const c = await db.one('select c.kind from items i join categories c on c.id=coalesce($2,i.category_id) where i.id=$1', [m.item_id, m.kind === 'expense' ? m.category_id ?? null : null]);
        if ((c.kind === 'income') !== (m.kind === 'income')) bad(m.kind === 'income' ? 'Choose an income item' : saveLike ? 'Choose a savings item' : 'Choose a spending item');
        if (m.kind === 'saving' && c.kind !== 'save') bad('Choose a savings item');
        if (m.kind === 'sip' && c.kind !== 'save') bad('Choose a savings item');
        if (m.kind === 'expense' && c.kind === 'save') bad('Choose a spending item, or switch type to Savings or SIP');
        if (c.kind !== 'save') { v.holding_id = null; v.to_account_id = null; }
        else if (m.kind === 'sip' && !m.holding_id) bad('Choose which holding this buys into (add one under Wealth first)');
      }
      if (rk !== 'expense') { v.category_id = null; v.goal_id = null; v.holding_id = null; }
      if (m.kind !== 'income') v.count_in_month = null;
      else if (m.count_in_month != null && m.count_in_month !== '' && !isMonth(m.count_in_month)) bad('Count toward month must be YYYY-MM');
      else if (!m.count_in_month) v.count_in_month = null;
      if (m.kind === 'income' || m.kind === 'emi') v.to_account_id = null;
      if (m.kind === 'transfer' || m.kind === 'emi') v.item_id = null;
      if (m.kind !== 'emi') v.loan_id = null;
      if (m.end_date && m.end_date < m.start_date) bad('End date is before the start date');
      if (!MONTHLY_FREQ.has(m.freq)) v.when_in_month = 'custom';
      else if (monthPayday(m)) v.start_date = monthPaydayDate(monthOf(m.start_date || today()), monthPayday(m)!);
      if (!old || m.start_date !== old.start_date || m.freq !== old.freq || m.when_in_month !== old.when_in_month) {
        const payday = monthPayday(m);
        const anchor = Number((v.start_date ?? m.start_date).slice(8));
        const last = old ? (await db.one('select max(due_date) d from occurrences where recurring_id=$1', [old.id])).d : null;
        v.next_date = v.start_date ?? m.start_date;
        if (last) { let n = v.next_date, i = 0; while (n <= last && i++ < 5000) n = nextOccurrence(n, m.freq, anchor, payday); v.next_date = n; }
      }
      break;
    }
    case 'subscriptions':
      delete v.anchor_day;
      if (m.status === 'trial') { if (!m.trial_end) bad('Enter the trial end date'); v.next_renewal = m.trial_end; }
      else if (m.status === 'active' && !m.next_renewal) bad('Enter the next renewal date');
      if (m.auto_post && (!m.item_id || !m.account_id)) bad('Choose an item and account to record renewals');
      { const nr = v.next_renewal ?? m.next_renewal; if (nr && (!old || nr !== old.next_renewal)) v.anchor_day = Number(nr.slice(8)); }
      if (m.end_date) {
        const due = m.status === 'trial' ? m.trial_end : m.next_renewal;
        if (due && m.end_date < due) bad('End date is before the next renewal');
        if (m.end_date < t && ['active', 'trial'].includes(m.status)) v.status = 'cancelled';
      }
      break;
    case 'budgets': {
      for (const s of ['category', 'group', 'item']) { if (m.scope !== s) v[s + '_id'] = null; else if (!m[s + '_id']) bad(`Choose a ${s}`); }
      v.start_date = monthStart(monthOf(m.start_date));
      break;
    }
    case 'wishlist':
      delete v.goal_id;
      if (!m.added_on) v.added_on = t;
      if (v.url && !/^https?:\/\//i.test(v.url)) v.url = 'https://' + v.url;
      break;
    case 'challenges':
      if (m.end_date < m.start_date) bad('End date is before the start date');
      if ((m.kind === 'cap' || m.kind === 'save') && !m.target) bad('Enter a target amount');
      if (m.kind === 'nospend' && !m.target_n) bad('Enter the number of no-spend days');
      if (m.kind === 'count' && (m.target_n === null || m.target_n === undefined)) bad('Enter the maximum number of purchases');
      break;
    case 'reward_rules': case 'redemptions':
      if ((await get(db, 'accounts', m.account_id)).type !== 'credit_card') bad('Choose a credit card');
      break;
  }
  return v;
}

async function history(db: Db, kind: string, ref: number, date: string, value: number) {
  await db.q('delete from price_history where kind=$1 and ref_id=$2 and date=$3', [kind, ref, date]);
  await db.insert('price_history', { kind, ref_id: ref, date, value });
}
export { history };

async function after(db: Db, name: string, row: any, old: any, body: any) {
  if (name === 'subscriptions' && (!old || old.price !== row.price)) await history(db, 'sub', row.id, today(), row.price);
  if (name === 'holdings' && row.price && (!old || old.price !== row.price)) await history(db, 'holding', row.id, row.price_date || today(), row.price);
  if (name === 'assets' && (!old || old.value !== row.value)) await history(db, 'asset', row.id, row.valued_on || today(), row.value);
  if (name === 'holdings' && !old && Number(body.units) > 0) {
    const cost = Number(body.cost) || 0;
    if (!isMoney(cost) || cost < 0) bad('Cost is invalid');
    await db.insert('trades', { holding_id: row.id, date: isDate(body.bought_on) ? body.bought_on : today(), kind: 'buy', units: Number(body.units), amount: cost });
    if (!row.price && cost) { row.price = cost / 100 / Number(body.units); await db.update('holdings', row.id, { price: row.price, price_date: today() }); }
  }
  if (name === 'loans' && !old && body.schedule && row.pay_from) {
    let next = row.start_date;
    while (next < today()) next = nextOccurrence(next, 'monthly', Number(row.start_date.slice(8)));
    await db.insert('recurring', { name: `${row.name} EMI`, kind: 'emi', amount: row.emi, account_id: row.pay_from, loan_id: row.id, freq: 'monthly', start_date: row.start_date, next_date: next, mode: body.schedule === 'auto' ? 'auto' : 'confirm', active: true });
  }
  if (name === 'loans' && row.closed) await db.q('update recurring set active=false where loan_id=$1', [row.id]);
  return row;
}

export async function create(db: Db, name: string, body: any) {
  const v = await before(db, name, await validate(db, name, body ?? {}), null, body ?? {});
  return after(db, name, await db.insert(resource(name).table, v), null, body ?? {});
}
export async function update(db: Db, name: string, id: number, body: any) {
  const r = resource(name);
  const old = await get(db, r.table, id, r.label);
  const v = await before(db, name, await validate(db, name, body ?? {}, old), old, body ?? {});
  return after(db, name, await db.update(r.table, old.id, v), old, body ?? {});
}
const DELETED_TXN_SQL: Record<string, string> = {
  items: `select distinct t.id from txns t join splits s on s.txn_id=t.id where t.deleted_at is not null and s.item_id=$1`,
  categories: `select distinct t.id from txns t join splits s on s.txn_id=t.id where t.deleted_at is not null and s.category_id=$1`,
  groups: `select distinct t.id from txns t join splits s on s.txn_id=t.id join items i on i.id=s.item_id where t.deleted_at is not null and i.group_id=$1`,
};

export async function remove(db: Db, name: string, id: number) {
  const r = resource(name);
  const old = await get(db, r.table, id, r.label);
  if (name === 'accounts') {
    if (old.type === 'loan' && (await db.one('select 1 from loans where account_id=$1 limit 1', [old.id])))
      bad('This account belongs to a loan. Mark the loan closed instead.');
    if (await db.one(`select 1 from txns where deleted_at is null and (account_id=$1 or to_account_id=$1) limit 1`, [old.id]))
      bad('This account still has transactions. Delete or move them first, or archive the account instead.');
    if (await db.one(`select 1 from recurring where account_id=$1 or to_account_id=$1 limit 1`, [old.id]))
      bad('A recurring entry uses this account. Change its account under Recurring, or delete the entry.');
    await db.q('update goals set account_id=null where account_id=$1', [old.id]);
    await db.q('update subscriptions set account_id=null where account_id=$1', [old.id]);
    await db.q('update loans set pay_from=null where pay_from=$1', [old.id]);
  }
  if (name === 'fx_rates') {
    const used = await db.one('select 1 from accounts where currency=$1 union all select 1 from holdings where currency=$1 union all select 1 from assets where currency=$1 limit 1', [old.code]);
    if (used) bad(`${old.code} is in use`);
  }
  // Soft-deleted transactions stay for 30-day undo, but they should not block deleting an unused item or category.
  const purged = DELETED_TXN_SQL[name] ? (await db.q(DELETED_TXN_SQL[name], [old.id])).map((x: any) => x.id) : [];
  if (name === 'accounts') {
    const more = await db.q(`select id from txns where deleted_at is not null and (account_id=$1 or to_account_id=$1)`, [old.id]);
    for (const t of more) if (!purged.includes(t.id)) purged.push(t.id);
  }
  try {
    await db.savepoint(async () => {
      for (const tid of purged) await db.q('delete from txns where id=$1', [tid]);
      await db.q(`delete from ${r.table} where id=$1`, [old.id]);
      if (name === 'loans') { await db.q('delete from recurring where loan_id is null and kind=$1', ['emi']); await db.q('delete from accounts where id=$1', [old.account_id]); }
    });
  } catch (e: any) {
    if (e.code === '23503') bad(`This ${r.label.toLowerCase()} is still used by existing records. ${'archived' in old ? 'Archive it instead.' : name === 'loans' ? 'Mark it closed instead.' : 'Remove those first.'}`);
    throw e;
  }
  for (const tid of purged) await removeAttachments(db, 'txns', tid);
  const hk = { subscriptions: 'sub', holdings: 'holding', assets: 'asset' }[name as string];
  if (hk) await db.q('delete from price_history where kind=$1 and ref_id=$2', [hk, old.id]);
  if (r.attach) await removeAttachments(db, name, old.id);
  return { ok: true };
}
