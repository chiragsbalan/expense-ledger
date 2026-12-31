'use client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, AppCtx, Ctx, F, Link } from './core';
import { TxnForm } from './txn';
import { Accounts, Budgets, Categories, Dashboard, Recurring, Subscriptions, Transactions } from './daily';
import { Goals } from './goals';
import { Credit, People } from './credit';
import { Insurance, Wealth } from './wealth';
import { Plan, Wishlist } from './plan';
import { Insights, Review } from './insights';
import { Admin, Alerts, Chat, Settings } from './settings';
import { Guide } from './guide';
import { normalizeTheme, storeTheme } from '../shared/theme';

const PAGES: Record<string, [string, React.ComponentType]> = {
  '/': ['Overview', Dashboard], '/transactions': ['Transactions', Transactions], '/recurring': ['Recurring', Recurring], '/subscriptions': ['Subscriptions', Subscriptions],
  '/budgets': ['Budgets', Budgets], '/goals': ['Goals', Goals], '/accounts': ['Accounts', Accounts], '/credit': ['Credit & loans', Credit], '/people': ['People', People],
  '/wealth': ['Wealth', Wealth], '/insurance': ['Insurance', Insurance], '/plan': ['Planning', Plan], '/wishlist': ['Wishlist & Challenges', Wishlist],
  '/insights': ['Insights', Insights], '/review': ['Monthly review', Review], '/chat': ['Assistant', Chat],
  '/categories': ['Categories', Categories], '/alerts': ['Alerts', Alerts], '/settings': ['Settings', Settings], '/admin': ['Admin', Admin],
};
const NAV: [string, string[]][] = [
  ['Daily', ['/', '/transactions', '/recurring', '/subscriptions']], ['Plan', ['/budgets', '/goals', '/plan', '/wishlist']],
  ['Money', ['/accounts', '/credit', '/people', '/wealth', '/insurance']], ['Understand', ['/insights', '/review', '/chat']], ['Setup', ['/categories', '/settings']],
];

class Boundary extends React.Component<{ children: React.ReactNode }, { err: boolean }> {
  state = { err: false };
  static getDerivedStateFromError() { return { err: true }; }
  render() { return this.state.err ? <div className="note bad">This page ran into a problem. <a href="" onClick={() => location.reload()}>Reload</a></div> : this.props.children; }
}

const Brand = () => <div className="brand"><i>₹</i>Ledger</div>;

