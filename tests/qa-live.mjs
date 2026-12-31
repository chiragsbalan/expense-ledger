import fs from 'fs';
import { chromium } from 'playwright-core';

const cred = JSON.parse(fs.readFileSync(new URL('../.cursor/qa-account.json', import.meta.url), 'utf8'));
const base = cred.url.replace(/\/$/, '');
let cookie = '';
let passed = 0;
const fails = [];

async function call(method, path, body, extra = {}) {
  const res = await fetch(base + '/api/' + path, {
    method,
    headers: { 'x-ledger': '1', cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extra },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json().catch(() => ({})) : await res.text();
  return { status: res.status, data, headers: res.headers };
}
function ok(cond, msg) {
  if (!cond) throw new Error(msg);
}
async function test(name, fn) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { fails.push(name + ': ' + e.message); console.error('FAIL', name, e.message); }
}

const login = await call('POST', 'login', { username: cred.username, password: cred.password });
ok(login.status === 200, 'QA login failed');
const boot = (await call('GET', 'bootstrap')).data;
ok(boot.user.username === 'qatest', 'logged in as wrong user');
ok(boot.user.is_admin === false, 'QA user must not be admin');
ok(boot.setupGuide?.done, 'setup guide should be done');

const names = (rows, key = 'name') => rows.map((r) => r[key]);
const find = (rows, name) => rows.find((r) => r.name === name);

await test('bootstrap covers accounts, cards, FX, people, goals, holdings, loans', async () => {
  for (const n of ['HDFC Salary', 'Cash', 'Paytm Wallet', 'Axis Magnus', 'OneCard', 'Emergency Pot', 'Zerodha Cash', 'USD Wallet', 'Old SBI', 'Kids Piggy'])
    ok(find(boot.accounts, n), 'missing account ' + n);
  ok(find(boot.accounts, 'Old SBI').archived, 'Old SBI should be archived');
  ok(find(boot.accounts, 'Kids Piggy').in_networth === false, 'Kids Piggy excluded from net worth');
  ok(find(boot.accounts, 'OneCard').type === 'credit_card' && find(boot.accounts, 'OneCard').credit_limit == null, 'OneCard optional fields');
  ok(boot.fx_rates.length >= 3, 'FX rates');
  ok(find(boot.people, 'Asha') && find(boot.people, 'Acme Corp') && find(boot.people, 'Old Roommate').archived, 'people');
  ok(find(boot.goals, 'Emergency fund') && find(boot.goals, 'Laptop sinking') && find(boot.goals, 'Old phone').archived, 'goals');
  ok(find(boot.holdings, 'Nifty Index') && find(boot.holdings, 'US Total Market') && find(boot.holdings, 'Closed FD').archived, 'holdings');
  ok(find(boot.loans, 'Home loan') && find(boot.loans, 'Phone EMI') && find(boot.loans, 'Closed personal').closed, 'loans');
  ok(find(boot.items, 'QA Unused Item') && find(boot.items, 'QA Deleted-only Item') && find(boot.items, 'QA Live Item') && find(boot.items, 'Old Gym').archived, 'items');
  ok(find(boot.groups, 'Pets') && find(boot.categories, 'Work'), 'custom group/category');
});

await test('every read API returns 200', async () => {
  const paths = ['bootstrap', 'dashboard', 'summary', 'txns', 'txns?deleted=1', 'txns?q=Amazon', 'txns?kind=transfer', 'txns?kind=emi', 'txns.csv', 'recurring', 'subscriptions', 'budgets', 'alerts', 'goals', 'accounts', 'cards', 'loans', 'people', 'rewards', 'portfolio', 'assets', 'networth', 'cashflow', 'planning', 'fire', 'wishlist', 'challenges', 'analytics', 'review', 'report', 'score', 'keys', 'ai/config', 'export', 'chat', 'r/categories', 'r/groups', 'r/items', 'r/accounts', 'r/people', 'r/goals', 'r/holdings', 'r/loans', 'r/recurring', 'r/subscriptions', 'r/budgets', 'r/fx_rates', 'r/assets', 'r/policies', 'r/wishlist', 'r/challenges', 'r/reward_rules', 'r/redemptions'];
  for (const p of paths) {
    const r = await call('GET', p);
    ok(r.status === 200, p + ' -> ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 180));
  }
  const admin = await call('GET', 'admin');
  ok(admin.status === 403, 'QA user must not open admin');
});

await test('transaction list covers kinds, splits, refunds, trash, search', async () => {
  const all = (await call('GET', 'txns?limit=1000')).data;
  ok(all.total >= 90, 'expected a large live ledger, got ' + all.total);
  const kinds = new Set(all.rows.map((t) => t.kind));
  for (const k of ['expense', 'income', 'transfer', 'refund', 'emi', 'person', 'allocate', 'release', 'sell']) ok(kinds.has(k), 'missing kind ' + k);
  ok(all.rows.some((t) => t.splits.length > 1), 'split expense');
  ok(all.rows.some((t) => t.attachments > 0), 'receipt attachment');
  ok(all.rows.some((t) => t.payer), 'paid-by-friend expense');
  ok(all.rows.some((t) => t.currency === 'USD'), 'USD expense');
  const trash = (await call('GET', 'txns?deleted=1')).data;
  ok(trash.total >= 2, 'recently deleted rows');
  ok((await call('GET', 'txns?q=Swiggy')).data.total >= 1, 'search payee');
  ok((await call('GET', 'txns?min=10000000')).data.total >= 1, 'large amount filter');
});

await test('planning month and dashboard ranges', async () => {
  ok(boot.planningPeriod?.anchor === 'penultimate', 'QA uses payday planning month');
  const d = (await call('GET', 'dashboard')).data;
  ok(d.from && d.to && d.from <= d.to, 'dashboard period range');
  ok(d.periodSubtitle && /–/.test(d.periodSubtitle), 'period subtitle');
  ok(d.totals.income > 0 && d.totals.spend > 0, 'dashboard totals');
  const rev = (await call('GET', 'review?month=' + d.month)).data;
  ok(rev.from === d.from && rev.to === d.to, 'review matches dashboard period');
});

await test('dashboard, budgets, cards, people, wealth have fixture signal', async () => {
  const d = (await call('GET', 'dashboard')).data;
  ok(d.pending.length >= 1, 'pending rent confirmation');
  const b = (await call('GET', 'budgets')).data;
  ok(b.periodSubtitle, 'budgets period subtitle');
  ok(b.rows.length >= 5, 'budgets');
  ok(b.rows.some((x) => x.scope === 'all' && x.alert_pct === 90), 'overall budget uses the 90% default');
  ok(b.rows.some((x) => x.alert_pct === 70), 'custom alert threshold still stored');
  ok(b.rows.some((x) => x.used > 100), 'an overspent budget');
  const cards = (await call('GET', 'cards')).data;
  ok(cards.length >= 2, 'cards');
  const people = (await call('GET', 'people')).data;
  ok(people.owedToMe > 0 || people.iOwe > 0 || (people.open || []).length, 'open dues');
  const pf = (await call('GET', 'portfolio')).data;
  ok(pf.rows.length >= 5 && pf.realised !== 0, 'portfolio and realised gain');
  const nw = (await call('GET', 'networth')).data;
  ok(nw.assets > 0 && nw.liabilities > 0, 'net worth');
  const loans = (await call('GET', 'loans')).data;
  const home = loans.find((l) => l.name === 'Home loan');
  ok((await call('GET', 'loans/' + home.id)).status === 200, 'loan schedule');
});

await test('invalid writes are rejected', async () => {
  const hdfc = find(boot.accounts, 'HDFC Salary').id;
  const auto = find(boot.items, 'Auto').id;
  const groceries = find(boot.items, 'Groceries').id;
  ok((await call('POST', 'txns', { kind: 'expense', amount: 0, account_id: hdfc, item_id: auto })).status === 400, 'zero amount');
  ok((await call('POST', 'txns', { kind: 'expense', amount: 10000, account_id: hdfc, splits: [{ item_id: auto, amount: 4000 }, { item_id: groceries, amount: 4000 }] })).status === 400, 'split mismatch');
  ok((await call('POST', 'txns', { kind: 'transfer', amount: 1000, account_id: hdfc, to_account_id: hdfc })).status === 400, 'same-account transfer');
  ok((await call('POST', 'txns', { kind: 'expense', amount: 1000, account_id: hdfc, item_id: find(boot.items, 'Salary').id })).status === 400, 'income item on expense');
  const dinner = (await call('GET', 'txns?q=Social')).data.rows[0];
  ok((await call('POST', 'txns', { kind: 'refund', refund_of: dinner.id, account_id: hdfc, amount: dinner.amount })).status === 400, 'over-refund');
  ok((await call('DELETE', 'r/accounts/' + hdfc)).status === 400, 'account in use');
  ok((await call('POST', 'r/fx_rates', { code: 'INR', rate: 1 })).status === 400, 'INR fx');
  ok((await call('POST', 'txns', {}, { 'x-ledger': '0' })).status === 403, 'missing header');
});

await test('item delete after soft-deleted txn, live item still blocked', async () => {
  const unused = find(boot.items, 'QA Unused Item');
  const deletedOnly = find(boot.items, 'QA Deleted-only Item');
  const live = find(boot.items, 'QA Live Item');
  ok((await call('DELETE', 'r/items/' + live.id)).status === 400, 'live item blocked');
  ok((await call('DELETE', 'r/items/' + unused.id)).status === 200, 'unused item deletes');
  ok((await call('DELETE', 'r/items/' + deletedOnly.id)).status === 200, 'deleted-only item deletes');
});

await test('restore, recategorise, pending confirm/skip, wish, review', async () => {
  const trash = (await call('GET', 'txns?deleted=1')).data.rows.find((t) => t.payee === 'PVR');
  ok(trash, 'PVR trash row');
  ok((await call('POST', 'txns/restore', { ids: [trash.id] })).data.count === 1, 'restore');
  const metro = (await call('GET', 'txns?q=Metro')).data.rows[0];
  const non = find(boot.categories, 'Non-mandatory').id;
  ok((await call('POST', 'txns/recategorise', { ids: [metro.id], category_id: non })).data.changed === 1, 'recategorise');
  const pending = (await call('GET', 'recurring')).data.pending;
  ok(pending.length >= 1, 'pending occurrence');
  ok((await call('POST', 'occurrences/' + pending[0].id + '/skip')).status === 200, 'skip pending');
  const wishes = (await call('GET', 'wishlist')).data;
  const desk = (Array.isArray(wishes) ? wishes : wishes.rows).find((w) => w.name === 'Standing desk');
  ok((await call('POST', 'wishlist/' + desk.id + '/goal', { monthly: 100000 })).status === 200, 'wish to goal');
  ok((await call('PUT', 'review/' + boot.today.slice(0, 7), { rating: 3, wins: 'QA', improve: 'None', done: false })).status === 200, 'save review');
  ok((await call('POST', 'goals/propose', { amount: 500000, strategy: 'priority' })).status === 200, 'propose allocation');
  ok((await call('POST', 'affordability', { price: 5000000, months: 12, rate: 12 })).status === 200, 'affordability');
  ok((await call('POST', 'chat', { message: 'how much on food' })).status === 200, 'chat');
});

await test('isolation: QA cannot see or use real-user ids from a guessed range', async () => {
  const other = await call('GET', 'txns/1');
  ok(other.status === 404 || other.data?.id !== 1 || boot.user.username === 'qatest', 'txn 1');
  if (other.status === 200) ok(false, 'QA unexpectedly loaded txn 1');
});

console.log('\nAPI tests:', passed, 'passed,', fails.length, 'failed');

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium-headless-shell', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('dialog', (d) => d.accept());
const pages = [
  ['/', 'Hello, QA'],
  ['/transactions', 'Transactions'],
  ['/recurring', 'Recurring'],
  ['/subscriptions', 'Subscriptions'],
  ['/budgets', 'Budgets'],
  ['/goals', 'Goals'],
  ['/plan', 'Planning'],
  ['/wishlist', 'Wishlist & Challenges'],
  ['/accounts', 'Accounts'],
  ['/credit', 'Credit & loans'],
  ['/people', 'People'],
  ['/wealth', 'Wealth'],
  ['/insurance', 'Insurance'],
  ['/insights', 'Insights'],
  ['/review', 'Monthly review'],
  ['/chat', 'Assistant'],
  ['/categories', 'Categories'],
  ['/alerts', 'Alerts'],
  ['/settings', 'Settings'],
];

await test('browser: sign in and walk every page on desktop', async () => {
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.getByLabel('Username').fill(cred.username);
  await page.getByLabel('Password').fill(cred.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'Hello, QA' }).waitFor();
  for (const [path, heading] of pages) {
    await page.goto(base + path, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: 10000 });
    const body = await page.locator('body').innerText();
    ok(!/ran into a problem|Something went wrong|Page not found/i.test(body), path + ' error: ' + body.slice(0, 200));
  }
  await page.goto(base + '/admin', { waitUntil: 'networkidle' });
  const adminText = await page.locator('body').innerText();
  ok(/not found|Administrators only|Page not found/i.test(adminText) || !(await page.getByRole('heading', { name: 'Admin' }).count()), 'admin hidden from QA');
});

