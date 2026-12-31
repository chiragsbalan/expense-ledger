import { RESOURCES, Field } from '../shared/resources';

const q = (v: any) => (typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : String(v));

function colType(f: Field) {
  switch (f.type) {
    case 'money': return 'bigint';
    case 'number': return 'double precision';
    case 'int': case 'ref': return 'integer';
    case 'date': return 'date';
    case 'bool': return 'boolean';
    default: return 'text';
  }
}
function colDef(f: Field) {
  let s = `"${f.name}" ${colType(f)}`;
  if (f.def !== undefined) s += ` default ${q(f.def)}`;
  if (f.req || f.type === 'bool') s += ' not null';
  if (f.type === 'bool' && f.def === undefined) s += ' default false';
  return s;
}
const base = `id serial primary key, user_id integer not null default app_uid() references users(id) on delete cascade, created_at timestamptz not null default now(), unique (user_id, id)`;
const fk = (col: string, table: string, onDelete = 'no action') =>
  `foreign key (user_id, ${col}) references ${table}(user_id, id) on delete ${onDelete === 'set null' ? `set null (${col})` : onDelete}`;

export const USER_TABLES = [
  ...Object.keys(RESOURCES),
  'txns', 'splits', 'moves', 'dues', 'goal_moves', 'trades', 'occurrences', 'price_history',
  'alerts', 'attachments', 'networth_snaps', 'portfolio_snaps', 'reviews', 'settings', 'chat_messages', 'card_settlements',
];

