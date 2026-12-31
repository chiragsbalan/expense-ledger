import fs from 'fs';
import { Readable } from 'stream';
import { asUser, Db, bad, getSetting, HttpError, notFound, setSetting, sys } from './db';
import * as auth from './auth';
import * as L from './ledger';
import * as crud from './crud';
import * as F from './files';
import * as R from './routine';
import * as G from './goals';
import * as C from './credit';
import * as W from './wealth';
import * as St from './stocks';
import * as P from './planning';
import * as I from './insights';
import * as AI from './ai';
import * as B from './backup';
import * as Setup from './setup';
import { generateAlerts } from './jobs';
import { ensureOtherInvestmentItem } from './seed';
import { USER_TABLES } from './schema';
import { addDays, isMonth, monthOf, shiftMonth, today } from '../shared/util';
import { formatPeriodSubtitle, periodBounds, periodKeysEnding } from '../shared/period';
import { loadPlanningPeriod, resolvePlanningMonth, savePlanningPeriod } from './period';
import { RESOURCES } from '../shared/resources';

type Ctx = { req: Request; q: Record<string, string>; p: string[]; body: any; user: auth.User & { scope?: string }; cookie?: string; setCookie?: string | null; api: boolean };
type H = (c: Ctx) => Promise<any>;
const routes: { m: string; re: RegExp; h: H; access: 'public' | 'user' | 'admin'; api: boolean }[] = [];
const on = (m: string, path: string, h: H, o: { access?: 'public' | 'user' | 'admin'; api?: boolean } = {}) =>
  routes.push({ m, re: new RegExp('^' + path.replace(/:id/g, '(\\d+)').replace(/:\w+/g, '([^/]+)') + '$'), h, access: o.access ?? 'user', api: !!o.api });
const U = (m: string, path: string, fn: (db: Db, c: Ctx) => Promise<any>, api = true) => on(m, path, (c) => asUser(c.user.id, (db) => fn(db, c)), { api });
const A = (m: string, path: string, h: H) => on(m, path, h, { access: 'admin' });
const id = (c: Ctx, i = 0) => { const n = Number(c.p[i]); if (!Number.isInteger(n) || n > 2e9) notFound(); return n; };
const mon = (v?: string) => (isMonth(v) ? v! : monthOf(today()));
const file = (body: string, name: string, type = 'text/csv; charset=utf-8') => new Response(body, { headers: { 'content-type': type, 'content-disposition': `attachment; filename="${name}"` } });

// ---- auth ----
on('GET', 'health', async () => { await (await sys()).q('select 1'); return { ok: true }; }, { access: 'public' });
const clientKey = (c: Ctx) => c.req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || c.req.headers.get('x-real-ip') || 'local';
on('GET', 'setup/status', () => Setup.setupStatus(), { access: 'public' });
on('POST', 'setup/complete', async (c) => { c.setCookie = await Setup.completeSetup(c.body, clientKey(c)); return { ok: true }; }, { access: 'public' });
on('GET', 'me', async (c) => ({ user: c.user ?? null, needsSetup: !(await (await sys()).one('select 1 from users limit 1')) }), { access: 'public' });
on('POST', 'login', async (c) => { c.setCookie = await auth.login(c.body.username, c.body.password); return { ok: true }; }, { access: 'public' });
on('POST', 'logout', async (c) => { await auth.logout(c.cookie); c.setCookie = null; return { ok: true }; }, { access: 'public' });
on('GET', 'invite/:t', async (c) => { const i = await auth.findInvite(c.p[0]); return { kind: i.kind, label: i.label, username: i.username }; }, { access: 'public' });
on('POST', 'invite/:t', async (c) => { c.setCookie = await auth.acceptInvite(c.p[0], c.body); return { ok: true }; }, { access: 'public' });
on('POST', 'password', async (c) => { c.setCookie = await auth.changePassword(c.user.id, c.body.current, c.body.next); return { ok: true }; });
on('POST', 'profile', async (c) => { const n = String(c.body.name ?? '').trim().slice(0, 80); if (!n) bad('Enter a name'); await (await sys()).q('update users set name=$2 where id=$1', [c.user.id, n]); return { ok: true }; });

