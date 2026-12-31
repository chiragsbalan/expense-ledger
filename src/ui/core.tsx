'use client';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { suggestHoldingItem } from '../shared/holdings';
import { fmtMoney, parseMoney, shiftMonth, diffDays } from '../shared/util';
import { RESOURCES, Field, isHoldingMf } from '../shared/resources';

export async function api<T = any>(path: string, method = 'GET', body?: any): Promise<T> {
  const res = await fetch('/api/' + path, { method, headers: { 'x-ledger': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== 'login') window.dispatchEvent(new Event('signed-out'));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
export const qs = (o: Record<string, any>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined) as any).toString();

export interface AppCtx {
  b: any; ver: number; refresh: () => Promise<void>; hidden: boolean;
  toast: (msg: string, o?: { err?: boolean; action?: [string, () => any] }) => void;
  go: (to: string) => void; query: URLSearchParams;
  openTxn: (init?: any) => void; modal: (node: React.ReactNode | null) => void;
}
export const Ctx = createContext<AppCtx>(null as any);
export const useApp = () => useContext(Ctx);

export function useData<T = any>(path: string | null) {
  const { ver } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>(path).then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [path, ver, n]);
  return { data, error, reload: () => setN((x) => x + 1), setData };
}

/** Run a mutation, toast the outcome and refresh. */
export function useAct() {
  const { toast, refresh } = useApp();
  const [busy, setBusy] = useState(false);
  const act = useCallback(async (fn: () => Promise<any>, ok?: string | ((r: any) => string)) => {
    setBusy(true);
    try { const r = await fn(); if (ok) toast(typeof ok === 'function' ? ok(r) : ok); await refresh(); return r ?? true; }
    catch (e: any) { toast(e.message, { err: true }); return false; }
    finally { setBusy(false); }
  }, [toast, refresh]);
  return { act, busy };
}

export const MASK = '₹ ••••';
export function useFmt() {
  const { hidden } = useApp();
  return (v: number, cur = 'INR', o: any = {}) => (hidden ? (cur === 'INR' ? MASK : cur + ' ••••') : fmtMoney(v, cur, o));
}
export function M({ v, cur, compact, sign, tone, whole }: { v: number | null | undefined; cur?: string; compact?: boolean; sign?: boolean; tone?: boolean | string; whole?: boolean }) {
  const f = useFmt();
  if (v === null || v === undefined) return <span className="muted">–</span>;
  const cls = tone === true ? (v < 0 ? 'bad' : v > 0 ? 'good' : '') : tone || '';
  return <span className={'money ' + cls}>{f(whole ? Math.round(v / 100) * 100 : v, cur, { compact, sign })}</span>;
}
/** Rupee (not paise) amount. */
export const R = ({ v, tone }: { v: number; tone?: boolean | string }) => <M v={Math.round(v) * 100} tone={tone} />;
/** Mask currency amounts embedded in free text. */
export function T({ s }: { s: string }) {
  const { hidden } = useApp();
  if (!hidden || !s) return <>{s}</>;
  return <>{s.replace(/[-−]?(?:(?:[A-Z]{1,3})?[₹$€£¥]|\b(?:Rs\.?|INR|USD|EUR|GBP|AED|CHF|SGD|JPY|CHF|THB|SAR|QAR|MYR|IDR)|₹)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:Cr|L|K|M|lakhs?|crores?)\b)?/g, MASK)}</>;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fd = (d?: string | null, year = true) => (d ? `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}${year ? ' ' + d.slice(0, 4) : ''}` : '–');
export const fm = (m: string, short = false) => `${MON[Number(m.slice(5, 7)) - 1]}${short ? '' : ' ' + m.slice(0, 4)}`;
export const fdt = (d?: string | null) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
export function rel(d: string, t: string) {
  const n = diffDays(t, d);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n < 0 ? `${-n} days ago` : n <= 60 ? `in ${n} days` : fd(d);
}
export const pc = (v: number | null | undefined, d = 0) => (v === null || v === undefined || !isFinite(v) ? '–' : v.toFixed(d) + '%');

