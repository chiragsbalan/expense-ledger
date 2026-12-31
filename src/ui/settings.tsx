'use client';
import React, { useEffect, useRef, useState } from 'react';
import { api, Card, Chk, Empty, F, fd, fdt, FormModal, Head, KV, Load, Modal, Pill, Seg, T, useAct, useApp, useData } from './core';
import { applyTheme, normalizeTheme, readStoredTheme, storeTheme, type ThemePref } from '../shared/theme';
import { replayGuide } from './guide';

function copy(text: string, toast: any) {
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => toast('Copied'));
  else { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); toast('Copied'); }
}
function Secret({ title, text, note }: { title: string; text: string; note: string }) {
  const { modal, toast } = useApp();
  const close = () => modal(null);
  return <Modal title={title} onClose={close} foot={false}><p>{note}</p><pre data-testid="secret">{text}</pre>
    <div className="mf"><span className="grow" /><button type="button" className="btn danger" onClick={close}>Cancel</button><button type="button" className="btn" onClick={() => copy(text, toast)}>Copy</button><button type="button" className="btn primary" onClick={close}>Done</button></div>
  </Modal>;
}

export function Alerts() {
  const q = useData<any[]>('alerts'); const { act } = useAct(); const { go, refresh } = useApp();
  const icon: any = { bad: '⛔', warn: '⚠️', good: '✅', info: 'ℹ️' };
  return (<>
    <Head title="Alerts"><button className="btn" onClick={() => act(() => api('alerts/read', 'POST', {}))}>Mark all read</button><button className="btn ghost" onClick={() => act(() => api('alerts/clear', 'POST', {}))}>Clear read</button></Head>
    <Load q={q}>{(all: any[]) => { const rows = all.filter((a) => a.level !== 'cleared'); return <Card>{!rows.length ? <Empty>You're all caught up.</Empty> : <div className="list">{rows.map((a) => (
      <div key={a.id} className="li click" style={{ opacity: a.read ? 0.6 : 1 }} onClick={async () => { if (!a.read) await api('alerts/read', 'POST', { id: a.id }); refresh(); if (a.link) go(a.link); }}>
        <div className="ico">{icon[a.level] || 'ℹ️'}</div><div className="grow"><div className={a.read ? '' : 'b'}><T s={a.title} /></div>{a.body && <div className="small muted"><T s={a.body} /></div>}</div><span className="small muted">{fd(a.created_at.slice(0, 10), false)}</span>
      </div>))}</div>}</Card>; }}</Load>
  </>);
}