await test('browser: fixture content is visible', async () => {
  await page.goto(base + '/accounts', { waitUntil: 'networkidle' });
  for (const n of ['HDFC Salary', 'Axis Magnus', 'USD Wallet', 'Paytm Wallet']) await page.getByText(n).first().waitFor();
  await page.goto(base + '/credit', { waitUntil: 'networkidle' });
  await page.getByText('OneCard').first().waitFor();
  await page.getByRole('tab', { name: 'Loans' }).click();
  await page.getByText('Home loan').first().waitFor();
  await page.goto(base + '/people', { waitUntil: 'networkidle' });
  await page.getByText('Asha').first().waitFor();
  await page.goto(base + '/categories', { waitUntil: 'networkidle' });
  await page.getByText('Pets').first().waitFor();
  await page.getByText('QA Live Item').first().waitFor();
  await page.goto(base + '/transactions', { waitUntil: 'networkidle' });
  await page.getByPlaceholder('Search payee, note, item, group…').fill('Amazon');
  await page.getByTestId('txn').filter({ hasText: 'Amazon' }).waitFor();
  await page.getByRole('button', { name: 'Recently deleted' }).click();
  await page.getByRole('heading', { name: 'Recently deleted' }).waitFor();
  await page.goto(base + '/goals', { waitUntil: 'networkidle' });
  await page.getByText('Emergency fund').first().waitFor();
  await page.goto(base + '/wealth', { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Investments' }).click();
  await page.getByText('Nifty Index').first().waitFor();
  await page.goto(base + '/subscriptions', { waitUntil: 'networkidle' });
  await page.getByText('ChatGPT trial').first().waitFor();
});

await test('browser: add expense, delete it, then delete unused-style item', async () => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(base + '/categories', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add item' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Name').fill('QA Browser Item');
  await dlg.getByLabel('Group').selectOption({ label: 'Other' });
  await dlg.getByLabel('Default category').selectOption({ index: 1 });
  await dlg.getByRole('button', { name: 'Save' }).click();
  await page.getByText('QA Browser Item').waitFor();
  await page.getByRole('button', { name: '+ Add' }).click();
  const txn = page.getByRole('dialog', { name: 'Add transaction' });
  await txn.getByLabel('Amount').fill('33');
  await txn.getByLabel('Search items').fill('QA Browser Item');
  await txn.getByRole('button', { name: /QA Browser Item/ }).first().click();
  await txn.getByRole('button', { name: 'Add', exact: true }).click();
  await txn.waitFor({ state: 'hidden' });
  await page.goto(base + '/transactions', { waitUntil: 'networkidle' });
  await page.getByTestId('txn').filter({ hasText: 'QA Browser Item' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.goto(base + '/categories', { waitUntil: 'networkidle' });
  await page.getByText('QA Browser Item').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByText('QA Browser Item').waitFor({ state: 'hidden', timeout: 8000 });
});

await test('browser: mobile walk of core pages', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, heading] of [['/', 'Hello, QA'], ['/transactions', 'Transactions'], ['/accounts', 'Accounts'], ['/credit', 'Credit & loans'], ['/categories', 'Categories'], ['/goals', 'Goals']]) {
    await page.goto(base + path, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: 10000 });
  }
  await page.getByRole('button', { name: 'Add transaction' }).click();
  await page.getByRole('dialog', { name: 'Add transaction' }).waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
});

await browser.close();
console.log('\nTotal:', passed, 'passed,', fails.length, 'failed');
if (fails.length) {
  for (const f of fails) console.error(' -', f);
  process.exit(1);
}
