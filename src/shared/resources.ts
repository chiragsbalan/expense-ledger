// Declarative definitions shared by the database schema, API validation and UI forms.

export type FieldType = 'text' | 'textarea' | 'money' | 'number' | 'int' | 'date' | 'bool' | 'select' | 'ref' | 'currency';
export interface Field {
  name: string; label: string; type: FieldType;
  req?: boolean; reqWhen?: (v: any) => boolean; def?: any; options?: [string, string][]; ref?: string; min?: number; max?: number;
  help?: string; list?: boolean; when?: (v: any) => boolean; refFilter?: string; hidden?: boolean; cascade?: boolean;
}
export interface Resource { table: string; label: string; fields: Field[]; order?: string; attach?: boolean }

const f = (name: string, label: string, type: FieldType, o: Partial<Field> = {}): Field => ({ name, label, type, ...o });
const opts = (...o: (string | [string, string])[]): [string, string][] => o.map((x) => (Array.isArray(x) ? x : [x, x[0].toUpperCase() + x.slice(1).replace(/_/g, ' ')]));

export const FREQ_OPTS = opts('daily', 'weekly', 'monthly', 'quarterly', ['halfyearly', 'Half-yearly'], 'yearly');

/** Indian mutual funds (current `mf` plus legacy equity/debt/hybrid values). */
export const HOLDING_MF_CLASSES = ['mf', 'equity_mf', 'debt_mf', 'hybrid_mf'] as const;
export function isHoldingMf(ac?: string | null) {
  return !!ac && (HOLDING_MF_CLASSES as readonly string[]).includes(ac);
}
export function holdingAllocClass(ac: string) {
  return isHoldingMf(ac) ? 'mf' : ac;
}
export const CYCLE_OPTS = FREQ_OPTS.filter(([k]) => k !== 'daily');

export const ACCOUNT_TYPES = opts('bank', 'cash', 'wallet', ['credit_card', 'Credit card'], ['deposit', 'Deposit / savings pot'], ['investment', 'Investment (balance only)'], 'loan');

const isCard = (v: any) => v.type === 'credit_card';
const name = (label = 'Name') => f('name', label, 'text', { req: true, list: true });
const notes = f('notes', 'Notes', 'textarea');