const Rich = ({ s }: { s: string }) => <>{s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}><T s={p.slice(2, -2)} /></b> : <T key={i} s={p.replace(/^#+ /gm, '')} />))}</>;

export function Chat() {
  const q = useData<any[]>('chat'); const cfg = useData('ai/config'); const { modal } = useApp(); const { act } = useAct();
  const [msg, setMsg] = useState(''); const [pending, setPending] = useState(''); const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [q.data, pending]);
  const send = async (text: string) => {
    if (!text.trim() || pending) return;
    setPending(text); setMsg(''); setErr('');
    try { const r = await api('chat', 'POST', { message: text }); q.setData([...(q.data || []), { id: 'u' + Date.now(), role: 'user', content: text }, { id: 'a' + Date.now(), role: 'assistant', content: r.reply }]); }
    catch (e: any) { setErr(e.message); setMsg(text); } finally { setPending(''); }
  };
  const c = cfg.data; const on = c && (c.provider !== 'none' || c.serverDefault);
  return (<>
    <Head title="Assistant" sub={c ? (on ? `Connected to ${c.provider === 'none' ? 'the server default model' : c.model}` : 'Built-in answers. Connect an AI provider for open-ended questions.') : ''}>
      {q.data?.length ? <button className="btn ghost" onClick={() => act(() => api('chat', 'DELETE'))}>Clear</button> : null}
      {c && <button className="btn" onClick={() => modal(<AiForm c={c} />)}>AI settings</button>}
    </Head>
    <Card>
      <div className="chat" ref={box}>
        {q.data && !q.data.length && !pending && <Empty>Ask about your money.</Empty>}
        {q.data?.map((m) => <div key={m.id} className={'msg ' + m.role}>{m.role === 'user' ? m.content : <Rich s={m.content} />}</div>)}
        {pending && <><div className="msg user">{pending}</div><div className="msg muted">Thinking…</div></>}
      </div>
      {err && <div className="err" style={{ margin: '8px 0' }}>{err}</div>}
      <div className="chips" style={{ margin: '12px 0' }}>{['How much did I spend this month?', 'Spending last month', 'What is my net worth?', 'How are my budgets?', 'Upcoming cash flow', 'How can I improve?'].map((s) => <button key={s} className="chip small" onClick={() => send(s)}>{s}</button>)}</div>
      <form className="row nw" onSubmit={(e) => { e.preventDefault(); send(msg); }}><input className="grow" aria-label="Message" placeholder="Ask a question…" value={msg} onChange={(e) => setMsg(e.target.value)} /><button className="btn primary" disabled={!!pending || !msg.trim()}>Send</button></form>
    </Card>
  </>);
}
function AiForm({ c }: { c: any }) {
  const [v, setV] = useState<any>({ provider: c.provider, model: c.model, url: c.url, key: '', detail: c.detail });
  return <FormModal title="AI settings" onSubmit={() => api('ai/config', 'PUT', v)}>
    <F l="Provider" full><select value={v.provider} onChange={(e) => setV({ ...v, provider: e.target.value, model: c.providers[e.target.value]?.model || '', key: '' })}><option value="none">None (built-in answers)</option>{Object.entries<any>(c.providers).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}{c.customAllowed && <option value="custom">Custom OpenAI-compatible (e.g. Ollama)</option>}</select></F>
    {v.provider !== 'none' && <>
      {v.provider === 'custom' && <F l="Base URL" full help="For Ollama on your network: http://192.168.x.x:11434/v1"><input value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} required /></F>}
      <F l="Model" full><input value={v.model} onChange={(e) => setV({ ...v, model: e.target.value })} required /></F>
      <F l="API key" full help={c.hasKey && c.provider === v.provider ? 'A key is saved. Leave blank to keep it.' : 'Stored encrypted on the server.'}><input type="password" autoComplete="off" value={v.key} onChange={(e) => setV({ ...v, key: e.target.value })} /></F>
      <Chk v={v.detail} set={(x) => setV({ ...v, detail: x })}>Also send my 60 most recent transactions</Chk>
      <div className="note full" style={{ margin: 0 }}>Each question sends a summary of your finances (totals, account names and balances, budgets, goals, loans, people) to this provider.</div>
    </>}
  </FormModal>;
}

function PasswordForm() {
  const [pw, setPw] = useState({ current: '', next: '' });
  const { modal } = useApp();
  const { act } = useAct();
  return (
    <FormModal title="Change password" submit="Update password" onSubmit={() => act(async () => {
      await api('password', 'POST', pw);
      modal(null);
    }, 'Password changed. Other devices were signed out.')}>
      <F l="Current password" full><input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} required autoFocus /></F>
      <F l="New password" full><input type="password" autoComplete="new-password" minLength={10} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} required /></F>
    </FormModal>
  );
}

type PlanningAnchor = 'calendar' | 'penultimate' | 'last' | 'day';