export const Head = ({ title, sub, children }: { title: string; sub?: React.ReactNode; children?: React.ReactNode }) => (
  <div className="head"><div><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div><div className="row noprint">{children}</div></div>
);
export const Card = ({ title, right, children, style }: { title?: React.ReactNode; right?: React.ReactNode; children?: React.ReactNode; style?: React.CSSProperties }) => (
  <section className="card" style={style}>{(title || right) && <div className="ch"><h2>{title}</h2>{right && <div className="row">{right}</div>}</div>}{children}</section>
);
export const Stat = ({ l, v, s }: { l: string; v: React.ReactNode; s?: React.ReactNode }) => <div className="card stat"><div className="l">{l}</div><div className="v">{v}</div>{s && <div className="s">{s}</div>}</div>;
export const KV = ({ k, children }: { k: React.ReactNode; children: React.ReactNode }) => <div className="kv"><span>{k}</span><span className="right">{children}</span></div>;
export const Bar = ({ v, tone }: { v: number; tone?: string }) => <div className={'bar ' + (tone || '')}><i style={{ width: Math.max(0, Math.min(100, v || 0)) + '%' }} /></div>;
export const Empty = ({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) => <div className="empty"><div>{children}</div>{action}</div>;
export const Pill = ({ t, children }: { t?: string; children: React.ReactNode }) => <span className={'pill ' + (t || '')}>{children}</span>;
export function Load({ q, children }: { q: { data: any; error: string }; children: (d: any) => React.ReactNode }) {
  if (q.error) return <div className="note bad">{q.error}</div>;
  if (!q.data) return <div className="empty">Loading…</div>;
  return <>{children(q.data)}</>;
}
export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} className={k === value ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function useTab(def: string): [string, (v: string) => void] {
  const { query, go } = useApp();
  return [query.get('tab') || def, (v) => go(`${location.pathname}?tab=${v}`)];
}
export const Seg = ({ opts, value, onChange }: { opts: [string, string][]; value: string; onChange: (v: any) => void }) => (
  <div className="seg">{opts.map(([k, l]) => <button type="button" key={k} className={k === value ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>
);
export const MonthNav = ({ m, set }: { m: string; set: (m: string) => void }) => (
  <div className="row nw"><button className="btn sm" aria-label="Previous month" onClick={() => set(shiftMonth(m, -1))}>‹</button><span className="b" style={{ minWidth: 80, textAlign: 'center' }}>{fm(m)}</span><button className="btn sm" aria-label="Next month" onClick={() => set(shiftMonth(m, 1))}>›</button></div>
);
export const F = ({ l, help, full, children }: { l: string; help?: React.ReactNode; full?: boolean; children: React.ReactNode }) => (
  <label className={'f' + (full ? ' full' : '')}><span>{l}</span>{children}{help && <small>{help}</small>}</label>
);
export const Chk = ({ v, set, children }: { v: boolean; set: (v: boolean) => void; children: React.ReactNode }) => (
  <label className="chk full"><input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} />{children}</label>
);
export function Link({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) {
  const { go } = useApp();
  return <a href={to} className={className} onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(to); } }}>{children}</a>;
}

export function MoneyIn({ v, set, ...rest }: { v: number | null | undefined; set: (v: number | null) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const show = (x: any) => (x === null || x === undefined ? '' : String(x / 100));
  const [s, setS] = useState(show(v));
  const last = useRef(v);
  useEffect(() => { if (v !== last.current) { last.current = v; setS(show(v)); } }, [v]);
  return <input inputMode="decimal" autoComplete="off" {...rest} className={'money-in ' + (rest.className || '')} value={s} onChange={(e) => { setS(e.target.value); const n = parseMoney(e.target.value); last.current = n; set(n); }} />;
}
export function NumIn({ v, set, ...rest }: { v: number | null | undefined; set: (v: number | null) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return <input type="number" step="any" {...rest} value={v ?? ''} onChange={(e) => set(e.target.value === '' ? null : Number(e.target.value))} />;
}

/** Bottom bar for modals: red Cancel immediately left of any primary actions. */
export function ModalFooter({ onCancel, children }: { onCancel: () => void; children?: React.ReactNode }) {
  return (
    <div className="mf">
      <span className="grow" />
      <button type="button" className="btn danger" onClick={onCancel}>Cancel</button>
      {children}
    </div>
  );
}

export function Modal({ title, onClose, children, wide, foot }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; /** Pass `false` when the body includes its own footer. */ foot?: false | React.ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const footer = foot === false ? null : (foot ?? <ModalFooter onCancel={onClose} />);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title}>
        <div className="mh"><h2 style={{ fontSize: 18 }}>{title}</h2></div>
        {children}
        {footer}
      </div>
    </div>
  );
}
/** A modal form with submit handling. */
export function FormModal({ title, onSubmit, children, submit = 'Save', wide, extra, keep }: { title: string; onSubmit: () => Promise<any>; children: React.ReactNode; submit?: string; wide?: boolean; extra?: React.ReactNode; keep?: boolean }) {
  const { modal, refresh } = useApp();
  const close = () => modal(null);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={close} wide={wide} foot={false}>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await onSubmit(); if (!keep) close(); await refresh(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } }}>
        <div className="form">{children}</div>
        {err && <div className="err" role="alert" style={{ marginTop: 12 }}>{err}</div>}
        <div className="mf">{extra}<span className="grow" /><button type="button" className="btn danger" onClick={close}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : submit}</button></div>
      </form>
    </Modal>
  );
}

