import assert from 'assert/strict';
import { asUser, pool, sys } from '../src/server/db';
import { createUser } from '../src/server/auth';
import { handle } from '../src/server/api';
import * as L from '../src/server/ledger';
import * as crud from '../src/server/crud';
import * as R from '../src/server/routine';
import * as G from '../src/server/goals';
import * as C from '../src/server/credit';
import * as W from '../src/server/wealth';
import * as P from '../src/server/planning';
import * as I from '../src/server/insights';
import { runUserJobs } from '../src/server/jobs';
import { addDays, addMonths, emiFor, monthOf, monthStart, monthPaydayDate, parseMoney, shiftMonth, today, fmtMoney } from '../src/shared/util';
import { periodBounds, periodForDate } from '../src/shared/period';
import { setSetting } from '../src/server/db';

const rs = (n: number) => n * 100;
let passed = 0;
async function test(name: string, fn: () => any) {
  try { await fn(); passed++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name); throw e; }
}

async function main() {
  const sfx = Date.now().toString(36);
  const u1 = await createUser('t1' + sfx, 'One', 'password1234');
  const u2 = await createUser('t2' + sfx, 'Two', 'password1234');
  const t = today(), m = monthOf(t), d1 = monthStart(m);

  await test('utilities', () => {
    assert.equal(parseMoney('1,200.50'), 120050);
    assert.equal(parseMoney('100+50'), 15000);
    assert.equal(parseMoney('abc'), null);
    assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonths('2026-02-28', 1, 31), '2026-03-31');
    assert.equal(Math.round(emiFor(1000000, 10, 120)), 13215);
    assert.equal(fmtMoney(rs(10000000), 'INR', { compact: true }), '₹1 Cr');
    assert.deepEqual(L.apportion(100, [1, 1, 1]).reduce((a, b) => a + b), 100);
    const decPay = monthPaydayDate('2025-12', 'penultimate');
    const jan = periodBounds('2026-01', { anchor: 'penultimate' });
    assert.ok(decPay >= jan.from && decPay <= jan.to, 'December payday falls in January planning month');
    assert.equal(periodForDate(decPay, { anchor: 'penultimate' }), '2026-01');
  });

  await asUser(u1.id, async (db) => {
    const item = async (n: string) => (await db.one('select id from items where name=$1', [n])).id;
    const cat = async (n: string) => (await db.one('select id from categories where name=$1', [n])).id;
    const [bank, cash] = await db.q('select id from accounts order by sort');
    const bal = async (id: number) => (await db.one('select balance from v_balances where id=$1', [id])).balance;
    const tot = () => R.totals(db, d1, t);
    const N = await cat('Non-mandatory');
    await db.update('accounts', bank.id, { opening: rs(100000) });
    const ex = async (n: string, a: number, extra: any = {}) => L.saveTxn(db, { kind: 'expense', date: t, account_id: bank.id, item_id: await item(n), amount: rs(a), ...extra });

    await test('plan example adds up', async () => {
      const sipFund = await crud.create(db, 'holdings', { name: 'Plan SIP', price: 100, units: 0, cost: 0, bought_on: t });
      await ex('Auto', 120); await ex('Auto', 250, { category_id: N }); await ex('Metro', 60);
      await ex('Groceries', 1800); await ex('Food delivery', 450); await ex('Index fund SIP', 5000, { holding_id: sipFund.id });
      const x = await tot();
      assert.equal(x.spend, rs(2680)); assert.equal(x.save, rs(5000)); assert.equal(x.essential, rs(1980));
      assert.equal(await bal(bank.id), rs(100000 - 7680));
    });
    await test('splits must add up', async () => {
      const a = await item('Auto'), g = await item('Groceries');
      await assert.rejects(L.saveTxn(db, { kind: 'expense', account_id: bank.id, amount: rs(100), splits: [{ item_id: a, amount: rs(60) }, { item_id: g, amount: rs(30) }] }));
      const s = await L.saveTxn(db, { kind: 'expense', account_id: bank.id, amount: rs(100), splits: [{ item_id: a, amount: rs(60) }, { item_id: g, amount: rs(40) }] });
      await db.q('update txns set deleted_at=now() where id=$1', [s.id]);
      assert.equal((await tot()).spend, rs(2680));
    });
    await test('transfers are neutral', async () => {
      await L.saveTxn(db, { kind: 'transfer', account_id: bank.id, to_account_id: cash.id, amount: rs(2000) });
      assert.equal(await bal(cash.id), rs(2000)); assert.equal((await tot()).spend, rs(2680));
    });
    await test('goals: fund, spend, exclude from budget', async () => {
      const g = await crud.create(db, 'goals', { name: 'Trip', target: rs(20000), target_date: addMonths(t, 10), monthly: rs(1000) });
      await L.saveTxn(db, { kind: 'allocate', goal_id: g.id, amount: rs(3000) });
      assert.equal((await tot()).save, rs(8000));
      await crud.create(db, 'budgets', { scope: 'all', amount: rs(10000), start_date: d1 });
      await ex('Holidays', 1000, { goal_id: g.id });
      assert.equal((await tot()).spend, rs(3680));
      assert.equal((await R.budgets(db))[0].spent, rs(2680));
      assert.equal((await G.goals(db)).rows[0].saved, rs(2000));
      const p = await G.proposeAllocation(db, rs(5000), 'priority');
      assert.equal(p.allocations[0].amount, rs(5000));
    });
    await test('goal allocate cannot exceed held account balance', async () => {
      const pot = await crud.create(db, 'accounts', { name: 'Pot', type: 'bank', opening: rs(15000) });
      const g = await crud.create(db, 'goals', { name: 'Big trip', target: rs(50000), account_id: pot.id });
      await L.saveTxn(db, { kind: 'allocate', goal_id: g.id, amount: rs(10000), account_id: pot.id });
      await assert.rejects(L.saveTxn(db, { kind: 'allocate', goal_id: g.id, amount: rs(10000), account_id: pot.id }));
      const thin = await crud.create(db, 'accounts', { name: 'Thin', type: 'bank', opening: rs(1000) });
      await assert.rejects(L.saveTxn(db, { kind: 'allocate', goal_id: g.id, amount: rs(5000), account_id: thin.id }));
    });
    await test('cannot spend from a goal or overdraw cash', async () => {
      const pot = await crud.create(db, 'accounts', { name: 'Small', type: 'bank', opening: rs(5000) });
      const g = await crud.create(db, 'goals', { name: 'Trip', target: rs(20000), account_id: pot.id });
      const food = await item('Food');
      await L.saveTxn(db, { kind: 'allocate', goal_id: g.id, amount: rs(2000), account_id: pot.id });
      await assert.rejects(ex('Food', 3000, { goal_id: g.id, account_id: pot.id }));
      await assert.rejects(L.saveTxn(db, { kind: 'transfer', account_id: pot.id, to_account_id: bank.id, amount: rs(5001) }));
      await assert.rejects(L.saveTxn(db, { kind: 'expense', account_id: pot.id, amount: rs(6000), item_id: food }));
    });
    await test('person settlement cannot exceed open balance', async () => {
      const f = await crud.create(db, 'people', { name: 'Ravi' });
      await ex('Tea', 100, { shares: [{ person_id: f.id, amount: rs(100) }] });
      await assert.rejects(L.saveTxn(db, { kind: 'person', person_id: f.id, direction: 'in', due_kind: 'shared', account_id: bank.id, amount: rs(200) }));
    });
    await test('shared expenses, settlement and refunds', async () => {
      const f = await crud.create(db, 'people', { name: 'Asha' });
      const before = (await tot()).spend;
      const e = await ex('Dining out', 900, { shares: [{ person_id: f.id, amount: rs(600) }] });
      assert.equal((await tot()).spend - before, rs(300));
      assert.equal((await C.people(db)).owedToMe, rs(600));
      await L.saveTxn(db, { kind: 'person', person_id: f.id, direction: 'in', due_kind: 'shared', account_id: bank.id, amount: rs(600) });
      assert.equal((await C.people(db)).owedToMe, 0);
      await ex('Cab', 200, { account_id: null, payer_id: f.id });
      assert.equal((await C.people(db)).iOwe, rs(200));
      await L.saveTxn(db, { kind: 'refund', refund_of: e.id, account_id: bank.id, amount: rs(100) });
      assert.equal((await tot()).spend - before, rs(400));
      await assert.rejects(L.saveTxn(db, { kind: 'refund', refund_of: e.id, account_id: bank.id, amount: rs(900) }));
    });
    await test('EMI splits interest and principal', async () => {
      const l = await crud.create(db, 'loans', { name: 'Car', kind: 'vehicle', principal: rs(120000), rate: 12, tenure: 12, start_date: t, pay_from: bank.id });
      const before = (await tot()).spend;
      await L.saveTxn(db, { kind: 'emi', loan_id: l.id, account_id: bank.id, amount: rs(10000) });
      assert.equal((await tot()).spend - before, rs(10000));
      assert.equal((await C.loans(db))[0].outstanding, rs(111200));
    });
    await test('card spend counts when the bill is paid', async () => {
      const card = await crud.create(db, 'accounts', { name: 'Paytest', type: 'credit_card', credit_limit: rs(50000) });
      const before = (await tot()).spend;
      await ex('Tea', 400, { account_id: card.id });
      assert.equal((await tot()).spend, before);
      await L.saveTxn(db, { kind: 'transfer', account_id: bank.id, to_account_id: card.id, amount: rs(400) });
      assert.equal((await tot()).spend, before + rs(400));
    });
    await test('card payment can link settled charges', async () => {
      const card = await crud.create(db, 'accounts', { name: 'Settle', type: 'credit_card', credit_limit: rs(50000) });
      const e1 = await ex('Snack', 300, { account_id: card.id });
      const e2 = await ex('Snack', 200, { account_id: card.id });
      assert.equal((await C.unsettledCardCharges(db, card.id)).length, 2);
      const pay1 = await L.saveTxn(db, { kind: 'transfer', account_id: bank.id, to_account_id: card.id, amount: rs(300) });
      await C.syncCardSettlements(db, pay1.id, [e1.id], pay1);
      const left = await C.unsettledCardCharges(db, card.id);
      assert.equal(left.length, 1);
      assert.equal(left[0].id, e2.id);
      const pay2 = await L.saveTxn(db, { kind: 'transfer', account_id: bank.id, to_account_id: card.id, amount: rs(200) });
      await C.syncCardSettlements(db, pay2.id, [e2.id], pay2);
      assert.equal((await C.unsettledCardCharges(db, card.id)).length, 0);
    });
    await test('planning month income', async () => {
      await setSetting(db, 'planningPeriod', { anchor: 'penultimate' });
      const pay = monthPaydayDate(shiftMonth(m, -1), 'penultimate');
      await L.saveTxn(db, { kind: 'income', date: pay, account_id: bank.id, item_id: await item('Salary'), amount: rs(75000), payee: 'Employer' });
      const label = periodForDate(pay, { anchor: 'penultimate' });
      const { from, to } = periodBounds(label, { anchor: 'penultimate' });
      assert.equal((await R.totals(db, from, to, label)).income, rs(75000));
      await L.saveTxn(db, { kind: 'income', date: pay, account_id: bank.id, item_id: await item('Salary'), amount: rs(5000), payee: 'Bonus', count_month: shiftMonth(label, 1) });
      const nxt = shiftMonth(label, 1);
      const nb = periodBounds(nxt, { anchor: 'penultimate' });
      assert.equal((await R.totals(db, nb.from, nb.to, nxt)).income, rs(5000));
    });
    await test('recurring catches up and is idempotent', async () => {
      const start = addMonths(t, -3);
      await crud.create(db, 'recurring', { name: 'Salary', kind: 'income', amount: rs(80000), item_id: await item('Salary'), account_id: bank.id, start_date: start });
      await crud.create(db, 'recurring', { name: 'Rent', kind: 'expense', amount: rs(20000), item_id: await item('Rent'), account_id: bank.id, start_date: start, mode: 'confirm' });
      const r = await R.runRecurring(db);
      assert.ok(r.posted >= 3 && r.queued >= 3);
      assert.deepEqual(await R.runRecurring(db), { posted: 0, queued: 0 });
      const p = await R.pendingOccurrences(db);
      await R.resolveOccurrence(db, p[0].id, 'confirm');
      await R.resolveOccurrence(db, p[1].id, 'skip');
    });
    await test('bulk recategorise', async () => {
      const e = await ex('Metro', 50);
      assert.equal((await L.recategorise(db, [e.id], N)).changed, 1);
      assert.equal((await L.getTxn(db, e.id)).splits[0].category_id, N);
    });
    await test('investments, FIFO and FX', async () => {
      await crud.create(db, 'fx_rates', { code: 'USD', rate: 90 });
      const usd = await crud.create(db, 'accounts', { name: 'USD', currency: 'USD', opening: rs(100) });
      const before = (await tot()).spend;
      await ex('Software', 10, { account_id: usd.id });
      assert.equal((await tot()).spend - before, rs(900));
      const h = await crud.create(db, 'holdings', { name: 'Fund', price: 150, units: 100, cost: rs(10000), bought_on: addMonths(t, -24) });
      await ex('Mutual funds', 1500, { holding_id: h.id });
      await L.saveTxn(db, { kind: 'sell', holding_id: h.id, units: 50, amount: rs(7500), account_id: bank.id });
      const pf = await W.portfolio(db);
      assert.equal(pf.rows[0].units, 60); assert.equal(pf.realised, rs(2500));
    });
    await test('remaining features run', async () => {
      const card = await crud.create(db, 'accounts', { name: 'Card', type: 'credit_card', credit_limit: rs(100000), statement_day: 5, due_day: 25, reward_rate: 1 });
      await ex('Clothes', 5000, { account_id: card.id });
      assert.equal((await C.rewards(db)).cards[0].total, rs(50));
      const sub = await crud.create(db, 'subscriptions', { name: 'Music', price: rs(100), next_renewal: addDays(t, -40), auto_post: true, item_id: await item('Streaming'), account_id: bank.id });
      await crud.update(db, 'subscriptions', sub.id, { price: rs(120) });
      await crud.create(db, 'assets', { name: 'Bike', kind: 'vehicle', value: rs(100000), growth: -10 });
      await crud.create(db, 'policies', { name: 'Health', cover: rs(1000000), premium: rs(15000), renewal: addDays(t, 10) });
      await crud.create(db, 'challenges', { name: 'C', kind: 'nospend', target_n: 5, start_date: d1, end_date: addDays(t, 10) });
      const w = await crud.create(db, 'wishlist', { name: 'Lamp', price: rs(3000) });
      await P.wishToGoal(db, w.id, {});
      await runUserJobs(db);
      assert.equal((await R.subscriptions(db)).yearly, rs(1440));
      await P.cashflow(db, 90); await P.affordability(db, { price: rs(50000), months: 12, rate: 12 }); await P.fire(db); await P.challenges(db); await P.wishlist(db);
      await I.analytics(db, 6); await I.review(db, m); await I.report(db, { pivot: '1' }); await I.health(db);
      assert.ok((await L.txnsCsv(db, {})).includes('Groceries'));
      await assert.rejects(crud.remove(db, 'accounts', bank.id));
    });
  });

  await test('row-level isolation', async () => {
    const other = await asUser(u1.id, (db) => db.one('select id from accounts limit 1'));
    await asUser(u2.id, async (db) => {
      assert.equal((await db.q('select * from txns')).length, 0);
      assert.equal((await db.q('select * from v_splits')).length, 0);
      await assert.rejects(L.saveTxn(db, { kind: 'transfer', account_id: other.id, to_account_id: other.id, amount: 100 }));
      await assert.rejects(db.savepoint(() => db.q('insert into groups(user_id,name) values ($1,$2)', [u1.id, 'x'])));
      await assert.rejects(db.savepoint(() => db.q('select * from users')));
    });
  });

  await test('HTTP API and keys', async () => {
    const call = (method: string, path: string, body?: any, h: any = {}) => handle(new Request('http://x/api/' + path, { method, headers: { 'x-ledger': '1', ...h }, body: body ? JSON.stringify(body) : undefined }));
    assert.equal((await call('GET', 'txns')).status, 401);
    const r = await call('POST', 'login', { username: u1.username, password: 'password1234' });
    const cookie = r.headers.get('set-cookie')!.split(';')[0];
    for (const p of ['bootstrap', 'dashboard', 'txns?q=auto', 'recurring', 'subscriptions', 'budgets', 'alerts', 'goals', 'accounts', 'cards', 'loans', 'people', 'rewards', 'portfolio', 'assets', 'networth', 'cashflow', 'planning', 'fire', 'wishlist', 'challenges', 'analytics', 'review', 'report', 'score', 'keys', 'ai/config', 'export', 'txns.csv', 'report.csv']) {
      const res = await call('GET', p, undefined, { cookie });
      assert.equal(res.status, 200, p);
    }
    assert.equal((await call('GET', 'admin', undefined, { cookie })).status, 403);
    for (const q of ['how much on food', 'net worth', 'spending last month', 'hello']) assert.equal((await call('POST', 'chat', { message: q }, { cookie })).status, 200, q);
    const k = await (await call('POST', 'keys', { name: 'k', scope: 'read' }, { cookie })).json();
    const authorization = 'Bearer ' + k.key;
    assert.equal((await call('GET', 'v1/txns', undefined, { authorization })).status, 200);
    assert.equal((await call('POST', 'v1/txns', {}, { authorization })).status, 403);
    assert.equal((await call('GET', 'v1/keys', undefined, { authorization })).status, 404);
    assert.equal((await call('POST', 'txns', {}, { cookie, 'x-ledger': '0' })).status, 403);
  });

  await (await sys()).q('delete from users where id = any($1)', [[u1.id, u2.id]]);
  console.log(`${passed} tests passed`);
}
main().then(() => pool().end()).catch((e) => { console.error(e); process.exit(1); });
