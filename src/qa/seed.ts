import fs from 'fs/promises';
import { asUser, setSetting, sys } from '../server/db';
import { createUser } from '../server/auth';
import * as crud from '../server/crud';
import * as L from '../server/ledger';
import * as R from '../server/routine';
import * as G from '../server/goals';
import * as P from '../server/planning';
import * as I from '../server/insights';
import { addAttachment, ATT_DIR } from '../server/files';
import { generateAlerts, runUserJobs } from '../server/jobs';
import { addDays, addMonths, fyOf, monthOf, monthStart, shiftMonth, today } from '../shared/util';

export const QA_USERNAME = 'qatest';
const rs = (n: number) => Math.round(n * 100);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function id(db: any, sql: string, v: any) {
  const r = await db.one(sql, [v]);
  if (!r) throw new Error('Missing fixture: ' + v);
  return r.id as number;
}

export async function resetQaUser(password: string, name = 'QA Test') {
  if (!password || password.length < 10) throw new Error('QA password must be at least 10 characters');
  const s = await sys();
  const old = await s.one('select id from users where username=$1', [QA_USERNAME]);
  if (old) {
    await fs.rm(`${ATT_DIR}/${old.id}`, { recursive: true, force: true });
    await s.q('delete from users where id=$1', [old.id]);
  }
  const user = await createUser(QA_USERNAME, name, password, false);
  await asUser(user.id, (db) => populate(db));
  return user;
}