// ---- pickers ----
export function useLookup() {
  const { b } = useApp();
  const find = (k: string, id: any) => b[k]?.find((x: any) => x.id === Number(id));
  const kindOf = (item: any) => find('categories', item?.category_id)?.kind;
  return { b, find, kindOf };
}
export const itemIcon = (item: any, group?: any) => item?.icon || group?.icon || '';
const EMOJIS = ['🚕', '🚌', '🚇', '⛽', '✈️', '🍛', '🛒', '☕', '🏠', '💡', '💧', '📱', '🌐', '📺', '💊', '🏥', '🏋️', '🛍️', '👕', '💻', '🎁', '🎬', '🏖️', '🎮', '📚', '🎓', '🏦', '💳', '🛡️', '📈', '💰', '🎯', '📦', '💼', '🧾', '🔁', '❤️', '🐶', '⭐'];
export function EmojiPick({ v, set }: { v: any; set: (v: string) => void }) {
  return (
    <div className="emoji-pick">
      <div className="chips">{EMOJIS.map((e) => <button type="button" key={e} className={'chip' + (v === e ? ' on' : '')} aria-label={'Emoji ' + e} onClick={() => set(e)}>{e}</button>)}</div>
      <input aria-label="Emoji" value={v ?? ''} maxLength={8} placeholder="Or paste an emoji" onChange={(e) => set(e.target.value)} />
    </div>
  );
}
export function ItemSelect({ v, set, kind, blank = 'Choose item…', ...rest }: { v: any; set: (v: number | null) => void; kind?: string; blank?: string | false; [k: string]: any }) {
  const { b, find, kindOf } = useLookup();
  const ok = (i: any) => { const k = kindOf(i); return (!i.archived || i.id === Number(v)) && (kind === 'any' || (kind ? (kind === 'out' ? k !== 'income' : k === kind) : true)); };
  return (
    <select value={v ?? ''} onChange={(e) => set(e.target.value ? Number(e.target.value) : null)} {...rest}>
      {blank !== false && <option value="">{blank}</option>}
      {b.groups.map((g: any) => { const its = b.items.filter((i: any) => i.group_id === g.id && ok(i)); return its.length ? <optgroup key={g.id} label={g.name}>{its.map((i: any) => <option key={i.id} value={i.id}>{itemIcon(i, find('groups', i.group_id))} {i.name}</option>)}</optgroup> : null; })}
    </select>
  );
}
/** @param blank Placeholder for empty value; pass `false` to omit the empty option. Filters may use "All". */
export function RefSelect({ res, v, set, blank = 'Choose…', filter, ...rest }: { res: string; v: any; set: (v: number | null) => void; blank?: string | false; filter?: (x: any) => boolean; [k: string]: any }) {
  const { b } = useApp();
  const rows = (b[res] || []).filter((x: any) => x.id === Number(v) || (!x.archived && !x.closed && (!filter || filter(x))));
  return (
    <select value={v ?? ''} onChange={(e) => set(e.target.value ? Number(e.target.value) : null)} {...rest}>
      {blank !== false && <option value="">{blank}</option>}
      {rows.map((x: any) => <option key={x.id} value={x.id}>{x.name}{x.currency && x.currency !== 'INR' ? ` (${x.currency})` : ''}</option>)}
    </select>
  );
}
export const AcctSelect = (p: { v: any; set: (v: number | null) => void; blank?: string; [k: string]: any }) => <RefSelect res="accounts" blank="Choose account…" filter={(a) => a.type !== 'loan'} {...p} />;