export function Settings() {
  const { b, refresh, go } = useApp(); const { act } = useAct(); const { modal } = useApp();
  const [name, setName] = useState(b.user.name);
  const [theme, setTheme] = useState<ThemePref>(() => normalizeTheme(b.theme ?? readStoredTheme()));
  const [plan, setPlan] = useState<{ anchor: PlanningAnchor; day: number }>(() => ({
    anchor: (b.planningPeriod?.anchor as PlanningAnchor) || 'calendar',
    day: Number(b.planningPeriod?.day) || 1,
  }));
  const keys = useData<any[]>('keys');
  const origin = location.origin;
  useEffect(() => {
    const t = normalizeTheme(b.theme);
    setTheme(t);
    applyTheme(t);
    storeTheme(t);
  }, [b.theme]);
  useEffect(() => {
    setPlan({ anchor: (b.planningPeriod?.anchor as PlanningAnchor) || 'calendar', day: Number(b.planningPeriod?.day) || 1 });
  }, [b.planningPeriod]);
  const savePlan = () => act(async () => {
    const body = plan.anchor === 'day' ? { anchor: 'day', day: plan.day } : { anchor: plan.anchor };
    await api('planning-period', 'PUT', body);
    refresh();
  }, 'Saved');
  const setThemePref = (t: ThemePref) => act(async () => {
    setTheme(t);
    storeTheme(t);
    await api('theme', 'PUT', { theme: t });
  }, 'Saved');
  return (<>
    <Head title="Settings">
      <button type="button" className="btn" onClick={() => modal(<PasswordForm />)}>Change password</button>
      <button type="button" className="btn danger" onClick={async () => { await api('logout', 'POST'); location.href = '/'; }}>Sign out</button>
    </Head>
    <div className="grid g2">
      <Card title="Appearance">
        <F l="Theme" help="System follows your device light/dark setting">
          <Seg opts={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} value={theme} onChange={(v) => setThemePref(v as ThemePref)} />
        </F>
      </Card>
      <Card title="Planning month">
        <form className="form" onSubmit={(e) => { e.preventDefault(); savePlan(); }}>
          <F l="Month starts on" help="Overview, budgets, and monthly review use this range. Second-to-last weekday matches many salary cycles (December pay counts toward January).">
            <select value={plan.anchor} onChange={(e) => setPlan({ ...plan, anchor: e.target.value as PlanningAnchor })}>
              <option value="calendar">Calendar month</option>
              <option value="penultimate">Second-to-last weekday</option>
              <option value="last">Last weekday</option>
              <option value="day">Fixed day each month</option>
            </select>
          </F>
          {plan.anchor === 'day' && <F l="Start day (1–31)" full><input type="number" min={1} max={31} value={plan.day} onChange={(e) => setPlan({ ...plan, day: Number(e.target.value) || 1 })} /></F>}
          <div className="full"><button type="submit" className="btn">Save planning month</button></div>
        </form>
      </Card>
      <Card title="Profile"><form className="form" onSubmit={(e) => { e.preventDefault(); act(() => api('profile', 'POST', { name }), 'Saved'); }}>
        <F l="Name"><input value={name} onChange={(e) => setName(e.target.value)} required /></F><F l="Username"><input value={b.user.username} disabled /></F><div className="full"><button className="btn">Save</button></div></form></Card>
    </div>
    <Card title="API keys" right={<button className="btn sm primary" onClick={() => modal(<KeyForm />)}>Create key</button>} style={{ marginBottom: 14 }}>
      <Load q={keys}>{(rows: any[]) => !rows.length ? <Empty>Create a key to read or add data from scripts and shortcuts.</Empty> : <div className="list">{rows.map((k) => <div className="li" key={k.id}><div className="grow"><b>{k.name}</b> <code className="muted">{k.prefix}…</code> <Pill t={k.scope === 'write' ? 'warn' : ''}>{k.scope === 'write' ? 'Read & write' : 'Read only'}</Pill><div className="small muted">Last used {fdt(k.last_used)}{k.expires_at ? ` · expires ${fd(k.expires_at.slice(0, 10))}` : ''}</div></div><button className="btn sm danger" onClick={() => confirm(`Revoke "${k.name}"?`) && act(() => api('keys/' + k.id, 'DELETE'), 'Key revoked')}>Revoke</button></div>)}</div>}</Load>
      <details><summary>API reference</summary>
        <p className="small">Send <code>Authorization: Bearer YOUR_KEY</code>. Amounts are integers in paise (₹120 = 12000). Dates are YYYY-MM-DD.</p>
        <pre>{`curl -H "Authorization: Bearer $KEY" ${origin}/api/v1/summary?month=${b.today.slice(0, 7)}

curl -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \\
  -d '{"kind":"expense","amount":12000,"account_id":${b.accounts[0]?.id ?? 1},"item_id":${b.items[0]?.id ?? 1},"note":"Auto to work"}' \\
  ${origin}/api/v1/txns`}</pre>
        <div className="tw"><table className="small"><tbody>{[
          ['GET /whoami', 'Check the key'], ['GET /summary?month=YYYY-MM', 'Totals and breakdown'], ['GET /accounts', 'Accounts with balances'],
          ['GET /txns?q=&from=&to=&kind=&account=&category=&group=&item=&limit=&offset=', 'List transactions'], ['GET /txns.csv', 'Export with the same filters'],
          ['POST /txns · PUT /txns/:id · DELETE /txns/:id', 'kind: expense, income, transfer, refund, emi, person, allocate, release, sell'],
          ['GET, POST /r/:resource · PUT, DELETE /r/:resource/:id', 'categories, groups, items, accounts, budgets, goals, recurring, subscriptions, holdings…'], ['GET /resources', 'Fields for every resource'],
          ['GET /budgets /goals /recurring /subscriptions /cards /loans /people', ''], ['GET /portfolio /networth /assets /cashflow /analytics /report /score', ''], ['POST /files/txns/:id?name=x.pdf', 'Upload a raw file body'],
        ].map(([a, d]) => <tr key={a}><td><code>{a}</code></td><td className="muted">{d}</td></tr>)}</tbody></table></div>
      </details>
    </Card>
    <div className="stack">
      <Card title="Setup guide"><div className="row"><span className="grow muted">Walk through Money and Plan again before recording transactions.</span><button className="btn" onClick={async () => { await replayGuide(); await refresh(); go('/'); }}>Replay guide</button></div></Card>
      <Card title="Your data"><div className="row"><a className="btn" href="/api/export">Download everything (JSON)</a><a className="btn" href="/api/txns.csv">Transactions (CSV)</a></div></Card>
    </div>
  </>);
}
function KeyForm() {
  const [v, setV] = useState({ name: '', scope: 'read', days: 365 }); const { modal, refresh } = useApp();
  return <FormModal title="Create API key" submit="Create" keep onSubmit={async () => { const k = await api('keys', 'POST', v); await refresh(); modal(<Secret title="Your new API key" text={k.key} note="Copy it now. It won't be shown again." />); }}>
    <F l="Name" full><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required autoFocus /></F>
    <F l="Access"><select value={v.scope} onChange={(e) => setV({ ...v, scope: e.target.value })}><option value="read">Read only</option><option value="write">Read & write</option></select></F>
    <F l="Expires"><select value={v.days} onChange={(e) => setV({ ...v, days: Number(e.target.value) })}><option value={30}>In 30 days</option><option value={90}>In 90 days</option><option value={365}>In 1 year</option><option value={0}>Never</option></select></F>
  </FormModal>;
}