// ---- bootstrap ----
U('GET', 'bootstrap', async (db, c) => {
  await R.runRecurring(db);
  await ensureOtherInvestmentItem(db);
  const out: any = { user: c.user, today: today() };
  for (const k of ['categories', 'groups', 'items', 'people', 'holdings', 'loans', 'fx_rates']) out[k] = await crud.list(db, k);
  out.goals = await db.q('select g.*, coalesce((select sum(delta) from v_goal_moves m where m.goal_id=g.id),0)::bigint saved from goals g order by g.archived, g.priority, g.target_date nulls last, g.id');
  out.accounts = await L.listAccounts(db);
  out.recent = (await db.q(`select item_id from v_splits where item_id is not null and kind in ('expense','income') group by item_id order by max(txn_id) desc limit 12`)).map((r) => r.item_id);
  const last = await db.one(`select account_id from txns where kind='expense' and account_id is not null and deleted_at is null and source is null order by id desc limit 1`);
  out.lastAccount = last?.account_id ?? null;
  out.unread = (await db.one('select count(*)::int n from alerts where not read')).n;
  out.pending = (await db.one(`select count(*)::int n from occurrences where status='pending'`)).n;
  out.setupGuide = await getSetting(db, 'setupGuide', { done: false, step: 0 });
  const theme = await getSetting(db, 'theme', 'system');
  out.theme = theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'system';
  out.planningPeriod = await loadPlanningPeriod(db);
  return out;
}, false);
U('PUT', 'planning-period', async (db, c) => savePlanningPeriod(db, c.body), false);
U('PUT', 'theme', async (db, c) => {
  const t = c.body.theme;
  if (t !== 'system' && t !== 'light' && t !== 'dark') bad('Choose system, light, or dark');
  await setSetting(db, 'theme', t);
  return { theme: t };
}, false);
U('PUT', 'setup-guide', async (db, c) => {
  const cur = await getSetting<any>(db, 'setupGuide', { done: false, step: 0 });
  const next = { done: c.body.done === undefined ? !!cur.done : !!c.body.done, step: c.body.step === undefined ? Number(cur.step) || 0 : Math.max(0, Math.min(20, Number(c.body.step) || 0)) };
  await setSetting(db, 'setupGuide', next);
  return next;
}, false);

// ---- generic resources ----
U('GET', 'r/:res', (db, c) => crud.list(db, c.p[0]));
U('POST', 'r/:res', async (db, c) => { const r = await crud.create(db, c.p[0], c.body); if (c.p[0] === 'recurring' || c.p[0] === 'loans') await R.runRecurring(db); return r; });
U('PUT', 'r/:res/:id', async (db, c) => { const r = await crud.update(db, c.p[0], id(c, 1), c.body); if (c.p[0] === 'recurring') await R.runRecurring(db); return r; });
U('DELETE', 'r/:res/:id', (db, c) => crud.remove(db, c.p[0], id(c, 1)));
U('GET', 'history/:kind/:id', (db, c) => db.q('select date, value from price_history where kind=$1 and ref_id=$2 order by date, id', [c.p[0], id(c, 1)]));