// ---- generic resource form ----
export function FieldIn({ f, v, set, all, res }: { f: Field; v: any; set: (v: any) => void; all: any; res: string }) {
  const { b } = useApp();
  const { find, kindOf } = useLookup();
  const recurringSip = res === 'recurring' && all.kind === 'sip';
  if (f.type === 'bool') return <Chk v={v} set={set}>{f.label}</Chk>;
  let el: React.ReactNode;
  let req = !!f.req || !!f.reqWhen?.(all);
  if (f.name === 'holding_id' && recurringSip) req = true;
  switch (f.type) {
    case 'textarea': el = <textarea value={v ?? ''} onChange={(e) => set(e.target.value)} />; break;
    case 'money': el = <MoneyIn v={v} set={set} required={req} />; break;
    case 'number': case 'int': el = <NumIn v={v} set={set} required={req} min={f.min} max={f.max} step={f.type === 'int' ? 1 : 'any'} />; break;
    case 'date': el = <input type="date" value={v ?? ''} required={req} onChange={(e) => set(e.target.value || null)} />; break;
    case 'select': {
      const sv = res === 'holdings' && f.name === 'asset_class' && isHoldingMf(v) ? 'mf' : (v ?? '');
      el = <select value={sv} onChange={(e) => set(e.target.value)}>{f.options!.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
      break;
    }
    case 'currency': el = res === 'fx_rates' ? <input value={v ?? ''} maxLength={3} required placeholder="USD" onChange={(e) => set(e.target.value.toUpperCase())} />
      : <select value={v ?? 'INR'} onChange={(e) => set(e.target.value)}>{['INR', ...b.fx_rates.map((r: any) => r.code)].map((c) => <option key={c}>{c}</option>)}</select>; break;
    case 'ref': {
      const blank: string | false = f.name === 'holding_id' && recurringSip ? 'Choose holding…' : req ? 'Choose…' : false;
      const itemBlank = typeof blank === 'string' ? blank : 'Choose item…';
      const itemKind = f.refFilter || (res === 'recurring' ? (all.kind === 'income' ? 'income' : all.kind === 'saving' || all.kind === 'sip' ? 'save' : all.kind === 'expense' ? 'spend' : 'out') : res === 'budgets' ? 'out' : res === 'items' ? 'any' : 'spend');
      if (f.ref === 'items') el = <ItemSelect v={v} set={set} blank={req ? itemBlank : false} required={req} kind={itemKind} />;
      else {
        const filter = f.refFilter ? (x: any) => x.type === f.refFilter : f.ref === 'accounts' ? (x: any) => x.type !== 'loan' : f.ref === 'categories' && (res === 'recurring' || res === 'budgets') ? (x: any) => x.kind !== 'income' : undefined;
        el = <RefSelect res={f.ref!} v={v} set={set} blank={blank} required={req} filter={filter} />;
      }
      break;
    }
    default: el = f.name === 'icon' ? <EmojiPick v={v} set={set} /> : <input value={v ?? ''} required={req} onChange={(e) => set(e.target.value)} />;
  }
  if (f.name === 'holding_id' && f.ref === 'holdings' && !b.holdings?.length) {
    return <F l={f.label} help={f.help} full><p className="small muted" style={{ margin: 0 }}>Add a holding under <Link to="/wealth">Wealth</Link> first, then pick it here.</p></F>;
  }
  return <F l={f.label} help={f.help} full={f.type === 'textarea' || f.name === 'icon'}>{el}</F>;
}

export function ResForm({ res, row, init, title, extra, hide = [], only, after, save, before }: { before?: (v: any, set: (k: string, x: any) => void, helpers?: { releaseItemAuto: () => void }) => React.ReactNode; res: string; row?: any; init?: any; title?: string; extra?: (v: any, set: (k: string, x: any) => void) => React.ReactNode; hide?: string[]; only?: string[]; after?: React.ReactNode; save?: (v: any) => Promise<any> }) {
  const R0 = RESOURCES[res];
  const { modal, refresh, toast, b } = useApp();
  const itemManual = useRef(false);
  const releaseItemAuto = useCallback(() => { itemManual.current = false; }, []);
  const [v, setV] = useState<any>(() => {
    const o: any = {};
    for (const f of R0.fields) o[f.name] = row ? row[f.name] : f.def ?? null;
    return { ...o, ...init };
  });
  useEffect(() => {
    if (res !== 'holdings' || !row?.item_id) return;
    const sug = suggestHoldingItem(row, b.items || []);
    if (sug && row.item_id !== sug) itemManual.current = true;
  }, [res, row, b.items]);
  useEffect(() => {
    if (res !== 'holdings' || itemManual.current) return;
    const sug = suggestHoldingItem(v, b.items || []);
    if (sug != null && sug !== v.item_id) setV((p: any) => ({ ...p, item_id: sug }));
  }, [res, v.asset_class, v.name, v.symbol, b.items]);
  const set = (k: string, x: any) => {
    if (res === 'holdings') {
      if (k === 'item_id') itemManual.current = true;
      if (k === 'asset_class') itemManual.current = false;
    }
    setV((p: any) => {
      const n = { ...p, [k]: x };
      if (res === 'recurring' && k === 'kind') {
        if (x === 'expense') { n.goal_id = null; n.holding_id = null; n.to_account_id = null; }
        else if (x === 'saving') { n.category_id = null; n.holding_id = null; n.loan_id = null; }
        else if (x === 'sip') { n.category_id = null; n.to_account_id = null; n.loan_id = null; }
        else if (x === 'income') { n.category_id = null; n.goal_id = null; n.holding_id = null; n.to_account_id = null; n.loan_id = null; }
        else if (x === 'transfer') { n.item_id = null; n.category_id = null; n.goal_id = null; n.holding_id = null; n.loan_id = null; }
        else if (x === 'emi') { n.item_id = null; n.category_id = null; n.goal_id = null; n.holding_id = null; n.to_account_id = null; }
      }
      return n;
    });
  };
  const fields = R0.fields.filter((f) => !f.hidden && !hide.includes(f.name) && (!only || only.includes(f.name)) && (!f.when || f.when(v)) && !(!row && (f.name === 'archived' || f.name === 'closed')));
  const submit = async () => {
    const body: any = { ...v };
    for (const f of R0.fields) if (f.hidden) delete body[f.name];
    if (save) return save(body);
    return row ? api(`r/${res}/${row.id}`, 'PUT', body) : api(`r/${res}`, 'POST', body);
  };
  const del = async () => {
    if (!confirm(`Delete this ${R0.label.toLowerCase()}?`)) return;
    try { await api(`r/${res}/${row.id}`, 'DELETE'); modal(null); toast('Deleted'); refresh(); } catch (e: any) { toast(e.message, { err: true }); }
  };
  return (
    <FormModal title={title || `${row ? 'Edit' : 'Add'} ${R0.label.toLowerCase()}`} onSubmit={submit} extra={row && <button type="button" className="btn danger" onClick={del}>Delete</button>}>
      {before?.(v, set, res === 'holdings' ? { releaseItemAuto } : undefined)}
      {fields.filter((f) => f.type !== 'bool' && f.type !== 'textarea').map((f) => <FieldIn key={f.name} f={f} res={res} v={v[f.name]} set={(x) => set(f.name, x)} all={v} />)}
      {extra?.(v, set)}
      {fields.filter((f) => f.type === 'bool' || f.type === 'textarea').map((f) => <FieldIn key={f.name} f={f} res={res} v={v[f.name]} set={(x) => set(f.name, x)} all={v} />)}
      {row && R0.attach && <div className="full"><Attachments owner={res} id={row.id} /></div>}
      {after && <div className="full">{after}</div>}
    </FormModal>
  );
}
export function useEdit() {
  const { modal } = useApp();
  return (res: string, row?: any, o: Partial<React.ComponentProps<typeof ResForm>> = {}) => modal(<ResForm res={res} row={row} {...o} />);
}

export async function upload(owner: string, id: number, file: File) {
  const r = await fetch(`/api/files/${owner}/${id}?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'x-ledger': '1' }, body: file });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Upload failed');
  return d;
}
export function Attachments({ owner, id }: { owner: string; id: number }) {
  const q = useData<any[]>(`files/${owner}/${id}`);
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try { for (const f of Array.from(files)) await upload(owner, id, f); } catch (e: any) { toast(e.message, { err: true }); }
    setBusy(false); q.reload();
  };
  return (
    <div className="f"><span>Attachments</span>
      <div className="att">
        {q.data?.map((a) => (
          <div className="a" key={a.id}>
            <a href={`/api/file/${a.id}`} target="_blank" rel="noreferrer" className="row nw">{a.mime.startsWith('image/') && a.mime !== 'image/heic' ? <img src={`/api/file/${a.id}`} alt="" /> : '📄'}<span className="ell" style={{ maxWidth: 180 }}>{a.filename}</span></a>
            <button type="button" className="btn ghost sm" aria-label="Remove file" onClick={async () => { if (confirm('Remove this file?')) { await api(`file/${a.id}`, 'DELETE'); q.reload(); } }}>✕</button>
          </div>
        ))}
        <label className="btn sm">{busy ? 'Uploading…' : '+ Add image or PDF'}<input type="file" hidden multiple accept="image/*,application/pdf" data-testid="attach" onChange={(e) => { add(e.target.files); }} /></label>
      </div>
    </div>
  );
}

// ---- charts ----
export const COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'];
type Series = { name: string; color?: string; values: number[] };
const Legend = ({ s }: { s: Series[] }) => (s.length > 1 ? <div className="legend">{s.map((x, i) => <span key={x.name}><i style={{ background: x.color || COLORS[i % 8] }} />{x.name}</span>)}</div> : null);

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null); const [w, setW] = useState(600);
  useEffect(() => { if (!ref.current) return; const o = new ResizeObserver(([e]) => setW(Math.max(200, e.contentRect.width))); o.observe(ref.current); return () => o.disconnect(); }, []);
  return [ref, w];
}
function useChartHeight(fallback = 220) {
  const read = () => {
    if (typeof window === 'undefined') return fallback;
    const v = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--chart-h'), 10);
    return Number.isFinite(v) && v > 80 ? v : fallback;
  };
  const [h, setH] = useState(read);
  useEffect(() => {
    const sync = () => setH(read());
    sync();
    const o = new ResizeObserver(sync);
    o.observe(document.documentElement);
    return () => o.disconnect();
  }, [fallback]);
  return h;
}
function scale(vals: number[], zero = true) {
  let lo = Math.min(...vals, zero ? 0 : Infinity), hi = Math.max(...vals, zero ? 0 : -Infinity);
  if (hi === lo) hi = lo + 100;
  const step0 = (hi - lo) / 4, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => x >= step0)!;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const ticks: number[] = []; for (let t = lo; t <= hi + step / 2; t += step) ticks.push(t);
  return { lo, hi, ticks };
}
const axis = (v: number) => { const a = Math.abs(v / 100), s = v < 0 ? '-' : ''; return a >= 1e7 ? `${s}${+(a / 1e7).toFixed(1)}Cr` : a >= 1e5 ? `${s}${+(a / 1e5).toFixed(1)}L` : a >= 1000 ? `${s}${+(a / 1000).toFixed(1)}k` : `${s}${Math.round(a)}`; };

export function Bars({ labels, series, stacked, h: hIn }: { labels: string[]; series: Series[]; stacked?: boolean; h?: number }) {
  const [ref, w] = useWidth(); const f = useFmt(); const { hidden } = useApp();
  const chartH = useChartHeight();
  const h = hIn ?? chartH;
  const vals = stacked ? labels.map((_, i) => series.reduce((s, x) => s + Math.max(0, x.values[i] || 0), 0)) : series.flatMap((s) => s.values);
  const { lo, hi, ticks } = scale(vals.length ? vals : [0]);
  const L = 44, B = 22, W = w - L - 4, H = h - B - 8;
  const y = (v: number) => 8 + H - ((v - lo) / (hi - lo)) * H;
  const gw = W / Math.max(1, labels.length), bw = Math.min(46, (gw * 0.72) / (stacked ? 1 : series.length));
  const every = Math.ceil(labels.length / Math.max(1, Math.floor(W / 44)));
  return (
    <div ref={ref}>
      <svg width={w} height={h} role="img">
        {ticks.map((t) => <g key={t}><line x1={L} x2={w} y1={y(t)} y2={y(t)} stroke="var(--line)" />{!hidden && <text x={L - 6} y={y(t) + 4} textAnchor="end">{axis(t)}</text>}</g>)}
        {labels.map((l, i) => {
          let acc = 0; const x0 = L + i * gw + (gw - bw * (stacked ? 1 : series.length)) / 2;
          return <g key={i}>{series.map((s, j) => {
            const v = s.values[i] || 0; const a = stacked ? acc : 0, b2 = stacked ? (acc += Math.max(0, v)) : v;
            return <rect key={j} x={x0 + (stacked ? 0 : j * bw)} width={Math.max(1, bw - 1)} y={y(Math.max(a, b2))} height={Math.max(0, Math.abs(y(a) - y(b2)))} fill={s.color || COLORS[j % 8]} rx={stacked ? 0 : 2}><title>{`${l} · ${s.name}: ${f(v)}`}</title></rect>;
          })}{i % every === 0 && <text x={L + i * gw + gw / 2} y={h - 6} textAnchor="middle">{l}</text>}</g>;
        })}
      </svg>
      <Legend s={series} />
    </div>
  );
}
/** Stacked areas (bottom series first). Values are clamped to ≥ 0 for stacking. */
export function StackedArea({ labels, series, h: hIn }: { labels: string[]; series: Series[]; h?: number }) {
  const [ref, w] = useWidth(); const f = useFmt(); const { hidden } = useApp();
  const chartH = useChartHeight();
  const h = hIn ?? chartH;
  const [hover, setHover] = useState<number | null>(null);
  const n = labels.length;
  const pos = (v: number) => Math.max(0, v || 0);
  const tops = series.map((_, j) => labels.map((_, i) => series.slice(0, j + 1).reduce((s, s2) => s + pos(s2.values[i]), 0)));
  const vals = tops.length ? tops[tops.length - 1] : [];
  const { lo, hi, ticks } = scale(vals.length ? vals : [0]);
  const L = 44, B = 22, W = w - L - 12, H = h - B - 8;
  const x = (i: number) => L + (n > 1 ? (i / (n - 1)) * W : W / 2);
  const y = (v: number) => 8 + H - ((v - lo) / (hi - lo)) * H;
  const every = Math.ceil(n / Math.max(1, Math.floor(W / 70)));
  const area = (top: number[], bottom: number[]) => {
    const fwd = top.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    const back = bottom.map((v, i) => `${x(n - 1 - i)},${y(bottom[n - 1 - i])}`).join(' ');
    return `${fwd} ${back} Z`;
  };
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <svg width={w} height={h} role="img" onMouseLeave={() => setHover(null)} onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - L) / W) * Math.max(1, n - 1)))));
      }}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={w} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--muted)' : 'var(--line)'} />{!hidden && <text x={L - 6} y={y(t) + 4} textAnchor="end">{axis(t)}</text>}</g>)}
        {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={h - 6} textAnchor={i === 0 && n > 1 ? 'start' : 'middle'}>{l}</text>)}
        {series.map((s, j) => {
          const top = tops[j];
          const bottom = j ? tops[j - 1] : labels.map(() => 0);
          const col = s.color || COLORS[j % 8];
          return <path key={j} d={`M ${area(top, bottom)}`} fill={col} fillOpacity={0.55} stroke={col} strokeWidth={1.2} strokeLinejoin="round" />;
        })}
        {hover !== null && <>
          <line x1={x(hover)} x2={x(hover)} y1={8} y2={8 + H} stroke="var(--muted)" strokeDasharray="3" />
          {series.map((s, j) => <circle key={j} cx={x(hover)} cy={y(tops[j][hover])} r={3.2} fill={s.color || COLORS[j % 8]} />)}
        </>}
      </svg>
      {hover !== null && labels[hover] !== undefined && <div className="card small" style={{ position: 'absolute', top: 0, right: 0, padding: '6px 10px', pointerEvents: 'none' }}><b>{labels[hover]}</b>{series.map((s) => <div key={s.name}>{s.name}: {f(s.values[hover])}</div>)}</div>}
      <Legend s={series} />
    </div>
  );
}

export function Lines({ labels, series, h: hIn, zero = true }: { labels: string[]; series: Series[]; h?: number; zero?: boolean }) {
  const [ref, w] = useWidth(); const f = useFmt(); const { hidden } = useApp();
  const chartH = useChartHeight();
  const h = hIn ?? chartH;
  const [hover, setHover] = useState<number | null>(null);
  const { lo, hi, ticks } = scale(series.flatMap((s) => s.values), zero);
  const L = 44, B = 22, W = w - L - 12, H = h - B - 8;
  const x = (i: number) => L + (labels.length > 1 ? (i / (labels.length - 1)) * W : W / 2);
  const y = (v: number) => 8 + H - ((v - lo) / (hi - lo)) * H;
  const every = Math.ceil(labels.length / Math.max(1, Math.floor(W / 70)));
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <svg width={w} height={h} role="img" onMouseLeave={() => setHover(null)} onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(labels.length - 1, Math.round(((e.clientX - r.left - L) / W) * (labels.length - 1))))); }}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={w} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--muted)' : 'var(--line)'} />{!hidden && <text x={L - 6} y={y(t) + 4} textAnchor="end">{axis(t)}</text>}</g>)}
        {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={h - 6} textAnchor={i === 0 && labels.length > 1 ? 'start' : 'middle'}>{l}</text>)}
        {series.map((s, j) => <g key={j}><polyline fill="none" stroke={s.color || COLORS[j]} strokeWidth={2.2} strokeLinejoin="round" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
          {(labels.length <= 14 || hover !== null) && s.values.map((v, i) => (labels.length <= 14 || i === hover) && <circle key={i} cx={x(i)} cy={y(v)} r={3.2} fill={s.color || COLORS[j]} />)}</g>)}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={8} y2={8 + H} stroke="var(--muted)" strokeDasharray="3" />}
      </svg>
      {hover !== null && labels[hover] !== undefined && <div className="card small" style={{ position: 'absolute', top: 0, right: 0, padding: '6px 10px', pointerEvents: 'none' }}><b>{labels[hover]}</b>{series.map((s) => <div key={s.name}>{s.name}: {f(s.values[hover])}</div>)}</div>}
      <Legend s={series} />
    </div>
  );
}
export function Donut({ data, label }: { data: { k: string; v: number }[]; label?: string }) {
  const d = data.filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  const shown = d.length > 8 ? [...d.slice(0, 7), { k: 'Everything else', v: d.slice(7).reduce((s, x) => s + x.v, 0) }] : d;
  const tot = shown.reduce((s, x) => s + x.v, 0);
  if (!tot) return <Empty>Nothing to show yet</Empty>;
  let off = 0; const C = 2 * Math.PI * 60;
  return (
    <div className="row" style={{ gap: 20 }}>
      <div style={{ position: 'relative', width: 160, height: 160, flex: 'none', margin: '0 auto' }}>
        <svg width={160} height={160} style={{ transform: 'rotate(-90deg)' }}>{shown.map((x, i) => { const len = (x.v / tot) * C; const el = <circle key={x.k} cx={80} cy={80} r={60} fill="none" stroke={COLORS[i]} strokeWidth={22} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} />; off += len; return el; })}</svg>
        <div className="center" style={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center' }}><div className="small muted">{label || 'Total'}</div><b><M v={tot} compact /></b></div>
      </div>
      <div className="grow" style={{ minWidth: 180 }}>{shown.map((x, i) => <div key={x.k} className="kv"><span style={{ color: 'var(--text)' }}><i className="dot" style={{ background: COLORS[i] }} />{x.k}</span><span><M v={x.v} whole /> <span className="muted small">{Math.round((x.v / tot) * 100)}%</span></span></div>)}</div>
    </div>
  );
}
export function HBars({ data, onClick }: { data: { k: string; v: number; id?: any }[]; onClick?: (d: any) => void }) {
  const max = Math.max(1, ...data.map((d) => d.v));
  if (!data.length) return <Empty>Nothing to show yet</Empty>;
  return <div>{data.map((d, i) => <div className="hbar" key={i} onClick={() => onClick?.(d)} style={onClick ? { cursor: 'pointer' } : undefined}><span className="ell" title={d.k}>{d.k}</span><Bar v={(d.v / max) * 100} /><M v={d.v} whole /></div>)}</div>;
}
export function groupSum(rows: any[], key: (r: any) => string, val: (r: any) => number = (r) => r.v) {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) || 0) + val(r));
  return [...m].map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v);
}