const size = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.ceil(n / 1e3) + ' KB');
export function Admin() {
  const q = useData('admin'); const { act } = useAct(); const { modal, b } = useApp();
  const link = (t: string) => `${location.origin}/invite/${t}`;
  const show = async (p: Promise<any>, title: string, note: string) => { const r = await act(() => p); if (r) modal(<Secret title={title} text={link(r.token)} note={note} />); };
  useEffect(() => { if (!q.data?.backup.pending) return; const h = setTimeout(q.reload, 5000); return () => clearTimeout(h); }, [q.data]);
  return (<>
    <Head title="Admin" sub="Manage access and backups. Other people's finances are never shown here." />
    <Load q={q}>{(d) => { const bk = d.backup; return (<div className="stack">
      {bk.status?.error && <div className="note bad"><b>Last backup failed:</b> {bk.status.error}</div>}
      {bk.noRecent && !bk.status?.error && <div className="note warn">No backup has been made in the last 36 hours.</div>}
      <Card title="People" right={<button className="btn sm primary" onClick={() => { const l = prompt('Who is this invite for?'); if (l !== null) show(api('admin/invites', 'POST', { label: l }), 'Invite link', 'Send this link to them. It works once and expires in 7 days.'); }}>Invite someone</button>}>
        <div className="list">{d.users.map((u: any) => <div className="li" key={u.id} style={{ flexWrap: 'wrap' }}><div className="grow"><b>{u.name}</b> <span className="muted">@{u.username}</span> {u.is_admin && <Pill t="acc">Admin</Pill>} {u.disabled && <Pill t="bad">Disabled</Pill>}<div className="small muted">Last sign-in {fdt(u.last_login)}</div></div>
          {u.id !== b.user.id && <><button className="btn sm" onClick={() => confirm(`Create a password reset link for ${u.name}? They will be notified when it's used.`) && show(api(`admin/users/${u.id}/reset`, 'POST'), 'Password reset link', 'Valid for 24 hours.')}>Reset password</button>
            <button className="btn sm danger" onClick={() => act(() => api(`admin/users/${u.id}/${u.disabled ? 'enable' : 'disable'}`, 'POST'))}>{u.disabled ? 'Enable' : 'Disable'}</button></>}</div>)}
          {d.invites.map((i: any) => <div className="li" key={'i' + i.id}><div className="grow">{i.kind === 'reset' ? 'Reset' : 'Invite'} pending{i.label ? ` for ${i.label}` : ''}<div className="small muted">Expires {fdt(i.expires_at)}</div></div><button className="btn sm" onClick={() => act(() => api('admin/invites/' + i.id, 'DELETE'), 'Revoked')}>Revoke</button></div>)}</div>
      </Card>
      <div className="grid g2">
        <Card title="Backups" right={<button className="btn sm" disabled={bk.pending} onClick={() => act(() => api('admin/backup', 'POST'), 'Backup requested')}>{bk.pending ? 'Backing up…' : 'Back up now'}</button>}>
          <KV k="Last collected">{fdt(bk.lastCollected)}</KV><KV k="Background worker">{bk.worker ? fdt(bk.worker.at) + (bk.worker.failed ? ` (${bk.worker.failed} failed)` : '') : 'Not seen yet'}</KV>
          <div className="list" style={{ marginTop: 8 }}>{bk.files.map((f: any) => <div className="li" key={f.name}><span className="grow">{fdt(f.created)}</span><span className="small muted">{size(f.size)}</span><a className="btn sm" href={`/api/admin/backups/${f.name}`}>Download</a></div>)}</div>
          {!bk.files.length && <Empty>No backups yet.</Empty>}
          <p className="small muted" style={{ marginTop: 8 }}>Keeps the 3 newest encrypted backups. Store the backup key off this server.</p>
        </Card>
        <Card title="External backup" right={<button className="btn sm primary" onClick={() => modal(<ExternalBackupSetup />)}>Set up</button>}>
          <p className="small muted">Another computer can fetch the server backup every Sunday at 10:00 (local time) and keeps only the latest copy.</p>
          <div className="list">{bk.collectors.map((c: any) => <div className="li" key={c.id}><div className="grow"><b>{c.name}</b><div className="small muted">Checked in {fdt(c.last_seen)} · collected {fdt(c.last_collected)}</div></div><button className="btn sm danger" onClick={() => confirm('Revoke this collector?') && act(() => api('admin/collectors/' + c.id, 'DELETE'), 'Revoked')}>Revoke</button></div>)}</div>
        </Card>
      </div>
    </div>); }}</Load>
  </>);
}
type BackupPlatform = 'mac' | 'linux' | 'windows';
const PLATFORM_META: Record<BackupPlatform, { label: string; file: string; collectorName: string; cmd: (origin: string, token: string) => string; hint: string }> = {
  mac: {
    label: 'Mac',
    file: 'external-backup-mac.sh',
    collectorName: 'Mac',
    cmd: (o, t) => `bash ~/Downloads/external-backup-mac.sh install ${o} ${t}`,
    hint: 'Run in Terminal. Backups go to ~/LedgerBackups by default.',
  },
  linux: {
    label: 'Linux',
    file: 'external-backup-linux.sh',
    collectorName: 'Linux',
    cmd: (o, t) => `bash ~/Downloads/external-backup-linux.sh install ${o} ${t}`,
    hint: 'Run in a terminal. Requires curl and crontab. Backups go to ~/LedgerBackups by default.',
  },
  windows: {
    label: 'Windows',
    file: 'external-backup-windows.ps1',
    collectorName: 'Windows',
    cmd: (o, t) => `powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\\Downloads\\external-backup-windows.ps1" install ${o} ${t}`,
    hint: 'Run in PowerShell. Backups go to %USERPROFILE%\\LedgerBackups by default.',
  },
};