// ---- transactions ----
const afterWrite = async (db: Db) => { try { await db.savepoint(() => generateAlerts(db)); } catch (e) { console.error('alerts', e); } };
U('GET', 'txns', (db, c) => L.listTxns(db, c.q));
U('GET', 'txns.csv', async (db, c) => file(await L.txnsCsv(db, c.q), `transactions-${today()}.csv`));
U('GET', 'txns/:id', (db, c) => L.getTxn(db, id(c)));
const writeTxn = async (db: Db, c: Ctx, tid?: number) => {
  if (tid) await L.get(db, 'txns', tid, 'Transaction');
  const t = await L.saveTxn(db, c.body, tid ? { id: tid } : undefined);
  await C.syncCardSettlements(db, t.id, c.body.settle_expense_ids, t);
  await afterWrite(db);
  return t;
};
U('POST', 'txns', (db, c) => writeTxn(db, c));
U('PUT', 'txns/:id', (db, c) => writeTxn(db, c, id(c)));
const ids = (c: Ctx) => { const a = (c.body.ids ?? []).map(Number).filter(Number.isInteger); if (!a.length) bad('Select some transactions'); return a; };
const dropSettlements = (db: Db, txnIds: number[]) => db.q('delete from card_settlements where settle_txn_id = any($1)', [txnIds]);
U('DELETE', 'txns/:id', async (db, c) => {
  const tid = id(c);
  await dropSettlements(db, [tid]);
  return (await db.one('update txns set deleted_at=now() where id=$1 and deleted_at is null returning id', [tid])) ?? notFound('Transaction');
});
U('POST', 'txns/delete', async (db, c) => {
  const a = ids(c);
  await dropSettlements(db, a);
  return { count: (await db.q('update txns set deleted_at=now() where id=any($1) and deleted_at is null returning id', [a])).length };
});
U('POST', 'txns/restore', async (db, c) => ({ count: (await db.q('update txns set deleted_at=null where id=any($1) and deleted_at is not null returning id', [ids(c)])).length }));
U('POST', 'txns/recategorise', (db, c) => L.recategorise(db, ids(c), c.body.category_id, c.body.item_id));

// ---- dashboard ----
U('GET', 'summary', async (db, c) => {
  const cfg = await loadPlanningPeriod(db);
  const { month: m, from, to } = resolvePlanningMonth(c.q.month, cfg);
  const pk = cfg.anchor === 'calendar' ? null : m;
  return { month: m, from, to, periodSubtitle: cfg.anchor === 'calendar' ? null : formatPeriodSubtitle(from, to), totals: await R.totals(db, from, to, pk), breakdown: await R.breakdown(db, from, to, pk) };
});
U('GET', 'dashboard', async (db, c) => {
  const cfg = await loadPlanningPeriod(db);
  const { month: m, from, to } = resolvePlanningMonth(c.q.month, cfg);
  const pm = shiftMonth(m, -1);
  const prevB = resolvePlanningMonth(pm, cfg);
  const pk = cfg.anchor === 'calendar' ? null : m;
  const prevPk = cfg.anchor === 'calendar' ? null : pm;
  return {
    month: m, from, to, periodSubtitle: cfg.anchor === 'calendar' ? null : formatPeriodSubtitle(from, to), planningPeriod: cfg,
    totals: await R.totals(db, from, to, pk), prev: await R.totals(db, prevB.from, prevB.to, prevPk),
    breakdown: await R.breakdown(db, from, to, pk), series: await R.monthlySeries(db, m, 6, cfg),
    daily: await R.dailySettledSpend(db, from, to),
    budgets: await R.budgets(db, m, cfg), pending: await R.pendingOccurrences(db),
    recent: (await L.listTxns(db, { from, to, limit: '8' })).rows,
    upcoming: await db.q(`select * from (select r.name, r.next_date date, r.amount, r.kind, a.currency, '/recurring' link from recurring r join accounts a on a.id=r.account_id where r.active
      union all select s.name, s.next_renewal, s.price, 'expense', coalesce(a.currency,'INR'), '/subscriptions' from subscriptions s left join accounts a on a.id=s.account_id where s.status in ('active','trial')) x where date <= $1 order by date limit 6`, [addDays(today(), 14)]),
    goals: (await G.goals(db)).rows.filter((g) => !g.archived).slice(0, 4),
    count: (await db.one('select count(*)::int n from txns')).n,
  };
}, false);