function Auth({ token, needsSetup }: { token?: string; needsSetup?: boolean }) {
  const [inv, setInv] = useState<any>(null); const [v, setV] = useState({ username: '', name: '', password: '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (token) api('invite/' + token).then((i) => { setInv(i); setV((p) => ({ ...p, name: i.kind === 'invite' ? i.label : '' })); }).catch(() => setErr('This link is invalid or has expired. Ask for a new one.')); }, [token]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api(token ? 'invite/' + token : 'login', 'POST', v); location.href = '/'; } catch (x: any) { setErr(x.message); setBusy(false); }
  };
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const creating = inv && inv.kind !== 'reset';
  return <div className="auth"><div className="card">
    <div style={{ marginLeft: -10 }}><Brand /></div>
    {needsSetup && !token ? <><h2>Almost ready</h2><p className="muted" style={{ marginTop: 8 }}>Run this on the server to get your one-time setup link:</p><pre>./scripts/ledger setup</pre></>
      : token && !inv ? <p className={err ? 'err' : 'muted'}>{err || 'Checking link…'}</p>
      : <form className="stack" onSubmit={submit}>
        <h2>{!inv ? 'Sign in' : inv.kind === 'setup' ? 'Create the admin account' : inv.kind === 'reset' ? `New password for ${inv.username}` : "You're invited"}</h2>
        {creating && <F l="Your name"><input value={v.name} onChange={set('name')} required autoFocus autoComplete="name" /></F>}
        {(!inv || creating) && <F l="Username"><input value={v.username} onChange={set('username')} required autoFocus={!inv} autoComplete="username" autoCapitalize="none" /></F>}
        <F l={inv ? 'Choose a password' : 'Password'} help={inv ? 'At least 10 characters' : undefined}><input type="password" value={v.password} onChange={set('password')} required minLength={inv ? 10 : undefined} autoComplete={inv ? 'new-password' : 'current-password'} /></F>
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn primary big" style={{ width: '100%' }} disabled={busy}>{!inv ? 'Sign in' : creating ? 'Create account' : 'Set password'}</button>
      </form>}
  </div></div>;
}

export default function App() {
  const [me, setMe] = useState<any>(null); const [fatal, setFatal] = useState('');
  const token = typeof location !== 'undefined' ? location.pathname.match(/^\/invite\/(.+)$/)?.[1] : undefined;
  useEffect(() => {
    api('me').then(setMe).catch((e) => setFatal(e.message));
    const out = () => setMe({ user: null }); window.addEventListener('signed-out', out); return () => window.removeEventListener('signed-out', out);
  }, []);
  if (fatal) return <div className="auth"><div className="card"><Brand /><p className="err">{fatal}</p><button className="btn" onClick={() => location.reload()}>Retry</button></div></div>;
  if (!me) return null;
  if (token) return <Auth token={token} />;
  if (!me.user) return <Auth needsSetup={me.needsSetup} />;
  return <Shell />;
}

function Shell() {
  const [b, setB] = useState<any>(null); const [ver, setVer] = useState(0);
  const [url, setUrl] = useState(location.pathname + location.search);
  const [hidden, setHidden] = useState(() => localStorage.getItem('hide') === '1');
  const [toasts, setToasts] = useState<any[]>([]); const [node, setNode] = useState<React.ReactNode>(null);
  const [menu, setMenu] = useState(false); const [stale, setStale] = useState(false);
  const n = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const data = await api('bootstrap');
      storeTheme(normalizeTheme(data.theme));
      setB(data);
      setVer((v) => v + 1);
    } catch (e: any) { console.error(e); }
  }, []);
  const go = useCallback((to: string) => { if (to !== location.pathname + location.search) history.pushState(null, '', to); setUrl(location.pathname + location.search); setMenu(false); setNode(null); window.scrollTo(0, 0); }, []);
  const toast = useCallback((msg: string, o: any = {}) => { const id = ++n.current; setToasts((t) => [...t.filter((x) => !(o.action && x.action)).slice(-1), { id, msg, ...o }]); setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), o.action ? 8000 : 4000); }, []);
  const openTxn = useCallback((init: any = {}) => setNode(<TxnForm key={++n.current} init={init} />), []);
  const toggle = () => setHidden((h) => { localStorage.setItem('hide', h ? '0' : '1'); return !h; });

  useEffect(() => { refresh(); const p = () => { setUrl(location.pathname + location.search); setNode(null); }; window.addEventListener('popstate', p); return () => window.removeEventListener('popstate', p); }, [refresh]);
  useEffect(() => { document.body.classList.toggle('hide-amounts', hidden); }, [hidden]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test((e.target as any).tagName) || document.querySelector('.overlay')) return; if (e.key === 'n') { e.preventDefault(); openTxn(); } if (e.key === 'h') toggle(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [openTxn]);
  useEffect(() => { if (b?.user.is_admin) api('admin').then((d) => setStale(d.backup.stale)).catch(() => {}); }, [b?.user.is_admin]);

  const [path, search] = url.split('?');
  const query = useMemo(() => new URLSearchParams(search || ''), [search]);
  const ctx: AppCtx = useMemo(() => ({ b, ver, refresh, hidden, toast, go, query, openTxn, modal: setNode }), [b, ver, refresh, hidden, toast, go, query, openTxn]);
  const page = PAGES[path.replace(/(.)\/$/, '$1')];
  useEffect(() => { document.title = page ? `${page[0]} · Ledger` : 'Ledger'; }, [page]);
  if (!b) return <div className="empty" style={{ marginTop: '30vh' }}>Loading…</div>;
  const Page = page?.[1];
  const nav = b.user.is_admin ? NAV.map(([h, l]) => [h, h === 'Setup' ? [...l, '/admin'] : l] as [string, string[]]) : NAV;
  return (
    <Ctx.Provider value={ctx}>
      <div className="shell">
        <aside className={'side' + (menu ? ' open' : '')}>
          <Brand />
          <nav className="nav">{nav.map(([h, links]) => <div key={h}><div className="navh">{h}</div>{links.map((l) => <Link key={l} to={l} className={path === l ? 'on' : ''}>{PAGES[l][0]}{l === '/recurring' && b.pending > 0 && <span className="badge">{b.pending}</span>}{l === '/admin' && stale && <span className="badge">!</span>}</Link>)}</div>)}</nav>
        </aside>
        {menu && <div style={{ position: 'fixed', inset: 0, zIndex: 55 }} onClick={() => setMenu(false)} />}
        <div className="main">
          <header className="top">
            <button className="btn ghost menu" aria-label="Menu" onClick={() => setMenu(true)}>☰</button>
            <span className="grow" />
            <button className="btn" onClick={toggle} aria-pressed={hidden} title="Toggle amounts (H)">{hidden ? 'Show amounts' : 'Hide amounts'}</button>
            <Link to="/alerts" className="btn"><span aria-label="Alerts">🔔</span>{b.unread > 0 && <span className="badge">{b.unread}</span>}</Link>
            <button className="btn primary add" onClick={() => openTxn()} title="Add (N)">+ Add</button>
          </header>
          <main className="content">
            {stale && path === '/' && <div className="note warn">No backup has been collected in the last 3 days. <Link to="/admin">Check backups</Link></div>}
            <Guide />
            {Page ? <Boundary key={path}><Page /></Boundary> : <div className="empty">Page not found. <Link to="/">Go home</Link></div>}
          </main>
        </div>
      </div>
      <button className="fab" aria-label="Add transaction" onClick={() => openTxn()}>+</button>
      {node}
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={'toast' + (t.err ? ' err' : '')}><span>{t.msg}</span>{t.action && <button onClick={() => { t.action[1](); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>{t.action[0]}</button>}</div>)}</div>
    </Ctx.Provider>
  );
}
