'use client';
import React, { useEffect, useState } from 'react';
import { api, F } from './core';

const Brand = () => <div className="brand"><i>₹</i>Ledger</div>;

function CheckRow({ ok, label, note }: { ok: boolean | null; label: string; note?: string }) {
  const icon = ok === true ? '✓' : ok === false ? '✕' : '…';
  const tone = ok === true ? 'good' : ok === false ? 'bad' : 'muted';
  return (
    <div className="row nw" style={{ gap: 10 }}>
      <span className={tone} style={{ width: 18 }} aria-hidden>{icon}</span>
      <span className="grow"><b>{label}</b>{note && <div className="small muted">{note}</div>}</span>
    </div>
  );
}

export function SetupWizard({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [acct, setAcct] = useState({ name: '', username: '', password: '' });
  const [ai, setAi] = useState({ provider: 'none', key: '', model: '' });

  const load = () => api('setup/status').then(setStatus).catch((e) => setErr(e.message));
  useEffect(() => { load(); const id = setInterval(load, 8000); return () => clearInterval(id); }, []);

  const submitAdmin = (e: React.FormEvent) => { e.preventDefault(); setStep(2); };
  const pickProvider = (id: string) => {
    const p = status?.ai?.providers?.find((x: any) => x.id === id);
    setAi({ provider: id, key: '', model: id === 'none' ? '' : p?.model || '' });
  };
  const finish = async (skipAi: boolean) => {
    setBusy(true); setErr('');
    try {
      const body: any = { ...acct };
      if (!skipAi && ai.provider !== 'none') body.ai = { provider: ai.provider, key: ai.key, model: ai.model };
      await api('setup/complete', 'POST', body);
      setStep(3);
      setTimeout(() => { onDone(); location.href = '/'; }, 1200);
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };

  const checks = status?.checks;

  return (
    <div className="auth">
      <div className="card" style={{ maxWidth: 520 }}>
        <div style={{ marginLeft: -10 }}><Brand /></div>
        {step === 0 && <>
          <h2>Welcome</h2>
          <p className="muted">Ledger is running. Create your admin account and optional AI settings here—no terminal commands.</p>
          <div className="stack" style={{ marginTop: 16 }}>
            {checks ? <>
              <CheckRow ok label="Application" note="Connected to the ledger API." />
              <CheckRow ok={checks.database !== false} label="Database" note="PostgreSQL is reachable." />
              <CheckRow ok={checks.stockApi} label="Indian stock quotes" note={checks.stockApi === false ? 'Sidecar still starting; you can use the app without live stock prices.' : checks.stockApi === null ? 'Not configured.' : 'Quote service responded.'} />
              <CheckRow ok={checks.backups?.configured ? (checks.backups.ok ?? true) : null} label="Encrypted backups" note={checks.backups?.message} />
            </> : <p className="muted">Checking services…</p>}
          </div>
          {status?.hints?.backupKey && <p className="small muted" style={{ marginTop: 12 }}>Back up <code>{status.hints.backupKey}</code> outside this machine—restores need that key.</p>}
          {err && <div className="err" role="alert">{err}</div>}
          <button type="button" className="btn primary big" style={{ width: '100%', marginTop: 16 }} disabled={!status} onClick={() => setStep(1)}>Continue</button>
        </>}
        {step === 1 && <form className="stack" onSubmit={submitAdmin}>
          <h2>Admin account</h2>
          <p className="muted">This account can invite others and open the Admin page.</p>
          <F l="Your name"><input value={acct.name} onChange={(e) => setAcct({ ...acct, name: e.target.value })} required autoFocus autoComplete="name" /></F>
          <F l="Username"><input value={acct.username} onChange={(e) => setAcct({ ...acct, username: e.target.value })} required autoCapitalize="none" autoComplete="username" /></F>
          <F l="Password" help="At least 10 characters"><input type="password" value={acct.password} onChange={(e) => setAcct({ ...acct, password: e.target.value })} required minLength={10} autoComplete="new-password" /></F>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={() => setStep(0)}>Back</button>
            <button type="submit" className="btn primary grow">Continue</button>
          </div>
        </form>}
        {step === 2 && <div className="stack">
          <h2>Assistant (optional)</h2>
          <p className="muted">Connect an AI provider for smarter answers, or skip and use built-in help. Change anytime under Assistant → AI settings.</p>
          <F l="Provider">
            <select value={ai.provider} onChange={(e) => pickProvider(e.target.value)}>
              <option value="none">Built-in answers only</option>
              {(status?.ai?.providers || []).map((p: any) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </F>
          {ai.provider !== 'none' && <>
            <F l="API key"><input type="password" value={ai.key} onChange={(e) => setAi({ ...ai, key: e.target.value })} placeholder="Stored encrypted" autoComplete="off" /></F>
            <F l="Model"><input value={ai.model} onChange={(e) => setAi({ ...ai, model: e.target.value })} required /></F>
          </>}
          {err && <div className="err" role="alert">{err}</div>}
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={() => setStep(1)}>Back</button>
            <button type="button" className="btn" disabled={busy} onClick={() => finish(true)}>Skip</button>
            <button type="button" className="btn primary grow" disabled={busy || (ai.provider !== 'none' && (!ai.key.trim() || !ai.model.trim()))} onClick={() => finish(false)}>{busy ? 'Setting up…' : 'Finish'}</button>
          </div>
        </div>}
        {step === 3 && <>
          <h2>You’re all set</h2>
          <p className="muted">Opening your ledger…</p>
        </>}
      </div>
    </div>
  );
}