export const RESOURCES: Record<string, Resource> = {
  categories: { table: 'categories', label: 'Category', order: 'sort, id', fields: [
    name(),
    f('kind', 'Counts as', 'select', { req: true, def: 'spend', options: opts(['spend', 'Spending'], ['save', 'Money set aside'], ['income', 'Income']) }),
    f('essential', 'Essential spending', 'bool', { def: false, help: 'Used for emergency fund sizing and the health score', when: (v) => v.kind === 'spend' }),
    f('sort', 'Order', 'int', { def: 10, hidden: true }),
  ] },
  groups: { table: 'groups', label: 'Group', order: 'name', fields: [name(), f('icon', 'Icon (emoji)', 'text')] },
  items: { table: 'items', label: 'Item', order: 'name', fields: [
    name(),
    f('icon', 'Icon (emoji)', 'text'),
    f('group_id', 'Group', 'ref', { ref: 'groups', req: true }),
    f('category_id', 'Default category', 'ref', { ref: 'categories', req: true }),
    f('tax_tag', 'Tax tag', 'text', { def: 'none' }),
    f('favorite', 'Favourite', 'bool', { def: false }),
    f('archived', 'Archived', 'bool', { def: false }),
  ] },
  accounts: { table: 'accounts', label: 'Account', order: 'archived, sort, id', fields: [
    name(),
    f('type', 'Type', 'select', { req: true, def: 'bank', options: ACCOUNT_TYPES }),
    f('currency', 'Currency', 'currency', { req: true, def: 'INR' }),
    f('opening', 'Opening balance', 'money', { def: 0, reqWhen: isCard, help: 'For cards and loans, enter what you owe as a negative number' }),
    f('credit_limit', 'Credit limit', 'money', { when: isCard, min: 0 }),
    f('statement_day', 'Statement day', 'int', { when: isCard, reqWhen: isCard, min: 1, max: 31 }),
    f('due_day', 'Payment due day', 'int', { when: isCard, reqWhen: isCard, min: 1, max: 31 }),
    f('min_due_pct', 'Minimum due %', 'number', { when: isCard, min: 0, max: 100 }),
    f('reward_rate', 'Base reward %', 'number', { when: isCard, min: 0, max: 100, help: 'Value earned as a % of spend' }),
    f('point_value', 'Value of one point (₹)', 'number', { when: isCard, min: 0.01, help: 'Optional. Use 1 for cashback' }),
    f('annual_fee', 'Annual fee', 'money', { when: isCard, min: 0 }),
    f('fee_waiver', 'Annual spend for fee waiver', 'money', { when: isCard, min: 0 }),
    f('anniversary', 'Card anniversary', 'date', { when: isCard }),
    f('in_networth', 'Include in net worth', 'bool', { def: true }),
    f('archived', 'Archived', 'bool', { def: false }),
    f('sort', 'Order', 'int', { def: 0, hidden: true }),
  ] },
  people: { table: 'people', label: 'Person', order: 'name', fields: [
    name(), f('kind', 'Type', 'select', { req: true, def: 'friend', options: opts('friend', 'family', 'employer', 'other') }),
    f('contact', 'Contact', 'text'), f('archived', 'Archived', 'bool', { def: false }),
  ] },
  goals: { table: 'goals', label: 'Goal', order: 'archived, priority, id', fields: [
    name(),
    f('kind', 'Type', 'select', { req: true, def: 'goal', options: opts(['goal', 'Savings goal'], ['emergency', 'Emergency fund'], ['sinking', 'Sinking fund']) }),
    f('target', 'Target amount', 'money', { min: 0, def: 0, help: 'For an emergency fund, leave 0 to size it from your spending' }),
    f('cover_months', 'Months of cover', 'number', { def: 6, min: 1, max: 60, when: (v) => v.kind === 'emergency' }),
    f('target_date', 'Target date', 'date'),
    f('repeat_months', 'Repeats every (months)', 'int', { def: 12, min: 1, max: 120, when: (v) => v.kind === 'sinking' }),
    f('monthly', 'Planned monthly saving', 'money', { min: 0, def: 0 }),
    f('expected_return', 'Expected return % a year', 'number', { def: 0, min: 0, max: 50 }),
    f('priority', 'Priority (1 = highest)', 'int', { def: 2, min: 1, max: 5 }),
    f('account_id', 'Held in account', 'ref', { ref: 'accounts', help: 'Optional. Contributions move money into this account' }),
    f('archived', 'Archived', 'bool', { def: false }),
    notes,
  ] },
  holdings: { table: 'holdings', label: 'Holding', order: 'name', fields: [
    f('asset_class', 'Asset class', 'select', { req: true, def: 'mf', options: opts(['mf', 'Indian mutual funds'], ['stock', 'Indian stocks'], ['foreign', 'Foreign stocks / funds'], ['etf', 'ETF'], 'gold', 'bonds', ['fd', 'Fixed deposit'], ['retirement', 'PPF / EPF / NPS'], 'crypto', 'other') }),
    name(),
    f('currency', 'Currency', 'currency', { req: true, def: 'INR' }),
    f('price', 'Current price per unit', 'number', { min: 0, def: 0 }),
    f('price_date', 'Price date', 'date'),
    f('amfi_code', 'AMFI scheme code', 'text', { help: 'Mutual fund NAVs update automatically when set', when: (v) => isHoldingMf(v.asset_class) }),
    f('symbol', 'Symbol', 'text', { help: 'NSE/BSE ticker (RELIANCE, INFY) or US symbol (VTI). Live prices when a stock API is configured.', when: (v) => ['stock', 'etf', 'foreign', 'bonds', 'gold'].includes(v.asset_class) }),
    f('item_id', 'Item for purchases', 'ref', { ref: 'items', refFilter: 'save', help: 'Picked automatically from asset class and security name; change here to override' }),
    f('archived', 'Archived', 'bool', { def: false }),
  ] },
  loans: { table: 'loans', label: 'Loan', order: 'closed, id', attach: true, fields: [
    name(),
    f('kind', 'Type', 'select', { req: true, def: 'home', options: opts('home', 'vehicle', 'personal', 'education', ['card_emi', 'Card EMI'], 'other') }),
    f('lender', 'Lender', 'text'),
    f('principal', 'Amount borrowed', 'money', { req: true, min: 100 }),
    f('rate', 'Interest rate % a year', 'number', { req: true, min: 0, max: 100 }),
    f('tenure', 'Tenure (months)', 'int', { req: true, min: 1, max: 600 }),
    f('emi', 'EMI', 'money', { min: 0, help: 'Leave blank to calculate' }),
    f('start_date', 'First EMI date', 'date', { req: true }),
    f('pay_from', 'Pay from account', 'ref', { ref: 'accounts' }),
    f('account_id', 'Loan account', 'ref', { ref: 'accounts', hidden: true }),
    f('closed', 'Closed', 'bool', { def: false }),
    notes,
  ] },
  recurring: { table: 'recurring', label: 'Recurring transaction', order: 'active desc, next_date', fields: [
    name(),
    f('kind', 'Type', 'select', { req: true, def: 'expense', options: opts(['expense', 'Expense'], ['saving', 'Savings'], ['sip', 'SIP / investment'], 'income', 'transfer', ['emi', 'Loan EMI']) }),
    f('amount', 'Amount', 'money', { req: true, min: 1 }),
    f('item_id', 'Item', 'ref', { ref: 'items', when: (v) => v.kind === 'expense' || v.kind === 'saving' || v.kind === 'sip' || v.kind === 'income' }),
    f('category_id', 'Category override', 'ref', { ref: 'categories', when: (v) => v.kind === 'expense' }),
    f('account_id', 'Account', 'ref', { ref: 'accounts', req: true }),
    f('to_account_id', 'To account', 'ref', { ref: 'accounts', when: (v) => v.kind === 'transfer' || v.kind === 'saving', help: 'Deposit or FD that receives the money (optional if only tracking in the same account)' }),
    f('goal_id', 'Goal', 'ref', { ref: 'goals', when: (v) => v.kind === 'saving' || v.kind === 'sip' }),
    f('holding_id', 'Buy into holding', 'ref', { ref: 'holdings', when: (v) => v.kind === 'sip', help: 'Fund or stock to buy each time. Units use the latest price unless you change them on confirm.' }),
    f('loan_id', 'Loan', 'ref', { ref: 'loans', when: (v) => v.kind === 'emi' }),
    f('freq', 'Repeats', 'select', { req: true, def: 'monthly', options: FREQ_OPTS }),
    f('when_in_month', 'Day in month', 'select', { hidden: true, def: 'custom', options: opts(['custom', 'Custom date'], ['last', 'Last weekday'], ['penultimate', 'Second-to-last weekday']) }),
    f('count_in_month', 'Count toward month', 'text', { when: (v) => v.kind === 'income', help: 'Optional label month (YYYY-MM). Use when pay lands in another calendar month but belongs in this planning month.' }),
    f('start_date', 'Starts on', 'date', { req: true }),
    f('end_date', 'Ends on', 'date'),
    f('next_date', 'Next date', 'date', { hidden: true }),
    f('mode', 'When due', 'select', { req: true, def: 'auto', options: opts(['auto', 'Post automatically'], ['confirm', 'Wait for my confirmation']) }),
    f('active', 'Active', 'bool', { def: true }),
  ] },
  subscriptions: { table: 'subscriptions', label: 'Subscription', order: 'status, next_renewal', fields: [
    name(),
    f('price', 'Price', 'money', { req: true, min: 0 }),
    f('cycle', 'Billing cycle', 'select', { req: true, def: 'monthly', options: CYCLE_OPTS }),
    f('status', 'Status', 'select', { req: true, def: 'active', options: opts('active', 'trial', 'paused', 'cancelled') }),
    f('trial_end', 'Trial ends', 'date', { when: (v) => v.status === 'trial' }),
    f('next_renewal', 'Next renewal', 'date'),
    f('end_date', 'Ends on', 'date'),
    f('item_id', 'Item', 'ref', { ref: 'items', reqWhen: (v) => !!v.auto_post, help: 'Used when an expense is recorded on each renewal' }),
    f('account_id', 'Paid from', 'ref', { ref: 'accounts', reqWhen: (v) => !!v.auto_post }),
    f('auto_post', 'Record an expense on each renewal', 'bool', { def: true }),
    f('anchor_day', 'Anchor', 'int', { hidden: true }),
    notes,
  ] },
  budgets: { table: 'budgets', label: 'Budget', order: 'id', fields: [
    f('scope', 'Applies to', 'select', { req: true, def: 'group', options: opts(['all', 'All spending'], 'category', 'group', 'item') }),
    f('category_id', 'Category', 'ref', { ref: 'categories', cascade: true, when: (v) => v.scope === 'category' }),
    f('group_id', 'Group', 'ref', { ref: 'groups', cascade: true, when: (v) => v.scope === 'group' }),
    f('item_id', 'Item', 'ref', { ref: 'items', cascade: true, when: (v) => v.scope === 'item' }),
    f('amount', 'Monthly limit', 'money', { req: true, min: 1 }),
    f('rollover', 'Roll over unspent or overspent amounts', 'bool', { def: false }),
    f('start_date', 'Effective from', 'date', { req: true }),
    f('alert_pct', 'Alert at %', 'int', { def: 90, min: 1, max: 100 }),
  ] },
  fx_rates: { table: 'fx_rates', label: 'Exchange rate', order: 'code', fields: [
    f('code', 'Currency', 'currency', { req: true }),
    f('rate', '₹ per 1 unit', 'number', { req: true, min: 0.000001 }),
    f('auto', 'Update automatically', 'bool', { def: true }),
    f('updated', 'Updated', 'date', { hidden: true }),
  ] },
  assets: { table: 'assets', label: 'Asset', order: 'value desc', attach: true, fields: [
    name(),
    f('kind', 'Type', 'select', { req: true, def: 'property', options: opts('property', 'vehicle', ['gold', 'Gold & jewellery'], 'electronics', ['deposit', 'Rental / security deposit'], 'business', 'other') }),
    f('currency', 'Currency', 'currency', { req: true, def: 'INR' }),
    f('value', 'Current value', 'money', { req: true, min: 0 }),
    f('valued_on', 'Valued on', 'date'),
    f('growth', 'Yearly change %', 'number', { def: 0, min: -90, max: 100, help: 'Negative for depreciation, e.g. -15 for a car' }),
    f('cost', 'Purchase cost', 'money', { min: 0 }),
    f('bought_on', 'Bought on', 'date'),
    f('in_networth', 'Include in net worth', 'bool', { def: true }),
    notes,
  ] },
  policies: { table: 'policies', label: 'Policy', order: 'status, renewal', attach: true, fields: [
    name('Policy name'),
    f('kind', 'Type', 'select', { req: true, def: 'health', options: opts('health', ['term', 'Term life'], ['life', 'Life / endowment'], 'vehicle', 'home', 'accident', 'travel', 'other') }),
    f('insurer', 'Insurer', 'text'),
    f('policy_no', 'Policy number', 'text'),
    f('cover', 'Sum insured', 'money', { min: 0, def: 0 }),
    f('premium', 'Premium', 'money', { min: 0, def: 0 }),
    f('cycle', 'Premium frequency', 'select', { req: true, def: 'yearly', options: CYCLE_OPTS }),
    f('renewal', 'Next premium / renewal', 'date'),
    f('maturity', 'Maturity / end date', 'date'),
    f('insured', 'People or things covered', 'text'),
    f('nominee', 'Nominee', 'text'),
    f('status', 'Status', 'select', { req: true, def: 'active', options: opts('active', 'lapsed', 'expired', 'claimed') }),
    notes,
  ] },
  wishlist: { table: 'wishlist', label: 'Wish', order: 'priority, id', fields: [
    name(),
    f('price', 'Price', 'money', { req: true, min: 0 }),
    f('priority', 'Priority (1 = highest)', 'int', { def: 2, min: 1, max: 5 }),
    f('wait_days', 'Cooling-off days', 'int', { def: 30, min: 0, max: 365 }),
    f('added_on', 'Added on', 'date'),
    f('url', 'Link', 'text'),
    f('item_id', 'Item', 'ref', { ref: 'items' }),
    f('status', 'Status', 'select', { req: true, def: 'wanted', options: opts('wanted', 'saving', 'bought', 'dropped') }),
    f('goal_id', 'Goal', 'ref', { ref: 'goals', hidden: true }),
    notes,
  ] },
  challenges: { table: 'challenges', label: 'Challenge', order: 'end_date desc', fields: [
    name(),
    f('kind', 'Challenge', 'select', { req: true, def: 'nospend', options: opts(['nospend', 'No-spend days'], ['cap', 'Stay under a spending cap'], ['save', 'Set aside a target'], ['count', 'Limit number of purchases']) }),
    f('group_id', 'Only this group', 'ref', { ref: 'groups' }),
    f('category_id', 'Only this category', 'ref', { ref: 'categories' }),
    f('target', 'Target amount', 'money', { min: 0, when: (v) => v.kind === 'cap' || v.kind === 'save' }),
    f('target_n', 'Target count', 'int', { min: 0, when: (v) => v.kind === 'nospend' || v.kind === 'count', help: 'Number of no-spend days, or maximum purchases' }),
    f('start_date', 'Starts', 'date', { req: true }),
    f('end_date', 'Ends', 'date', { req: true }),
  ] },
  reward_rules: { table: 'reward_rules', label: 'Reward rule', order: 'id', fields: [
    f('account_id', 'Card', 'ref', { ref: 'accounts', req: true, cascade: true, refFilter: 'credit_card' }),
    f('group_id', 'Group', 'ref', { ref: 'groups', help: 'Leave blank to match on payee only' }),
    f('payee', 'Payee contains', 'text'),
    f('rate', 'Reward %', 'number', { req: true, min: 0, max: 100, help: '0 excludes this spending' }),
    f('monthly_cap', 'Monthly cap on reward value', 'money', { min: 0 }),
  ] },
  redemptions: { table: 'redemptions', label: 'Redemption', order: 'date desc', fields: [
    f('account_id', 'Card', 'ref', { ref: 'accounts', req: true, cascade: true, refFilter: 'credit_card' }),
    f('date', 'Date', 'date', { req: true }),
    f('value', 'Value redeemed', 'money', { req: true, min: 1 }),
    f('notes', 'Notes', 'text'),
  ] },
};

export const optLabel = (res: string, field: string, v: any) => {
  if (res === 'holdings' && field === 'asset_class' && isHoldingMf(v)) return 'Indian mutual funds';
  return RESOURCES[res].fields.find((x) => x.name === field)?.options?.find(([k]) => k === v)?.[1] ?? v ?? '';
};