// ---- routine ----
U('GET', 'recurring', async (db) => { await R.runRecurring(db); return { rows: await db.q(`select r.*, a.name account, a.currency, i.name item from recurring r join accounts a on a.id=r.account_id left join items i on i.id=r.item_id order by r.active desc, r.next_date`), pending: await R.pendingOccurrences(db) }; });
U('POST', 'occurrences/:id/:action', (db, c) => R.resolveOccurrence(db, id(c), c.p[1], c.body));
U('GET', 'subscriptions', async (db) => { await R.runSubscriptions(db); return R.subscriptions(db); });
U('GET', 'budgets', async (db, c) => {
  const cfg = await loadPlanningPeriod(db);
  const { month: m, from, to } = resolvePlanningMonth(c.q.month, cfg);
  const pk = cfg.anchor === 'calendar' ? null : m;
  const priorKeys = periodKeysEnding(shiftMonth(m, -1), 3);
  const fromS = periodBounds(priorKeys[0], cfg).from;
  const toS = periodBounds(priorKeys[priorKeys.length - 1], cfg).to;
  const suggest = await db.q(`select group_id, grp, round(sum(counted)/3.0)::bigint v from v_splits where bucket='spend' and not exclude_budget and date between $1 and $2 group by 1,2 order by 3 desc`, [fromS, toS]);
  const excluded = (await R.totals(db, from, to, pk)).from_goals;
  return { month: m, from, to, periodSubtitle: cfg.anchor === 'calendar' ? null : formatPeriodSubtitle(from, to), rows: await R.budgets(db, m, cfg), suggest, excluded };
});
U('GET', 'alerts', async (db) => { await afterWrite(db); return db.q('select * from alerts order by read, created_at desc, id desc limit 200'); });
U('POST', 'alerts/read', async (db, c) => { if (c.body.id) await db.q('update alerts set read=true where id=$1', [Number(c.body.id)]); else await db.q('update alerts set read=true'); return { ok: true }; });
U('POST', 'alerts/clear', async (db) => { await db.q(`update alerts set title='', body='', level='cleared' where read`); return { ok: true }; });