function ExternalBackupSetup() {
  const { modal, toast } = useApp();
  const { act } = useAct();
  const [platform, setPlatform] = useState<BackupPlatform>('mac');
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const meta = PLATFORM_META[platform];
  const origin = typeof location !== 'undefined' ? location.origin : '';
  const continueSetup = async () => {
    setBusy(true);
    try {
      const r = await act(() => api('admin/collectors', 'POST', { name: meta.collectorName }));
      if (r?.token) setToken(r.token);
    } finally { setBusy(false); }
  };
  const cmd = token ? meta.cmd(origin, token) : '';
  return (
    <Modal title="Set up external backup" onClose={() => modal(null)} foot={false}>
      {!token ? <>
        <p className="muted">Choose where you want an extra copy of the encrypted server backup.</p>
        <div style={{ margin: '12px 0' }}>
          <Seg opts={[['mac', 'Mac'], ['windows', 'Windows'], ['linux', 'Linux']]} value={platform} onChange={(v) => setPlatform(v as BackupPlatform)} />
        </div>
        <p className="small muted">{meta.hint}</p>
        <div className="mf"><span className="grow" /><button type="button" className="btn danger" onClick={() => modal(null)}>Cancel</button><button type="button" className="btn primary" disabled={busy} onClick={continueSetup}>{busy ? 'Creating…' : 'Continue'}</button></div>
      </> : <>
        <p className="small muted">Platform: <b>{meta.label}</b> · token shown only once</p>
        <p>1. <a href={`/api/admin/collector-script/${platform}`} download>{meta.file}</a></p>
        <p>2. Run this command on that {meta.label} computer:</p>
        <pre>{cmd}</pre>
        <p className="small muted">{meta.hint} Re-run install after downloading an updated script to pick up schedule changes.</p>
        <div className="mf"><span className="grow" /><button type="button" className="btn danger" onClick={() => modal(null)}>Cancel</button><button type="button" className="btn" onClick={() => copy(cmd, toast)}>Copy command</button><button type="button" className="btn primary" onClick={() => modal(null)}>Done</button></div>
      </>}
    </Modal>
  );
}
