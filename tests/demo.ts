// Fills an existing, empty user with sample data: node dist/demo.cjs <username>
import { asUser, pool, sys } from '../src/server/db';
import * as L from '../src/server/ledger';
import * as crud from '../src/server/crud';
import { runUserJobs } from '../src/server/jobs';
import { addDays, addMonths, monthStart, monthOf, today } from '../src/shared/util';

async function main() {
  const u = await (await sys()).one('select id from users where username=$1', [process.argv[2]]);
  if (!u) throw new Error('no such user');
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rs = (n: number) => Math.round(n) * 100;
  await asUser(u.id, async (db) => {
    const items = Object.fromEntries((await db.q('select name,id from items')).map((i) => [i.name, i.id]));
    const cats = Object.fromEntries((await db.q('select name,id from categories')).map((i) => [i.name, i.id]));
    const groups = Object.fromEntries((await db.q('select name,id from groups')).map((i) => [i.name, i.id]));
    const [bank, cash] = await db.q('select id from accounts order by sort');
    const t = today();
    await db.update('accounts', bank.id, { opening: rs(150000) });
    await db.update('accounts', cash.id, { opening: rs(3000) });
    const card = await crud.create(db, 'accounts', { name: 'Rewards Card', type: 'credit_card', credit_limit: rs(200000), statement_day: 10, due_day: 28, reward_rate: 1, point_value: 0.5, annual_fee: rs(1000), fee_waiver: rs(150000) });
    await crud.create(db, 'reward_rules', { account_id: card.id, group_id: groups.Food, rate: 5, monthly_cap: rs(500) });
    const pot = await crud.create(db, 'accounts', { name: 'Savings pot', type: 'deposit', opening: rs(100000) });
    const ef = await crud.create(db, 'goals', { name: 'Emergency fund', kind: 'emergency', priority: 1, monthly: rs(10000), account_id: pot.id });
    await L.saveTxn(db, { kind: 'allocate', goal_id: ef.id, amount: rs(100000), count_saving: false, date: addDays(t, -150) });
    const trip = await crud.create(db, 'goals', { name: 'Japan trip', target: rs(250000), target_date: addMonths(t, 10), monthly: rs(15000) });
    await crud.create(db, 'goals', { name: 'Car insurance', kind: 'sinking', target: rs(18000), target_date: addMonths(t, 5), monthly: rs(3000), repeat_months: 12 });
    const fund = await crud.create(db, 'holdings', { name: 'Nifty 50 Index Fund', price: 24, units: 8000, cost: rs(150000), bought_on: addMonths(t, -20) });
    await crud.create(db, 'holdings', { name: 'PPF', asset_class: 'retirement', price: 320000, units: 1, cost: rs(280000), bought_on: addMonths(t, -40) });
    const start = monthStart(monthOf(addMonths(t, -5)));
    await crud.create(db, 'recurring', { name: 'Salary', kind: 'income', amount: rs(120000), item_id: items.Salary, account_id: bank.id, start_date: start });
    await crud.create(db, 'recurring', { name: 'Rent', kind: 'expense', amount: rs(28000), item_id: items.Rent, account_id: bank.id, start_date: addDays(start, 4) });
    await crud.create(db, 'recurring', { name: 'Index SIP', kind: 'expense', amount: rs(15000), item_id: items['Index fund SIP'], holding_id: fund.id, account_id: bank.id, start_date: addDays(start, 6) });
    await crud.create(db, 'recurring', { name: 'Electricity', kind: 'expense', amount: rs(1800), item_id: items.Electricity, account_id: bank.id, start_date: addDays(t, -2), mode: 'confirm' });
    await crud.create(db, 'loans', { name: 'Car loan', kind: 'vehicle', lender: 'City Bank', principal: rs(600000), outstanding: rs(420000), rate: 9.5, tenure: 60, start_date: addDays(start, 9), pay_from: bank.id, schedule: 'auto' });
    const menu: [string, number, number, string][] = [['Auto', 80, 250, ''], ['Metro', 40, 60, ''], ['Groceries', 600, 2500, 'FreshMart'], ['Food delivery', 250, 700, 'Swiggy'], ['Coffee & snacks', 80, 300, 'Third Wave'], ['Dining out', 800, 2500, 'Toit'], ['Cab', 200, 600, 'Uber'], ['Clothes', 1000, 4000, 'Myntra'], ['Medicines', 200, 900, 'Apollo']];
    for (let i = 150; i >= 0; i--) {
      const d = addDays(t, -i);
      const n = rnd() < 0.2 ? 0 : 1 + Math.floor(rnd() * 3);
      for (let j = 0; j < n; j++) {
        const [it, lo, hi, payee] = menu[Math.floor(rnd() * menu.length)];
        await L.saveTxn(db, { kind: 'expense', date: d, amount: rs(lo + rnd() * (hi - lo)), item_id: items[it], payee, account_id: it === 'Auto' ? cash.id : rnd() < 0.5 ? card.id : bank.id, category_id: it === 'Auto' && rnd() < 0.3 ? cats['Non-mandatory'] : null });
      }
      if (i % 30 === 15) {
        await L.saveTxn(db, { kind: 'transfer', date: d, amount: rs(3000), account_id: bank.id, to_account_id: cash.id });
        await L.saveTxn(db, { kind: 'allocate', date: d, amount: rs(12000), goal_id: trip.id });
        const owed = -(await db.one('select balance from v_balances where id=$1', [card.id])).balance;
        if (owed > 0 && i > 20) await L.saveTxn(db, { kind: 'transfer', date: d, amount: owed, account_id: bank.id, to_account_id: card.id });
      }
    }
    await crud.create(db, 'budgets', { scope: 'all', amount: rs(80000), start_date: start });
    await crud.create(db, 'budgets', { scope: 'group', group_id: groups.Food, amount: rs(15000), start_date: start, rollover: false });
    await crud.create(db, 'budgets', { scope: 'group', group_id: groups.Travel, amount: rs(4000), start_date: start });
    const s = await crud.create(db, 'subscriptions', { name: 'Netflix', price: rs(499), next_renewal: addDays(t, 2), item_id: items.Streaming, account_id: card.id });
    await db.q(`update price_history set date=$1 where kind='sub' and ref_id=$2`, [addDays(t, -200), s.id]);
    await crud.update(db, 'subscriptions', s.id, { price: rs(649) });
    await crud.create(db, 'subscriptions', { name: 'Cloud storage', price: rs(1300), cycle: 'yearly', next_renewal: addDays(t, 40) });
    await crud.create(db, 'subscriptions', { name: 'Audiobooks', price: rs(199), status: 'trial', trial_end: addDays(t, 4) });
    const p = await crud.create(db, 'people', { name: 'Asha' });
    const w = await crud.create(db, 'people', { name: 'Acme Corp', kind: 'employer' });
    await L.saveTxn(db, { kind: 'expense', date: addDays(t, -5), amount: rs(3000), item_id: items['Dining out'], account_id: card.id, payee: 'Team dinner', shares: [{ person_id: p.id, amount: rs(1500) }] });
    await L.saveTxn(db, { kind: 'expense', date: addDays(t, -12), amount: rs(8500), item_id: items['Flights & trains'], account_id: card.id, payee: 'IndiGo', shares: [{ person_id: w.id, amount: rs(8500), kind: 'reimbursement' }] });
    await L.saveTxn(db, { kind: 'person', date: addDays(t, -20), amount: rs(5000), person_id: p.id, direction: 'out', due_kind: 'loan', account_id: bank.id, due_date: addDays(t, 10) });
    await crud.create(db, 'fx_rates', { code: 'USD', rate: 90 });
    await crud.create(db, 'assets', { name: 'Hatchback', kind: 'vehicle', value: rs(550000), cost: rs(750000), growth: -12 });
    await crud.create(db, 'policies', { name: 'Family floater', kind: 'health', insurer: 'Acme Health', cover: rs(1000000), premium: rs(22000), renewal: addDays(t, 20) });
    await crud.create(db, 'wishlist', { name: 'Noise-cancelling headphones', price: rs(24000), added_on: addDays(t, -10), item_id: items.Electronics });
    await crud.create(db, 'challenges', { name: 'Fewer deliveries', kind: 'count', group_id: groups.Food, target_n: 40, start_date: monthStart(monthOf(t)), end_date: addDays(t, 10) });
    await L.saveTxn(db, { kind: 'sell', date: addDays(t, -30), holding_id: fund.id, units: 1000, amount: rs(23000), account_id: bank.id });
    await runUserJobs(db);
  });
  console.log('demo data added');
}
main().then(() => pool().end()).catch((e) => { console.error(e); process.exit(1); });