export function schemaSql(): string {
  const res = Object.values(RESOURCES);
  const tables = res.map((r) => `create table if not exists ${r.table} (${base}, ${r.fields.map(colDef).join(', ')});`).join('\n');
  const alters = res.flatMap((r) => r.fields.map((f) => `alter table ${r.table} add column if not exists ${colDef(f)};`)).join('\n');
  const fks = res.flatMap((r) => r.fields.filter((f) => f.type === 'ref').map((f) => {
    const c = `${r.table}_${f.name}_fk`;
    return `alter table ${r.table} drop constraint if exists ${c}; alter table ${r.table} add constraint ${c} ${fk(f.name, f.ref!, f.cascade ? 'cascade' : f.req ? 'no action' : 'set null')};`;
  })).join('\n');

  return `
create or replace function app_uid() returns integer language sql stable as $$ select nullif(current_setting('app.user_id', true), '')::integer $$;

create table if not exists users (
  id serial primary key, username text not null unique, name text not null, password_hash text not null,
  is_admin boolean not null default false, disabled boolean not null default false,
  created_at timestamptz not null default now(), last_login timestamptz);
create table if not exists sessions (
  token_hash text primary key, user_id integer not null references users(id) on delete cascade,
  expires_at timestamptz not null, created_at timestamptz not null default now());
create table if not exists invites (
  id serial primary key, token_hash text not null unique, label text not null default '',
  kind text not null default 'invite', user_id integer references users(id) on delete cascade,
  expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null default now());
create table if not exists api_keys (
  id serial primary key, user_id integer not null references users(id) on delete cascade,
  name text not null, prefix text not null, token_hash text not null unique, scope text not null default 'read',
  created_at timestamptz not null default now(), last_used timestamptz, expires_at timestamptz);
create table if not exists system_state (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table if not exists collectors (
  id serial primary key, name text not null, token_hash text not null unique,
  created_at timestamptz not null default now(), last_seen timestamptz, last_collected timestamptz, last_file text);
create table if not exists login_attempts (key text primary key, count integer not null, first_at timestamptz not null);

${tables}
${alters}
${fks}
create unique index if not exists fx_code_u on fx_rates(user_id, code);

create table if not exists txns (${base},
  date date not null, kind text not null, payee text not null default '', note text not null default '',
  account_id integer, to_account_id integer, currency text not null default 'INR', rate double precision not null default 1,
  amount bigint not null, base_amount bigint not null, payer_id integer, refund_of integer, loan_id integer,
  source text, count_month text, input jsonb not null default '{}', deleted_at timestamptz,
  ${fk('account_id', 'accounts')}, ${fk('to_account_id', 'accounts')}, ${fk('payer_id', 'people')},
  ${fk('refund_of', 'txns', 'set null')}, ${fk('loan_id', 'loans', 'set null')});
create index if not exists txns_date on txns(user_id, date desc);
create unique index if not exists txns_source on txns(user_id, source) where source is not null;
alter table txns add column if not exists count_month text;

create table if not exists splits (${base},
  txn_id integer not null, item_id integer, category_id integer, gross bigint not null, counted bigint not null,
  bucket text not null, goal_id integer, holding_id integer, exclude_budget boolean not null default false, label text,
  ${fk('txn_id', 'txns', 'cascade')}, ${fk('item_id', 'items')}, ${fk('category_id', 'categories')},
  ${fk('goal_id', 'goals', 'set null')}, ${fk('holding_id', 'holdings', 'set null')});
create index if not exists splits_txn on splits(txn_id);

create table if not exists moves (${base}, txn_id integer not null, account_id integer not null, delta bigint not null,
  ${fk('txn_id', 'txns', 'cascade')}, ${fk('account_id', 'accounts')});
create index if not exists moves_txn on moves(txn_id);
create index if not exists moves_acct on moves(account_id);

create table if not exists dues (${base}, txn_id integer not null, person_id integer not null, delta bigint not null,
  kind text not null default 'shared', due_date date,
  ${fk('txn_id', 'txns', 'cascade')}, ${fk('person_id', 'people')});
create index if not exists dues_txn on dues(txn_id);

create table if not exists goal_moves (${base}, txn_id integer not null, goal_id integer not null, delta bigint not null,
  ${fk('txn_id', 'txns', 'cascade')}, ${fk('goal_id', 'goals', 'cascade')});
create index if not exists goal_moves_txn on goal_moves(txn_id);

create table if not exists trades (${base}, txn_id integer, holding_id integer not null, date date not null,
  kind text not null, units double precision not null, amount bigint not null,
  ${fk('txn_id', 'txns', 'cascade')}, ${fk('holding_id', 'holdings', 'cascade')});
create index if not exists trades_h on trades(holding_id, date);

create table if not exists card_settlements (${base},
  expense_txn_id integer not null, settle_txn_id integer not null,
  unique (user_id, expense_txn_id),
  ${fk('expense_txn_id', 'txns', 'cascade')}, ${fk('settle_txn_id', 'txns', 'cascade')});
create index if not exists card_settlements_settle on card_settlements(settle_txn_id);

create table if not exists occurrences (${base}, recurring_id integer not null, due_date date not null,
  status text not null, txn_id integer, error text, unique (recurring_id, due_date),
  ${fk('recurring_id', 'recurring', 'cascade')}, ${fk('txn_id', 'txns', 'set null')});

create table if not exists price_history (${base}, kind text not null, ref_id integer not null, date date not null, value double precision not null);
create index if not exists ph_ref on price_history(user_id, kind, ref_id, date);

create table if not exists alerts (${base}, key text not null, level text not null default 'info', title text not null,
  body text not null default '', link text, read boolean not null default false, unique (user_id, key));

create table if not exists attachments (${base}, owner_type text not null, owner_id integer not null,
  filename text not null, mime text not null, size integer not null, path text not null);
create index if not exists att_owner on attachments(user_id, owner_type, owner_id);

create table if not exists networth_snaps (${base}, month text not null, assets bigint not null, liabilities bigint not null, unique (user_id, month));
create table if not exists portfolio_snaps (${base}, date date not null, value bigint not null, cost bigint not null, unique (user_id, date));
create table if not exists reviews (${base}, month text not null, rating integer, wins text not null default '', improve text not null default '', done boolean not null default false, unique (user_id, month));
create table if not exists settings (${base}, key text not null, value jsonb not null, unique (user_id, key));
create table if not exists chat_messages (${base}, role text not null, content text not null);

create or replace view v_splits with (security_invoker = true) as
  select s.*, t.date, t.kind, t.payee, t.note, t.account_id, t.source, t.currency, t.rate,
         i.name as item, i.group_id, i.tax_tag, g.name as grp, coalesce(nullif(i.icon, ''), g.icon) as icon, c.name as category, coalesce(c.essential, false) as essential, t.count_month
  from splits s join txns t on t.id = s.txn_id
  left join items i on i.id = s.item_id left join groups g on g.id = i.group_id left join categories c on c.id = s.category_id
  where t.deleted_at is null;
create or replace view v_moves with (security_invoker = true) as
  select m.*, t.date, t.kind from moves m join txns t on t.id = m.txn_id where t.deleted_at is null;
create or replace view v_dues with (security_invoker = true) as
  select d.*, t.date, t.payee, t.note, t.kind as txn_kind from dues d join txns t on t.id = d.txn_id where t.deleted_at is null;
create or replace view v_goal_moves with (security_invoker = true) as
  select g.*, t.date, t.kind, t.note, t.source from goal_moves g join txns t on t.id = g.txn_id where t.deleted_at is null;
create or replace view v_trades with (security_invoker = true) as
  select tr.* from trades tr left join txns t on t.id = tr.txn_id where t.deleted_at is null;
create or replace view v_balances with (security_invoker = true) as
  select a.*, a.opening + coalesce((select sum(delta) from v_moves m where m.account_id = a.id), 0)::bigint as balance from accounts a;

do $$ begin
  if not exists (select from pg_roles where rolname = 'ledger_app') then create role ledger_app nologin; end if;
end $$;
grant usage on schema public to ledger_app;
${USER_TABLES.map((t) => `
alter table ${t} enable row level security;
drop policy if exists own on ${t};
create policy own on ${t} using (user_id = app_uid()) with check (user_id = app_uid());
create index if not exists ${t}_uid on ${t}(user_id);
grant select, insert, update, delete on ${t} to ledger_app;`).join('\n')}
grant select on v_splits, v_moves, v_dues, v_goal_moves, v_trades, v_balances to ledger_app;
grant usage, select on all sequences in schema public to ledger_app;

alter table budgets alter column alert_pct set default 90;
update items i set icon = g.icon from groups g
  where i.group_id = g.id and i.user_id = g.user_id and (i.icon is null or i.icon = '');
insert into items (user_id, name, icon, group_id, category_id, tax_tag, favorite)
select g.user_id, 'EMI', '🏦', g.id, c.id, 'none', true
from groups g
join lateral (
  select id from categories c
  where c.user_id = g.user_id and c.kind = 'spend'
  order by c.essential desc, c.sort, c.id limit 1
) c on true
where g.name = 'Loans'
  and not exists (select 1 from items i where i.user_id = g.user_id and lower(i.name) = 'emi');
`;
}