async function populate(db: any) {
  const t = today(), m = monthOf(t), fy = fyOf(t);
  const item = (n: string) => id(db, 'select id from items where name=$1', n);
  const cat = (n: string) => id(db, 'select id from categories where name=$1', n);
  const grp = (n: string) => id(db, 'select id from groups where name=$1', n);
  const acct = (n: string) => id(db, 'select id from accounts where name=$1', n);

  await setSetting(db, 'setupGuide', { done: true, step: 20 });
  await setSetting(db, 'planningPeriod', { anchor: 'penultimate' });
  await setSetting(db, 'fire', { retire_age: 50, spend: 600000, inflation: 6, returns: 10, swr: 4 });

  await crud.update(db, 'accounts', await acct('Bank account'), { name: 'HDFC Salary', opening: rs(185000), notes: 'Primary salary account' });
  await crud.update(db, 'accounts', await acct('Cash'), { opening: rs(4500) });
  const hdfc = await acct('HDFC Salary'), cash = await acct('Cash');

  await crud.create(db, 'fx_rates', { code: 'USD', rate: 84.5, auto: false });
  await crud.create(db, 'fx_rates', { code: 'EUR', rate: 92.1, auto: false });
  await crud.create(db, 'fx_rates', { code: 'AED', rate: 23.0, auto: true });

  const paytm = (await crud.create(db, 'accounts', { name: 'Paytm Wallet', type: 'wallet', opening: rs(820), sort: 2 })).id;
  const axis = (await crud.create(db, 'accounts', { name: 'Axis Magnus', type: 'credit_card', opening: rs(-12500), credit_limit: rs(300000), statement_day: 5, due_day: 22, min_due_pct: 5, reward_rate: 2, point_value: 0.5, annual_fee: rs(10000), fee_waiver: rs(800000), anniversary: `${fy}-08-12`, sort: 3 })).id;
  const onecard = (await crud.create(db, 'accounts', { name: 'OneCard', type: 'credit_card', opening: 0, statement_day: 18, due_day: 5, sort: 4 })).id;
  const pot = (await crud.create(db, 'accounts', { name: 'Emergency Pot', type: 'deposit', opening: rs(60000), sort: 5 })).id;
  const zerodha = (await crud.create(db, 'accounts', { name: 'Zerodha Cash', type: 'investment', opening: rs(22000), sort: 6 })).id;
  const usd = (await crud.create(db, 'accounts', { name: 'USD Wallet', type: 'wallet', currency: 'USD', opening: rs(250), sort: 7 })).id;
  await crud.create(db, 'accounts', { name: 'Old SBI', type: 'bank', opening: rs(1200), archived: true, sort: 90 });
  await crud.create(db, 'accounts', { name: 'Kids Piggy', type: 'cash', opening: rs(3000), in_networth: false, sort: 8 });

  await crud.create(db, 'categories', { name: 'Work', kind: 'spend', essential: false, sort: 5 });
  await crud.create(db, 'categories', { name: 'Investing', kind: 'save', sort: 6 });
  const pets = (await crud.create(db, 'groups', { name: 'Pets', icon: '🐶' })).id;
  const vet = (await crud.create(db, 'items', { name: 'Vet', icon: '🩺', group_id: pets, category_id: await cat('Mandatory') })).id;
  await crud.create(db, 'items', { name: 'QA Unused Item', icon: '🧪', group_id: await grp('Other'), category_id: await cat('Non-mandatory') });
  const deletedOnly = (await crud.create(db, 'items', { name: 'QA Deleted-only Item', icon: '🗑️', group_id: await grp('Other'), category_id: await cat('Non-mandatory') })).id;
  const liveItem = (await crud.create(db, 'items', { name: 'QA Live Item', icon: '📌', group_id: await grp('Other'), category_id: await cat('Non-mandatory') })).id;
  await crud.create(db, 'items', { name: 'Old Gym', icon: '🏋️', group_id: await grp('Health'), category_id: await cat('Non-mandatory'), archived: true });
  await crud.update(db, 'items', await item('Coffee & snacks'), { favorite: true, icon: '☕' });

  const asha = (await crud.create(db, 'people', { name: 'Asha', kind: 'friend', contact: 'asha@example.test' })).id;
  const ravi = (await crud.create(db, 'people', { name: 'Ravi', kind: 'family' })).id;
  const acme = (await crud.create(db, 'people', { name: 'Acme Corp', kind: 'employer', contact: 'payroll@acme.test' })).id;
  await crud.create(db, 'people', { name: 'Old Roommate', kind: 'other', archived: true });

  const emergency = (await crud.create(db, 'goals', { name: 'Emergency fund', kind: 'emergency', target: 0, cover_months: 6, monthly: rs(10000), priority: 1, account_id: pot })).id;
  const trip = (await crud.create(db, 'goals', { name: 'Goa trip', kind: 'goal', target: rs(80000), target_date: addMonths(t, 8), monthly: rs(8000), expected_return: 4, priority: 2 })).id;
  const laptop = (await crud.create(db, 'goals', { name: 'Laptop sinking', kind: 'sinking', target: rs(120000), target_date: addMonths(t, 2), repeat_months: 36, monthly: rs(4000), priority: 2, account_id: hdfc })).id;
  await crud.create(db, 'goals', { name: 'Old phone', kind: 'goal', target: rs(20000), archived: true, monthly: 0 });
  await crud.create(db, 'goals', { name: 'Behind goal', kind: 'goal', target: rs(500000), target_date: addDays(t, 40), monthly: rs(1000), priority: 3 });

  const nifty = (await crud.create(db, 'holdings', { name: 'Nifty Index', asset_class: 'mf', price: 185.4, units: 120, cost: rs(18000), bought_on: addMonths(t, -20), item_id: await item('Index fund SIP'), amfi_code: '120716' })).id;
  await crud.create(db, 'holdings', { name: 'Short Debt', asset_class: 'mf', price: 32.1, units: 200, cost: rs(6000), bought_on: addMonths(t, -10), item_id: await item('Mutual funds') });
  const infy = (await crud.create(db, 'holdings', { name: 'Infosys', asset_class: 'stock', price: 1620, units: 8, cost: rs(11200), bought_on: addMonths(t, -30), symbol: 'INFY', item_id: await item('Stocks') })).id;
  await crud.create(db, 'holdings', { name: 'US Total Market', asset_class: 'foreign', currency: 'USD', price: 240, units: 3, cost: rs(680), bought_on: addMonths(t, -14), symbol: 'VTI' });
  await crud.create(db, 'holdings', { name: 'Sovereign Gold', asset_class: 'gold', price: 7200, units: 4, cost: rs(26000), bought_on: addMonths(t, -40), item_id: await item('Gold') });
  await crud.create(db, 'holdings', { name: 'PPF', asset_class: 'retirement', price: 1, units: 85000, cost: rs(85000), bought_on: addMonths(t, -48), item_id: await item('PPF') });
  await crud.create(db, 'holdings', { name: 'Closed FD', asset_class: 'fd', price: 1, units: 0, cost: 0, archived: true });

  const home = await crud.create(db, 'loans', { name: 'Home loan', kind: 'home', lender: 'HDFC Ltd', principal: rs(4500000), rate: 8.4, tenure: 240, start_date: addMonths(t, -18), pay_from: hdfc, outstanding: rs(4120000), schedule: 'confirm' });
  await crud.create(db, 'loans', { name: 'Car loan', kind: 'vehicle', lender: 'SBI', principal: rs(650000), rate: 9.2, tenure: 60, start_date: addMonths(t, -8), pay_from: hdfc, outstanding: rs(540000) });
  await crud.create(db, 'loans', { name: 'Phone EMI', kind: 'card_emi', lender: 'Axis', principal: rs(100000), rate: 14, tenure: 10, start_date: addMonths(t, -2), pay_from: hdfc, outstanding: rs(80000) });
  await crud.create(db, 'loans', { name: 'Education loan', kind: 'education', lender: 'Credila', principal: rs(800000), rate: 10.5, tenure: 84, start_date: addMonths(t, -4), pay_from: hdfc });
  const closed = await crud.create(db, 'loans', { name: 'Closed personal', kind: 'personal', principal: rs(50000), rate: 13, tenure: 12, start_date: addMonths(t, -20), pay_from: hdfc, outstanding: 0 });
  await crud.update(db, 'loans', closed.id, { closed: true });

  const ex = async (n: string, a: number, extra: any = {}) => L.saveTxn(db, { kind: 'expense', date: extra.date || t, account_id: extra.account_id === undefined ? hdfc : extra.account_id, item_id: extra.item_id ?? await item(n), amount: rs(a), ...extra });
  const inc = async (n: string, a: number, extra: any = {}) => L.saveTxn(db, { kind: 'income', date: extra.date || t, account_id: extra.account_id ?? hdfc, item_id: await item(n), amount: rs(a), ...extra });

  for (let i = 6; i >= 1; i--) {
    const d = monthStart(shiftMonth(m, -i));
    await inc('Salary', 120000, { date: d, payee: 'Acme Corp' });
    await ex('Rent', 28000, { date: addDays(d, 2), payee: 'Landlord' });
    await ex('Groceries', 6200 + i * 80, { date: addDays(d, 6), payee: 'BigBasket' });
    await ex('Electricity', 2100, { date: addDays(d, 8) });
    await ex('Dining out', 1800, { date: addDays(d, 12), account_id: axis, payee: 'Toit' });
    await ex('Index fund SIP', 10000, { date: addDays(d, 5), holding_id: nifty });
    await L.saveTxn(db, { kind: 'emi', loan_id: home.id, account_id: hdfc, amount: home.emi, date: addDays(d, 7) });
  }

  await inc('Salary', 120000, { date: monthStart(m), payee: 'Acme Corp' });
  await inc('Bonus', 25000, { date: addDays(monthStart(m), 3), payee: 'Acme Corp' });
  await inc('Freelance', 18000, { date: addDays(t, -9), payee: 'Side client' });
  await inc('Interest', 640, { date: addDays(t, -4), account_id: pot });
  await inc('Cashback & rewards', 220, { date: addDays(t, -2), account_id: axis });
  await inc('Dividends', 1500, { date: addDays(t, -20), account_id: zerodha });
  await inc('Other income', 50, { date: t, account_id: cash, note: 'Found cash' });

  await ex('Rent', 28000, { date: addDays(monthStart(m), 2), payee: 'Landlord' });
  await ex('Groceries', 2450, { date: addDays(t, -6), payee: 'DMart', note: 'Weekly shop' });
  await ex('Auto', 180, { date: addDays(t, -5), account_id: cash });
  await ex('Metro', 60, { date: addDays(t, -5) });
  await ex('Auto', 240, { date: addDays(t, -3), category_id: await cat('Non-mandatory'), note: 'Airport auto, treated as optional' });
  await ex('Coffee & snacks', 90, { date: t, account_id: paytm });
  await ex('Food delivery', 540, { date: addDays(t, -1), payee: 'Swiggy' });
  await ex('Medicines', 430, { date: addDays(t, -8) });
  await L.saveTxn(db, { kind: 'expense', date: addDays(t, -11), account_id: hdfc, item_id: vet, amount: rs(1600), payee: 'City Vet' });
  await ex('Software', 12, { date: addDays(t, -7), account_id: usd, payee: 'GitHub', note: 'USD subscription' });
  await ex('Clothes', 3200, { date: addDays(t, -10), account_id: axis, payee: 'Myntra' });
  await ex('Streaming', 649, { date: addDays(t, -14), account_id: onecard, payee: 'Netflix' });
  await L.saveTxn(db, { kind: 'expense', date: t, account_id: hdfc, item_id: liveItem, amount: rs(75), payee: 'Corner shop' });
  const doomed = await L.saveTxn(db, { kind: 'expense', date: addDays(t, -1), account_id: hdfc, item_id: deletedOnly, amount: rs(40), payee: 'Temp stall' });
  await db.q('update txns set deleted_at=now() where id=$1', [doomed.id]);
  const trash = await ex('Movies & events', 500, { date: addDays(t, -2), payee: 'PVR' });
  await db.q('update txns set deleted_at=now() where id=$1', [trash.id]);

  const split = await L.saveTxn(db, {
    kind: 'expense', date: addDays(t, -4), account_id: hdfc, amount: rs(1500), payee: 'Amazon',
    splits: [
      { item_id: await item('Groceries'), amount: rs(700) },
      { item_id: await item('Household help'), amount: rs(300) },
      { item_id: await item('Electronics'), amount: rs(500) },
    ],
  });
  await addAttachment(db, 'txns', split.id, 'receipt.png', PNG);

  await L.saveTxn(db, { kind: 'transfer', date: addDays(t, -6), account_id: hdfc, to_account_id: cash, amount: rs(3000), note: 'ATM' });
  await L.saveTxn(db, { kind: 'transfer', date: addDays(t, -6), account_id: hdfc, to_account_id: paytm, amount: rs(1000) });
  await L.saveTxn(db, { kind: 'transfer', date: addDays(t, -3), account_id: hdfc, to_account_id: axis, amount: rs(8000), note: 'Card bill' });
  await L.saveTxn(db, { kind: 'transfer', date: addDays(t, -12), account_id: hdfc, to_account_id: pot, amount: rs(10000) });
  await L.saveTxn(db, { kind: 'transfer', date: addDays(t, -15), account_id: hdfc, to_account_id: usd, amount: rs(8450), to_amount: rs(100), note: 'INR to USD' });
  await L.saveTxn(db, { kind: 'transfer', date: addDays(t, -1), account_id: hdfc, to_account_id: zerodha, amount: rs(5000) });

  const dinner = await ex('Dining out', 1800, { date: addDays(t, -9), payee: 'Social', shares: [{ person_id: asha, amount: rs(900) }, { person_id: ravi, amount: rs(450), due_date: addDays(t, 3) }] });
  await L.saveTxn(db, { kind: 'person', person_id: asha, direction: 'in', due_kind: 'shared', account_id: hdfc, amount: rs(900), date: addDays(t, -7) });
  await ex('Cab', 420, { date: addDays(t, -8), account_id: null, payer_id: ravi, note: 'Ravi paid the cab' });
  await ex('Internet', 999, { date: addDays(t, -13), shares: [{ person_id: acme, amount: rs(999), kind: 'reimbursement', due_date: addDays(t, -20) }] });
  await L.saveTxn(db, { kind: 'person', person_id: ravi, direction: 'out', due_kind: 'loan', account_id: hdfc, amount: rs(2000), date: addDays(t, -16), due_date: addDays(t, 10) });
  await L.saveTxn(db, { kind: 'person', person_id: asha, direction: 'in', due_kind: 'loan', account_id: cash, amount: rs(500), date: addDays(t, -18) });
  await L.saveTxn(db, { kind: 'refund', refund_of: dinner.id, account_id: hdfc, amount: rs(200), date: addDays(t, -6) });
  const full = await ex('Hobbies', 800, { date: addDays(t, -17), payee: 'Board game' });
  await L.saveTxn(db, { kind: 'refund', refund_of: full.id, account_id: hdfc, amount: rs(800), date: addDays(t, -15) });

  await L.saveTxn(db, { kind: 'allocate', goal_id: emergency, amount: rs(15000), account_id: hdfc, date: addDays(t, -20) });
  await L.saveTxn(db, { kind: 'allocate', goal_id: trip, amount: rs(12000), account_id: hdfc, date: addDays(t, -19) });
  await L.saveTxn(db, { kind: 'allocate', goal_id: laptop, amount: rs(8000), count_saving: false, date: addDays(t, -18), note: 'Earmark existing cash' });
  await L.saveTxn(db, { kind: 'release', goal_id: trip, amount: rs(2000), date: addDays(t, -5) });
  await ex('Holidays', 3500, { date: addDays(t, -4), goal_id: trip, payee: 'Train tickets' });
  await ex('Index fund SIP', 5000, { date: addDays(t, -5), holding_id: nifty });
  await L.saveTxn(db, { kind: 'sell', holding_id: infy, units: 2, amount: rs(3400), account_id: zerodha, date: addDays(t, -9) });
  await ex('Mutual funds', 2000, { date: addDays(t, -21), holding_id: (await db.one('select id from holdings where name=$1', ['Short Debt'])).id });
  await L.saveTxn(db, { kind: 'emi', loan_id: home.id, account_id: hdfc, amount: home.emi, date: addDays(monthStart(m), 7) });
  const car = await db.one('select * from loans where name=$1', ['Car loan']);
  await L.saveTxn(db, { kind: 'emi', loan_id: car.id, account_id: hdfc, amount: rs(20000), interest: 0, date: addDays(t, -10), note: 'Prepayment' });

  await crud.create(db, 'assets', { name: 'Whitefield flat', kind: 'property', value: rs(8500000), cost: rs(7200000), bought_on: addMonths(t, -50), growth: 4 });
  await crud.create(db, 'assets', { name: 'Honda City', kind: 'vehicle', value: rs(620000), cost: rs(980000), bought_on: addMonths(t, -28), growth: -12 });
  await crud.create(db, 'assets', { name: 'Gold chain', kind: 'gold', value: rs(145000), growth: 8 });
  await crud.create(db, 'assets', { name: 'Office deposit', kind: 'deposit', value: rs(50000), in_networth: false });
  await crud.create(db, 'assets', { name: 'USD gadget', kind: 'electronics', currency: 'USD', value: rs(400), growth: -20 });

  const health = await crud.create(db, 'policies', { name: 'Family health', kind: 'health', insurer: 'Niva', cover: rs(1000000), premium: rs(18500), cycle: 'yearly', renewal: addDays(t, 12), insured: 'Self, spouse', nominee: 'Spouse' });
  await crud.create(db, 'policies', { name: 'Term cover', kind: 'term', insurer: 'LIC', cover: rs(10000000), premium: rs(14000), renewal: addMonths(t, 4), policy_no: 'TERM-1' });
  await crud.create(db, 'policies', { name: 'Old bike policy', kind: 'vehicle', status: 'lapsed', premium: rs(3200), renewal: addMonths(t, -2) });
  await crud.create(db, 'policies', { name: 'Travel cover', kind: 'travel', status: 'expired', premium: rs(900), renewal: addMonths(t, -6) });
  await addAttachment(db, 'policies', health.id, 'policy.png', PNG);

  await crud.create(db, 'recurring', { name: 'Monthly salary', kind: 'income', amount: rs(120000), item_id: await item('Salary'), account_id: hdfc, start_date: addMonths(monthStart(m), 1), freq: 'monthly', when_in_month: 'penultimate', mode: 'auto' });
  await crud.create(db, 'recurring', { name: 'House rent', kind: 'expense', amount: rs(28000), item_id: await item('Rent'), account_id: hdfc, start_date: monthStart(m), freq: 'monthly', mode: 'confirm' });
  await crud.create(db, 'recurring', { name: 'Nifty SIP', kind: 'sip', amount: rs(10000), item_id: await item('Index fund SIP'), account_id: hdfc, holding_id: nifty, start_date: addDays(t, 5), freq: 'monthly', mode: 'auto' });
  await crud.create(db, 'recurring', { name: 'Wallet top-up', kind: 'transfer', amount: rs(1000), account_id: hdfc, to_account_id: paytm, start_date: addDays(t, 2), freq: 'weekly', mode: 'auto' });
  await crud.create(db, 'recurring', { name: 'Milk', kind: 'expense', amount: rs(60), item_id: await item('Groceries'), account_id: cash, start_date: addDays(t, -3), freq: 'daily', mode: 'auto' });
  await crud.create(db, 'recurring', { name: 'Paused gym', kind: 'expense', amount: rs(1500), item_id: await item('Fitness'), account_id: hdfc, start_date: addMonths(t, -2), freq: 'monthly', active: false });
  await crud.create(db, 'recurring', { name: 'Ended course', kind: 'expense', amount: rs(2000), item_id: await item('Courses & books'), account_id: hdfc, start_date: addMonths(t, -5), end_date: addMonths(t, -1), freq: 'monthly' });
  await crud.create(db, 'recurring', { name: 'Car EMI', kind: 'emi', amount: car.emi, account_id: hdfc, loan_id: car.id, start_date: addDays(t, 4), freq: 'monthly', mode: 'confirm' });

  const music = await crud.create(db, 'subscriptions', { name: 'Spotify', price: rs(119), cycle: 'monthly', status: 'active', next_renewal: addDays(t, 3), item_id: await item('Streaming'), account_id: hdfc, auto_post: true });
  await crud.update(db, 'subscriptions', music.id, { price: rs(139) });
  await crud.create(db, 'subscriptions', { name: 'ChatGPT trial', price: rs(1999), cycle: 'monthly', status: 'trial', trial_end: addDays(t, 5), item_id: await item('Software'), account_id: axis });
  await crud.create(db, 'subscriptions', { name: 'iCloud', price: rs(75), cycle: 'monthly', status: 'paused', next_renewal: addDays(t, 9), item_id: await item('Software'), account_id: hdfc });
  await crud.create(db, 'subscriptions', { name: 'Old magazine', price: rs(499), cycle: 'yearly', status: 'cancelled', item_id: await item('Courses & books'), auto_post: false });
  await crud.create(db, 'subscriptions', { name: 'Domain', price: rs(899), cycle: 'yearly', status: 'active', next_renewal: addDays(t, 20), item_id: await item('Internet'), account_id: hdfc });

  await crud.create(db, 'budgets', { scope: 'all', amount: rs(70000), start_date: monthStart(shiftMonth(m, -3)), rollover: true });
  await crud.create(db, 'budgets', { scope: 'category', category_id: await cat('Mandatory'), amount: rs(45000), start_date: monthStart(m) });
  await crud.create(db, 'budgets', { scope: 'group', group_id: await grp('Food'), amount: rs(8000), start_date: monthStart(m), alert_pct: 70 });
  await crud.create(db, 'budgets', { scope: 'item', item_id: await item('Dining out'), amount: rs(1500), start_date: monthStart(m) });
  await crud.create(db, 'budgets', { scope: 'group', group_id: pets, amount: rs(2000), start_date: monthStart(m) });

  const wish = await crud.create(db, 'wishlist', { name: 'Noise headphones', price: rs(7999), priority: 1, wait_days: 14, added_on: addDays(t, -20), url: 'https://example.test/headphones', item_id: await item('Electronics') });
  await P.wishToGoal(db, wish.id, { monthly: rs(2000) });
  await crud.create(db, 'wishlist', { name: 'Standing desk', price: rs(18000), priority: 2, wait_days: 30, added_on: t, item_id: await item('Furniture & appliances') });
  await crud.create(db, 'wishlist', { name: 'Bought Kindle', price: rs(9999), status: 'bought', wait_days: 0 });
  await crud.create(db, 'wishlist', { name: 'Dropped drone', price: rs(45000), status: 'dropped', wait_days: 45, added_on: addDays(t, -60) });

  await crud.create(db, 'challenges', { name: 'No-spend weekdays', kind: 'nospend', target_n: 8, start_date: monthStart(m), end_date: addDays(monthStart(m), 20) });
  await crud.create(db, 'challenges', { name: 'Food cap', kind: 'cap', target: rs(10000), group_id: await grp('Food'), start_date: monthStart(m), end_date: addDays(t, 10) });
  await crud.create(db, 'challenges', { name: 'Save 20k', kind: 'save', target: rs(20000), start_date: monthStart(m), end_date: addMonths(t, 1) });
  await crud.create(db, 'challenges', { name: 'Max 4 dining bills', kind: 'count', target_n: 4, group_id: await grp('Food'), start_date: monthStart(m), end_date: addDays(t, 15) });
  await crud.create(db, 'challenges', { name: 'Last month nospend', kind: 'nospend', target_n: 5, start_date: monthStart(shiftMonth(m, -1)), end_date: addDays(monthStart(m), -1) });

  await crud.create(db, 'reward_rules', { account_id: axis, group_id: await grp('Food'), rate: 5, monthly_cap: rs(500) });
  await crud.create(db, 'reward_rules', { account_id: axis, payee: 'Myntra', rate: 10 });
  await crud.create(db, 'reward_rules', { account_id: onecard, group_id: await grp('Bills'), rate: 0 });
  await crud.create(db, 'redemptions', { account_id: axis, date: addDays(t, -25), value: rs(400), notes: 'Statement credit' });

  await I.saveReview(db, shiftMonth(m, -1), { rating: 4, wins: 'Stuck to SIP', improve: 'Dining overshoot', done: true });

  await db.q(`insert into chat_messages(role, content) values ('user', 'How much did I spend on food this month?'), ('assistant', 'Food spending is on the Insights page.')`);

  await R.runRecurring(db);
  await R.runSubscriptions(db);
  await runUserJobs(db);
  await generateAlerts(db);
}