// ---- attachments ----
U('GET', 'files/:owner/:id', (db, c) => F.listAttachments(db, c.p[0], id(c, 1)));
U('POST', 'files/:owner/:id', async (db, c) => {
  if (Number(c.req.headers.get('content-length') || 0) > F.MAX_FILE) bad('Files can be up to 15 MB');
  return F.addAttachment(db, c.p[0], id(c, 1), c.q.name || 'file', Buffer.from(await c.req.arrayBuffer()));
});
U('GET', 'file/:id', async (db, c) => {
  const a = await F.readAttachment(db, id(c));
  return new Response(new Uint8Array(a.data), { headers: { 'content-type': a.mime, 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.filename)}`, 'cache-control': 'private, max-age=3600' } });
});
U('DELETE', 'file/:id', (db, c) => F.deleteAttachment(db, id(c)));

// ---- goals ----
U('GET', 'goals', (db) => G.goals(db));
U('POST', 'goals/propose', (db, c) => G.proposeAllocation(db, c.body.amount, c.body.strategy, c.body.account_id ?? null), false);
U('POST', 'goals/allocate', (db, c) => G.applyAllocation(db, c.body));
U('POST', 'goals/:id/roll', (db, c) => G.rollSinking(db, id(c)));
U('GET', 'goals/:id/moves', (db, c) => db.q('select txn_id, date, delta, kind, note from v_goal_moves where goal_id=$1 order by date desc, id desc limit 100', [id(c)]));

// ---- credit & people ----
U('GET', 'accounts', (db) => L.listAccounts(db));
U('GET', 'cards', (db) => C.cards(db));
U('GET', 'cards/:id/unsettled', (db, c) => C.unsettledCardCharges(db, id(c), c.q.for ? Number(c.q.for) : null));
U('GET', 'loans', (db) => C.loans(db));
U('GET', 'loans/:id', (db, c) => C.loanSchedule(db, id(c)));
U('GET', 'people', (db) => C.people(db));
U('GET', 'rewards', (db, c) => C.rewards(db, mon(c.q.month)));

// ---- wealth ----
U('GET', 'portfolio', (db) => W.portfolio(db));
U('POST', 'holdings/:id/trades', (db, c) => W.addTrade(db, id(c), c.body));
U('POST', 'holdings/:id/units', (db, c) => W.reconcileUnits(db, id(c), c.body));
U('DELETE', 'trades/:id', async (db, c) => (await db.one('delete from trades where id=$1 and txn_id is null returning id', [id(c)])) ?? bad('Delete the linked transaction instead'));
U('GET', 'assets', (db) => W.assets(db));
U('GET', 'networth', (db) => W.netWorth(db));
on('GET', 'funds', async (c) => { try { return await W.searchFunds(c.q.q || ''); } catch (e: any) { throw new HttpError(502, 'Could not load fund list: ' + e.message); } });
on('GET', 'securities', async (c) => { try { return await St.searchSecurities(c.q.q || ''); } catch (e: any) { throw new HttpError(502, 'Could not search securities: ' + e.message); } });
on('GET', 'securities/quote', async (c) => { try { return await St.quoteSecurity(c.q.symbol || ''); } catch (e: any) { throw new HttpError(502, e.message || 'Could not fetch quote'); } });
on('GET', 'fx/:code', async (c) => { try { const r = (await W.marketFx())[c.p[0].toUpperCase()]; return r ? { rate: r } : notFound('Currency'); } catch (e: any) { if (e instanceof HttpError) throw e; throw new HttpError(502, 'Could not fetch rates: ' + e.message); } });
on('POST', 'prices/refresh', async (c) => {
  try { return await asUser(c.user.id, (db) => W.refreshUserMarketData(db, { snap: true, stocks: true })); }
  catch (e: any) { throw new HttpError(502, 'Could not refresh prices: ' + e.message); }
}, { api: true });

// ---- planning ----
U('GET', 'cashflow', (db, c) => P.cashflow(db, Number(c.q.days) || 90));
U('GET', 'planning', (db) => P.planningBase(db));
on('POST', 'affordability', (c) => asUser(c.user.id, (db) => P.affordability(db, c.body)));
U('GET', 'fire', (db) => P.fire(db));
U('PUT', 'fire', async (db, c) => { const o: any = {}; for (const [k, v] of Object.entries(c.body)) if (/^\w{1,20}$/.test(k) && Number.isFinite(Number(v))) o[k] = Number(v); await setSetting(db, 'fire', o); return o; }, false);
U('GET', 'wishlist', (db) => P.wishlist(db));
U('POST', 'wishlist/:id/goal', (db, c) => P.wishToGoal(db, id(c), c.body));
U('POST', 'wishlist/:id/buy', (db, c) => P.wishBuy(db, id(c), c.body));
U('GET', 'challenges', (db) => P.challenges(db));

// ---- insights ----
U('GET', 'analytics', (db, c) => I.analytics(db, Number(c.q.months) || 6));
U('GET', 'review', (db, c) => I.review(db, isMonth(c.q.month) ? c.q.month : shiftMonth(monthOf(today()), -1)));
U('PUT', 'review/:m', (db, c) => { if (!isMonth(c.p[0])) bad('Invalid month'); return I.saveReview(db, c.p[0], c.body); });
U('GET', 'report', (db, c) => I.report(db, c.q));
U('GET', 'report.csv', async (db, c) => {
  const r = await I.report(db, c.q);
  return file(L.csv([[r.by, ...r.cols, 'Total (INR)', 'Transactions'], ...r.rows.map((x) => [x.key, ...r.cols.map((m) => (x.cells[m] || 0) / 100), x.total / 100, x.n])]), `report-${r.by}-${r.from}-${r.to}.csv`);
});
U('GET', 'score', (db) => I.health(db));


// ---- keys, ai, export ----
on('GET', 'keys', async (c) => (await sys()).q('select id,name,prefix,scope,created_at,last_used,expires_at from api_keys where user_id=$1 order by id desc', [c.user.id]));
on('POST', 'keys', (c) => auth.createApiKey(c.user.id, c.body.name, c.body.scope, c.body.days));
on('DELETE', 'keys/:id', async (c) => { await (await sys()).q('delete from api_keys where id=$1 and user_id=$2', [id(c), c.user.id]); return { ok: true }; });
U('GET', 'ai/config', (db, c) => AI.aiConfig(db, c.user.is_admin), false);
U('PUT', 'ai/config', (db, c) => AI.saveAiConfig(db, c.body, c.user.is_admin), false);
U('GET', 'chat', (db) => db.q('select id, role, content from chat_messages order by id'), false);
U('DELETE', 'chat', async (db) => { await db.q('delete from chat_messages'); return { ok: true }; }, false);
on('POST', 'chat', (c) => AI.chat(c.user.id, c.body.message));
U('GET', 'export', async (db) => {
  const out: any = { exported: new Date().toISOString(), note: 'Money values are in minor units (paise).' };
  for (const t of USER_TABLES) out[t] = await db.q(t === 'settings' ? `select * from settings where key<>'ai'` : `select * from ${t}`);
  return file(JSON.stringify(out, null, 1), `ledger-export-${today()}.json`, 'application/json');
}, false);

// ---- admin: account metadata and system health only ----
A('GET', 'admin', async () => {
  const s = await sys();
  return {
    users: await s.q('select id,username,name,is_admin,disabled,created_at,last_login from users order by id'),
    invites: await s.q(`select id,label,kind,expires_at,created_at from invites where used_at is null and expires_at>now() and kind<>'setup' order by id desc`),
    backup: await B.backupStatus(),
  };
});
A('POST', 'admin/invites', (c) => auth.createInvite('invite', c.body.label));
A('DELETE', 'admin/invites/:id', async (c) => { await (await sys()).q('delete from invites where id=$1', [id(c)]); return { ok: true }; });
A('POST', 'admin/users/:id/:action', async (c) => {
  const s = await sys(), uid = id(c);
  const u = (await s.one('select id,name from users where id=$1', [uid])) ?? notFound('User');
  if (uid === c.user.id) bad("You can't do that to your own account");
  if (c.p[1] === 'disable') { await s.q('update users set disabled=true where id=$1', [uid]); await s.q('delete from sessions where user_id=$1', [uid]); }
  else if (c.p[1] === 'enable') await s.q('update users set disabled=false where id=$1', [uid]);
  else if (c.p[1] === 'reset') return auth.createInvite('reset', u.name, uid, 1);
  else notFound();
  return { ok: true };
});
A('POST', 'admin/backup', () => B.requestBackup());
A('POST', 'admin/collectors', (c) => B.createCollector(c.body.name));
A('DELETE', 'admin/collectors/:id', async (c) => { await (await sys()).q('delete from collectors where id=$1', [id(c)]); return { ok: true }; });
const collectorScript = (platform: string) => {
  const p = platform.toLowerCase();
  const map: Record<string, [string, string, string]> = {
    mac: ['./scripts/external-backup-mac.sh', 'external-backup-mac.sh', 'text/x-shellscript'],
    linux: ['./scripts/external-backup-linux.sh', 'external-backup-linux.sh', 'text/x-shellscript'],
    windows: ['./scripts/external-backup-windows.ps1', 'external-backup-windows.ps1', 'text/plain'],
  };
  return map[p] ?? null;
};
A('GET', 'admin/collector-script/:platform', async (c) => {
  const spec = collectorScript(c.p[0]);
  if (!spec) bad('Unknown platform. Use mac, linux, or windows.');
  return file(await fs.promises.readFile(spec[0], 'utf8'), spec[1], spec[2]);
});
A('GET', 'admin/collector-script', async () => {
  const spec = collectorScript('mac')!;
  return file(await fs.promises.readFile(spec[0], 'utf8'), 'mac-collector.sh', spec[2]);
});

const stream = (p: string, name: string) => new Response(Readable.toWeb(fs.createReadStream(p)) as any, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(fs.statSync(p).size), 'content-disposition': `attachment; filename="${name}"` } });
A('GET', 'admin/backups/:name', async (c) => stream(await B.backupPath(c.p[0]), c.p[0]));

// ---- public API aliases ----
on('GET', 'whoami', async (c) => ({ username: c.user.username, name: c.user.name, scope: c.user.scope ?? 'session' }), { api: true });
on('GET', 'resources', async () => Object.fromEntries(Object.entries(RESOURCES).map(([k, r]) => [k, r.fields.filter((f) => !f.hidden).map((f) => ({ name: f.name, type: f.type, required: !!f.req, ...(f.options ? { options: f.options.map((o) => o[0]) } : {}), ...(f.ref ? { ref: f.ref } : {}) }))])), { api: true });

const json = (d: any, status = 200) => new Response(JSON.stringify(d ?? { ok: true }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const cookieHeader = (v: string | null) => `sid=${v ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${v ? 30 * 86400 : 0}${process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`;

export async function handle(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url);
    let path = url.pathname.replace(/^\/api\//, '').replace(/\/$/, '');
    const bearer = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    const q = Object.fromEntries(url.searchParams);

    if (path.startsWith('collect/')) {
      const col = bearer ? await B.collectorFor(bearer) : null;
      if (!col) throw new HttpError(401, 'Invalid collector token');
      const rest = path.slice(8);
      if (rest === 'list' && req.method === 'GET') return new Response((await B.listBackups()).filter((f) => f.sha256).map((f) => `${f.name} ${f.sha256}`).join('\n') + '\n', { headers: { 'content-type': 'text/plain' } });
      if (rest.startsWith('file/') && req.method === 'GET') return stream(await B.backupPath(rest.slice(5)), rest.slice(5));
      if (rest.startsWith('ack/') && req.method === 'POST') return json(await B.ackBackup(col.id, rest.slice(4)));
      notFound();
    }

    const api = path.startsWith('v1/');
    if (api) path = path.slice(3);
    const cookie = req.headers.get('cookie')?.match(/(?:^|;\s*)sid=([^;]+)/)?.[1];
    let route, m: RegExpMatchArray | null = null;
    for (const r of routes) if (r.m === req.method && (!api || r.api) && (m = path.match(r.re))) { route = r; break; }

    let user: any = null;
    if (api) {
      user = bearer ? await auth.apiKeyUser(bearer) : null;
      if (!user) throw new HttpError(401, 'Missing or invalid API key');
      if (req.method !== 'GET' && user.scope !== 'write') throw new HttpError(403, 'This API key is read-only');
    } else {
      if (req.method !== 'GET' && req.headers.get('x-ledger') !== '1') throw new HttpError(403, 'Missing request header');
      user = await auth.sessionUser(cookie);
    }
    if (!route) throw new HttpError(404, 'Not found');
    if (route.access !== 'public' && !user) throw new HttpError(401, 'Please sign in');
    if (route.access === 'admin' && !user.is_admin) throw new HttpError(403, 'Administrators only');

    let body: any = {};
    if (req.method !== 'GET' && req.method !== 'DELETE' && !path.startsWith('files/')) {
      const text = await req.text();
      if (text.length > 1e6) throw new HttpError(413, 'Request too large');
      if (text) { try { body = JSON.parse(text); } catch { bad('Invalid JSON'); } }
      if (!body || typeof body !== 'object') bad('Invalid JSON body');
    }
    const c: Ctx = { req, q, p: m!.slice(1).map(decodeURIComponent), body, user, cookie, api };
    const out = await route.h(c);
    const res = out instanceof Response ? out : json(out);
    if (c.setCookie !== undefined) res.headers.append('set-cookie', cookieHeader(c.setCookie));
    return res;
  } catch (e: any) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e?.code === '23503') return json({ error: 'That record is linked to something else or no longer exists' }, 400);
    if (e?.code === '23505') return json({ error: 'That already exists' }, 409);
    if (typeof e?.code === 'string' && e.code.startsWith('22')) return json({ error: 'One of the values is invalid' }, 400);
    console.error(e);
    return json({ error: 'Something went wrong on the server' }, 500);
  }
}
