'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { AcctSelect, api, Attachments, Chk, EmojiPick, F, fd, ItemSelect, itemIcon, M, Modal, MoneyIn, NumIn, Pill, RefSelect, Seg, upload, useApp, useLookup } from './core';
import { fmtMoney, sum } from '../shared/util';

const KIND_LABEL: Record<string, string> = { expense: 'Expense', income: 'Income', transfer: 'Transfer', refund: 'Refund', emi: 'EMI', person: 'Person', allocate: 'Goal saving', release: 'Goal release', sell: 'Sale' };

export function txnTitle(t: any) {
  if (t.kind === 'transfer') return `${t.account} → ${t.to_account}`;
  const names = [...new Set(t.splits.map((s: any) => s.item || s.label).filter(Boolean))];
  if (t.kind === 'emi') return `EMI · ${t.payee || t.to_account}`;
  return t.payee || names.join(', ') || KIND_LABEL[t.kind];
}
export function TxnAmount({ t }: { t: any }) {
  const inflow = ['income', 'refund', 'sell'].includes(t.kind) || (t.kind === 'person' && t.input?.direction === 'in');
  const save = t.splits.length && t.splits.every((s: any) => s.bucket === 'save');
  const neutral = t.splits.every((s: any) => s.bucket === 'neutral');
  const tone = t.kind === 'income' || t.kind === 'refund' ? 'good' : save ? 'save' : neutral ? 'muted' : '';
  return <b><M v={t.amount} cur={t.currency} sign={inflow && !neutral} tone={tone} /></b>;
}
export function TxnRow({ t, sel, onSel, showDate }: { t: any; sel?: boolean; onSel?: () => void; showDate?: boolean }) {
  const { openTxn } = useApp();
  const s0 = t.splits[0] || {};
  const icon = s0.icon || ({ transfer: '⇄', person: '👤', emi: '🏦', sell: '📈', allocate: '🎯', release: '🎯' } as any)[t.kind] || '•';
  const items = [...new Set(t.splits.map((s: any) => s.item).filter(Boolean))].join(', ');
  const cats = [...new Set(t.splits.map((s: any) => s.category).filter(Boolean))].join(', ');
  const mine = sum<any>(t.splits, (s) => s.counted);
  const sub = [showDate && fd(t.date, false), t.payee && t.kind !== 'emi' && items, cats, t.kind !== 'transfer' && (t.account || (t.payer && `Paid by ${t.payer}`)), t.note].filter(Boolean).join(' · ');
  return (
    <div className="li click" onClick={() => openTxn({ edit: t })} data-testid="txn">
      {onSel && <input type="checkbox" aria-label="Select" checked={!!sel} onClick={(e) => e.stopPropagation()} onChange={onSel} />}
      <div className="ico">{icon}</div>
      <div className="grow">
        <div className="row nw"><span className="ell b">{txnTitle(t)}</span>
          {t.kind !== 'expense' && t.kind !== 'income' && <Pill>{KIND_LABEL[t.kind]}</Pill>}
          {t.splits.length > 1 && t.kind !== 'emi' && <Pill>{t.splits.length} parts</Pill>}
          {s0.goal && t.kind === 'expense' && <Pill t="acc">{s0.goal}</Pill>}
          {t.source && <span title="Posted automatically" className="muted small">↻</span>}
          {t.attachments > 0 && <span className="small">📎</span>}
        </div>
        <div className="small muted ell">{sub}</div>
      </div>
      <div className="right"><TxnAmount t={t} />{t.kind === 'expense' && t.dues.length > 0 && !t.payer && <div className="small muted">yours <M v={mine} /></div>}</div>
    </div>
  );
}

function ItemPicker({ v, set, kind, onPicked }: { v: any; set: (id: number | null) => void; kind: 'out' | 'income'; onPicked?: (id: number) => void }) {
  const { b, find, kindOf } = useLookup();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const list = useMemo(() => {
    const rank = (i: any) => { const r = b.recent.indexOf(i.id); return (i.favorite ? 0 : 100) + (r < 0 ? 50 : r); };
    return b.items.filter((i: any) => !i.archived && (kind === 'income') === (kindOf(i) === 'income')).sort((x: any, y: any) => rank(x) - rank(y) || x.name.localeCompare(y.name));
  }, [b, kind]);
  const ql = q.trim().toLowerCase();
  let shown = ql ? list.filter((i: any) => i.name.toLowerCase().includes(ql) || find('groups', i.group_id)?.name.toLowerCase().includes(ql)) : list;
  const cur = find('items', v);
  if (cur && !ql && !shown.slice(0, 12).includes(cur)) shown = [cur, ...shown.filter((i: any) => i.id !== cur.id)];
  const pick = (id: number) => { set(id); setQ(''); onPicked?.(id); };
  const toggle = (id: number) => { if (id === v) { set(null); setQ(''); } else pick(id); };
  return (
    <div className="f full"><span>Item</span>
      <input placeholder="Search items…" aria-label="Search items" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (shown[0]) toggle(shown[0].id); else if (ql) setAdding(true); } }} />
      <div className="chips picker" style={{ marginTop: 6 }}>
        {shown.map((i: any) => <button type="button" key={i.id} className={'chip' + (i.id === v ? ' on' : '')} aria-pressed={i.id === v} onClick={() => toggle(i.id)}>{i.favorite && '★ '}{itemIcon(i, find('groups', i.group_id))} {i.name}</button>)}
        {ql && !list.some((i: any) => i.name.toLowerCase() === ql) && !adding && <button type="button" className="chip" onClick={() => setAdding(true)}>+ New “{q.trim()}”</button>}
      </div>
      {adding && <NewItem name={q.trim()} kind={kind} done={(id) => { setAdding(false); if (id) pick(id); }} />}
    </div>
  );
}
function CardUnsettled({ cardId, editTxnId, selected, onChange }: { cardId: number; editTxnId?: number; selected: number[]; onChange: (ids: number[], amount: number | null) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!cardId) { setRows([]); return; }
    let alive = true;
    setLoading(true);
    const forQ = editTxnId ? `?for=${editTxnId}` : '';
    api(`cards/${cardId}/unsettled${forQ}`).then((r) => alive && setRows(r)).catch(() => alive && setRows([])).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [cardId, editTxnId]);
  const toggle = (id: number) => {
    const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    const amt = next.length ? sum(rows.filter((r) => next.includes(r.id)), (r) => r.amount) : null;
    onChange(next, amt);
  };
  return (
    <div className="full box stack" data-testid="card-unsettled">
      <div className="small muted">Tick charges this payment covers. The amount matches your selection.</div>
      {loading && <div className="small muted">Loading…</div>}
      {!loading && !rows.length && <div className="small muted">No pending charges on this card.</div>}
      {rows.map((r) => (
        <label key={r.id} className="row nw" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={selected.includes(r.id)} onChange={() => toggle(r.id)} />
          <span className="grow ell">{fd(r.date, false)} · {r.item_name || r.payee || 'Charge'}</span>
          <M v={r.amount} cur={r.currency} />
        </label>
      ))}
      {rows.length > 1 && <button type="button" className="btn sm" onClick={() => onChange(rows.map((r) => r.id), sum(rows, (r) => r.amount))}>Select all ({rows.length})</button>}
    </div>
  );
}

function NewItem({ name, kind, done }: { name: string; kind: string; done: (id?: number) => void }) {
  const { b, refresh, toast } = useApp();
  const cats = b.categories.filter((c: any) => (kind === 'income') === (c.kind === 'income'));
  const start = b.groups.find((x: any) => x.name === (kind === 'income' ? 'Earnings' : 'Other')) ?? b.groups[0];
  const [g, setG] = useState<number | null>(start?.id ?? null);
  const [c, setC] = useState<number | null>(cats[0]?.id);
  const [icon, setIcon] = useState(start?.icon || '📦');
  const group = b.groups.find((x: any) => x.id === g);
  return (
    <div className="box stack" style={{ marginTop: 6 }}>
      <div className="row">
        <RefSelect res="groups" v={g} set={(id) => { const next = b.groups.find((x: any) => x.id === id); setG(id); if (next && (!icon || icon === group?.icon)) setIcon(next.icon || icon); }} blank="Group…" aria-label="Group" />
        <RefSelect res="categories" v={c} set={setC} blank="Category…" aria-label="Default category" filter={(x) => cats.includes(x)} />
      </div>
      <EmojiPick v={icon} set={setIcon} />
      <div className="row">
        <button type="button" className="btn primary sm" onClick={async () => { try { const r = await api('r/items', 'POST', { name, icon, group_id: g, category_id: c }); await refresh(); done(r.id); } catch (e: any) { toast(e.message, { err: true }); } }}>Create</button>
        <button type="button" className="btn sm" onClick={() => done()}>Cancel</button>
      </div>
    </div>
  );
}

export function TxnForm({ init }: { init: any }) {
  const { b, modal, refresh, toast, openTxn } = useApp();
  const { find } = useLookup();
  const edit = init.edit;
  const spendable = b.accounts.filter((a: any) => !a.archived && a.type !== 'loan');
  const defAcct = spendable.find((a: any) => a.id === b.lastAccount)?.id ?? spendable[0]?.id ?? null;
  const [v, setV] = useState<any>(() => {
    if (edit) {
      const i = { ...edit.input, count_month: edit.count_month ?? edit.input?.count_month ?? null };
      if (i.splits?.length === 1) { Object.assign(i, { ...i.splits[0], amount: i.amount }); delete i.splits; }
      return i;
    }
    const { title, key, more, ...rest } = init;
    return { kind: 'expense', date: b.today, account_id: defAcct, amount: null, ...rest };
  });
  const set = (k: string, x: any) => setV((p: any) => ({ ...p, [k]: x }));
  const [more, setMore] = useState(!!(edit || init.shares || init.goal_id || init.holding_id || init.payer_id || init.more));
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [newPerson, setNewPerson] = useState('');

  const k = v.kind;
  const acct = find('accounts', v.account_id), to = find('accounts', v.to_account_id);
  const cur = v.payer_id ? 'INR' : acct?.currency || 'INR';
  const item = find('items', v.item_id);
  const cat = find('categories', v.category_id || item?.category_id);
  const multi = (v.splits?.length || 0) > 1;
  const shares: any[] = v.shares || [];
  const shared = sum(shares, (s) => s.amount || 0);
  const partsSum = sum<any>(v.splits || [], (s) => s.amount || 0);
  const loan = find('loans', v.loan_id);
  const loanOut = loan ? Math.max(0, -(find('accounts', loan.account_id)?.balance ?? 0)) : 0;
  const estInterest = loan ? Math.min(v.amount || 0, Math.round((loanOut * loan.rate) / 1200)) : 0;
  const simple = k === 'expense' || k === 'income' || k === 'refund';
  const goal = find('goals', v.goal_id);
  const held = goal?.account_id ? b.accounts.find((a: any) => a.id === goal.account_id) : null;
  const availOut = (a: any) => {
    if (!a) return null;
    if (['bank', 'cash', 'wallet'].includes(a.type)) return fmtMoney(Math.max(0, a.balance), a.currency);
    if (a.type === 'credit_card' && a.credit_limit) return fmtMoney(Math.max(0, a.credit_limit - Math.max(0, -a.balance)), a.currency);
    return null;
  };
  const allocateHelp = k === 'allocate' && held
    ? `Up to ${fmtMoney(held.free_for_goals ?? held.balance, held.currency)} unallocated in ${held.name}. Pick another from account only to move money in.`
    : (k === 'allocate' || k === 'release') && !goal?.account_id
      ? 'Optional. Money only moves if the goal is held in an account.'
      : k === 'release' && held
        ? `Up to ${fmtMoney(goal?.saved ?? 0)} earmarked; ${fmtMoney(held.balance, held.currency)} in ${held.name}.`
        : undefined;
  const outHelp = acct && availOut(acct) && ((k === 'expense' || k === 'transfer' || k === 'emi') || (k === 'person' && v.direction === 'out'))
    ? `${availOut(acct)} available in ${acct.name}.`
    : undefined;
  const goalSpendHelp = k === 'expense' && goal && cat?.kind === 'spend' ? `Up to ${fmtMoney(goal.saved ?? 0)} earmarked in ${goal.name}.` : undefined;

  useEffect(() => {
    if (!edit?.id || k !== 'transfer') return;
    api(`txns/${edit.id}`).then((t) => {
      if (t.settle_expense_ids?.length) setV((p: any) => ({ ...p, settle_expense_ids: t.settle_expense_ids }));
    }).catch(() => {});
  }, [edit?.id, k]);
  const saveGoalHelp = k === 'expense' && goal && cat?.kind === 'save' && held
    ? `Up to ${fmtMoney(held.free_for_goals ?? held.balance, held.currency)} can be earmarked in ${held.name}.`
    : undefined;
  const accountHelp = allocateHelp || outHelp || goalSpendHelp || saveGoalHelp;

  const setPart = (i: number, patch: any) => set('splits', v.splits.map((s: any, j: number) => (j === i ? { ...s, ...patch } : s)));
  const setShare = (i: number, patch: any) => set('shares', shares.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const splitEvenly = (list = shares) => { const each = Math.floor((v.amount || 0) / (list.length + 1)); set('shares', list.map((s) => ({ ...s, amount: each }))); };
  const addPerson = async () => {
    try { const p = await api('r/people', 'POST', { name: newPerson }); await refresh(); setNewPerson(''); if (k === 'person') set('person_id', p.id); else if (shares.some((s) => !s.person_id)) setShare(shares.findIndex((s) => !s.person_id), { person_id: p.id }); else splitEvenly([...shares, { person_id: p.id }]); } catch (e: any) { toast(e.message, { err: true }); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (!v.amount || v.amount <= 0) return setErr('Enter an amount');
    if (simple && !multi && !v.item_id && !v.refund_of) return setErr('Choose an item');
    if (k === 'expense' && cat?.kind === 'save' && b.holdings.length > 0 && !v.holding_id) return setErr('Choose which holding this buys into');
    if (multi && partsSum !== v.amount) return setErr('The parts must add up to the total');
    const body = { ...v };
    if (!multi) { delete body.splits; if (cat?.kind !== 'save') { if (k === 'expense') { delete body.holding_id; delete body.to_account_id; delete body.units; } } }
    if (body.shares) body.shares = body.shares.filter((s: any) => s.person_id && s.amount);
    setBusy(true);
    try {
      const t = await api(edit ? `txns/${edit.id}` : 'txns', edit ? 'PUT' : 'POST', body);
      for (const f of files) await upload('txns', t.id, f).catch((x) => toast(x.message, { err: true }));
      modal(null);
      if (edit) toast('Saved'); else toast('Added', { action: ['Undo', async () => { await api(`txns/${t.id}`, 'DELETE'); refresh(); }] });
      refresh();
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  const del = async () => {
    try { await api(`txns/${edit.id}`, 'DELETE'); modal(null); refresh(); toast('Deleted', { action: ['Undo', async () => { await api('txns/restore', 'POST', { ids: [edit.id] }); refresh(); }] }); }
    catch (x: any) { setErr(x.message); }
  };
  const switchKind = (nk: string) => setV({ kind: nk, date: v.date, amount: v.amount, account_id: v.account_id || defAcct, note: v.note, payee: v.payee, ...(nk === 'person' ? { direction: 'out', due_kind: 'loan' } : {}) });
  const tabs: [string, string][] = [['expense', 'Expense'], ['income', 'Income'], ['transfer', 'Transfer'], ['refund', 'Refund'], ['person', 'Lend / borrow'], ['emi', 'EMI']];
  const catOpts = b.categories.filter((c: any) => c.kind !== 'income');
  const title = init.title || (edit ? `Edit ${KIND_LABEL[k].toLowerCase()}` : ['allocate', 'release', 'sell'].includes(k) ? KIND_LABEL[k] : k === 'refund' && v.refund_of ? 'Record refund' : 'Add transaction');

  return (
    <Modal title={title} onClose={() => modal(null)} foot={false}>
      <form onSubmit={submit}>
        {!edit && !init.title && !v.refund_of && tabs.some(([x]) => x === k) && <div style={{ marginBottom: 12 }}><Seg opts={tabs} value={k} onChange={switchKind} /></div>}
        <div className="form">
          <div className="full" style={{ position: 'relative' }}><span className="muted b" style={{ position: 'absolute', left: 14, top: 17, fontSize: 18 }}>{cur === 'INR' ? '₹' : cur}</span><MoneyIn className="amount-in" aria-label="Amount" placeholder="0" autoFocus={!edit && !init.amount} v={v.amount} set={(x) => setV((p: any) => ({ ...p, amount: x, ...(p.shares?.length === 1 && p.shares[0].kind === 'reimbursement' && (!p.shares[0].amount || p.shares[0].amount === p.amount) ? { shares: [{ ...p.shares[0], amount: x }] } : {}) }))} /></div>

          {simple && !multi && <ItemPicker v={v.item_id} kind={k === 'income' ? 'income' : 'out'} set={(id) => setV((p: any) => ({ ...p, item_id: id, category_id: null }))} />}
          {simple && !multi && k !== 'income' && item?.name === 'EMI' && <div className="full small muted">To split interest and principal, add the loan under Credit & loans and use the EMI tab. This item records the whole payment as spending.</div>}
          {simple && !multi && k !== 'income' && item && (
            <div className="f full"><span>Category{v.category_id && v.category_id !== item.category_id ? ' (changed for this entry)' : ''}</span>
              <div className="chips">{catOpts.map((c: any) => <button type="button" key={c.id} className={'chip' + (c.id === cat?.id ? ' on' : '')} onClick={() => set('category_id', c.id === item.category_id ? null : c.id)}>{c.name}</button>)}</div>
            </div>
          )}
          {multi && (
            <div className="full box stack">
              {v.splits.map((s: any, i: number) => {
                const it = find('items', s.item_id);
                return (
                  <div key={i} className="row nw">
                    <ItemSelect aria-label="Part item" v={s.item_id} kind={k === 'income' ? 'income' : 'out'} set={(x) => setPart(i, { item_id: x, category_id: null })} required />
                    {k !== 'income' && <select aria-label="Part category" value={s.category_id || it?.category_id || ''} onChange={(e) => setPart(i, { category_id: Number(e.target.value) })}><option value="" disabled>Category</option>{catOpts.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
                    <MoneyIn aria-label="Part amount" style={{ width: 110 }} v={s.amount} set={(x) => setPart(i, { amount: x })} />
                    <button type="button" className="btn ghost sm" aria-label="Remove part" onClick={() => { const n = v.splits.filter((_: any, j: number) => j !== i); if (n.length === 1) setV({ ...v, ...n[0], amount: v.amount, splits: undefined }); else set('splits', n); }}>✕</button>
                  </div>
                );
              })}
              <div className="row between">
                <button type="button" className="btn sm" onClick={() => set('splits', [...v.splits, { item_id: null, amount: Math.max(0, (v.amount || 0) - partsSum) || null }])}>+ Part</button>
                <span className={'small ' + (partsSum === v.amount ? 'good' : 'bad')}>{partsSum === v.amount ? 'Parts add up' : <>{partsSum < v.amount ? 'Left to assign ' : 'Over by '}<M v={Math.abs((v.amount || 0) - partsSum)} cur={cur} /></>}</span>
              </div>
            </div>
          )}

          {k === 'emi' && <>
            {!b.loans.length && <div className="full note">Add a loan under Credit & loans first. Then this tab can split the EMI into interest and principal.</div>}
            <F l="Loan"><RefSelect res="loans" v={v.loan_id} required blank="Choose loan…" set={(x) => { const l = find('loans', x); setV({ ...v, loan_id: x, amount: v.amount || l?.emi, account_id: l?.pay_from || v.account_id }); }} /></F>
            <F l="Interest portion" help={loan && (v.interest == null ? <>Estimated <M v={estInterest} /></> : <>Principal <M v={Math.max(0, (v.amount || 0) - v.interest)} /></>)}><MoneyIn v={v.interest} placeholder="Automatic" set={(x) => set('interest', x)} /></F>
          </>}
          {k === 'person' && <>
            <F l="Person"><RefSelect res="people" v={v.person_id} required blank="Choose person…" set={(x) => set('person_id', x)} /></F>
            <F l="Direction"><select value={v.direction} onChange={(e) => set('direction', e.target.value)}><option value="out">I paid them</option><option value="in">They paid me</option></select></F>
            <F l="For"><select value={v.due_kind || 'loan'} onChange={(e) => set('due_kind', e.target.value)}><option value="loan">Loan / borrowing</option><option value="shared">Shared expenses</option><option value="reimbursement">Reimbursement</option></select></F>
            <F l="Expected back by"><input type="date" value={v.due_date || ''} onChange={(e) => set('due_date', e.target.value || null)} /></F>
            {!v.person_id && <div className="full row nw"><input className="grow" placeholder="Or add a new person" value={newPerson} onChange={(e) => setNewPerson(e.target.value)} /><button type="button" className="btn" disabled={!newPerson.trim()} onClick={addPerson}>Add</button></div>}
          </>}
          {(k === 'allocate' || k === 'release') && <F l="Goal" full><RefSelect res="goals" v={v.goal_id} required blank="Choose goal…" set={(x) => set('goal_id', x)} /></F>}
          {k === 'sell' && <>
            <F l="Holding"><RefSelect res="holdings" v={v.holding_id} required blank="Choose…" set={(x) => set('holding_id', x)} /></F>
            <F l="Units sold"><NumIn v={v.units} required set={(x) => set('units', x)} /></F>
          </>}

          {!v.payer_id && <F l={k === 'transfer' || k === 'allocate' ? 'From account' : ['income', 'refund', 'sell', 'release'].includes(k) || v.direction === 'in' ? 'Into account' : 'Account'} help={accountHelp}>
            <AcctSelect v={v.account_id} required={k !== 'allocate' && k !== 'release'} blank={k === 'allocate' || k === 'release' ? "Don't move money" : 'Choose account…'} set={(x) => setV({ ...v, account_id: x, rate: null })} />
          </F>}
          {k === 'transfer' && <F l="To account"><RefSelect res="accounts" v={v.to_account_id} required blank="Choose account…" set={(x) => setV((p: any) => ({ ...p, to_account_id: x, settle_expense_ids: [] }))} filter={(a) => a.id !== v.account_id && a.type !== 'loan'} /></F>}
          {k === 'transfer' && to?.type === 'credit_card' && (
            <CardUnsettled cardId={to.id} editTxnId={edit?.id} selected={v.settle_expense_ids || []} onChange={(settle_expense_ids, amount) => setV((p: any) => ({ ...p, settle_expense_ids, ...(amount != null ? { amount } : {}) }))} />
          )}
          <F l="Date"><input type="date" required value={v.date} onChange={(e) => set('date', e.target.value)} /></F>
          {k === 'income' && <F l="Count toward month" help="Optional YYYY-MM when pay date and planning month differ (bonus, freelance). Blank uses the date and your planning month setting.">
            <input type="month" value={v.count_month || ''} onChange={(e) => set('count_month', e.target.value || null)} />
          </F>}
          {k === 'transfer' && to && acct && to.currency !== acct.currency && <F l={`Received in ${to.currency}`} help="Blank uses the current rate"><MoneyIn v={v.to_amount} set={(x) => set('to_amount', x)} /></F>}
          {cur !== 'INR' && <F l={`₹ per ${cur}`} help="Blank uses the current rate"><NumIn v={v.rate} placeholder={String(b.fx_rates.find((r: any) => r.code === cur)?.rate ?? '')} set={(x) => set('rate', x)} /></F>}

          {k === 'allocate' && <>
            <Chk v={v.count_saving !== false} set={(x) => set('count_saving', x)}>Include in this month&apos;s savings</Chk>
            <div className="full small muted" style={{ marginTop: -6 }}>Uncheck if this money was already in the same bank account.</div>
          </>}
          {k === 'transfer' && <div className="full small muted">Transfers, such as card bill payments and cash withdrawals, aren't counted as spending.</div>}

          {k === 'expense' && !multi && cat?.kind === 'save' && <>
            <F l="Towards goal" help="Optional"><RefSelect res="goals" v={v.goal_id} blank="Not linked to a goal" set={(x) => set('goal_id', x)} /></F>
            {b.holdings.length > 0 ? <>
              <F l="Buy into holding"><RefSelect res="holdings" v={v.holding_id} required blank="Choose holding…" set={(x) => set('holding_id', x)} /></F>
              <F l="Units" help="Blank estimates from the latest price"><NumIn v={v.units} set={(x) => set('units', x)} /></F>
            </> : <p className="full small muted" style={{ margin: 0 }}>Add a holding under Wealth before recording a buy.</p>}
          </>}

          {simple && <F l="Payee" full={false}><input value={v.payee || ''} placeholder="Optional" onChange={(e) => set('payee', e.target.value)} /></F>}
          <F l="Note" full={!simple}><input value={v.note || ''} placeholder="Optional" onChange={(e) => set('note', e.target.value)} /></F>

          {simple && !multi && !more && <div className="full row">
            <button type="button" className="btn sm" onClick={() => set('splits', [{ item_id: v.item_id, category_id: v.category_id, amount: v.amount }, { item_id: null, amount: null }])}>Split across items</button>
            <button type="button" className="btn sm" onClick={() => setMore(true)}>{k === 'expense' ? 'Share, goals & receipts' : 'More options'}</button>
          </div>}

          {more && <>
            {simple && !multi && <div className="full"><button type="button" className="btn sm" onClick={() => set('splits', [{ item_id: v.item_id, category_id: v.category_id, goal_id: v.goal_id, amount: v.amount }, { item_id: null, amount: null }])}>Split across items</button></div>}
            {k === 'expense' && !multi && cat?.kind !== 'save' && <>
              {b.goals.length > 0 && <F l="Pay from a goal"><RefSelect res="goals" v={v.goal_id} blank="Not from a goal" set={(x) => setV({ ...v, goal_id: x, exclude_budget: null })} /></F>}
              <Chk v={v.exclude_budget ?? !!v.goal_id} set={(x) => set('exclude_budget', x)}>Leave out of this month's budget</Chk>
            </>}
            {k === 'expense' && (
              <div className="full box stack">
                <F l="Who paid?"><RefSelect res="people" v={v.payer_id} blank="I paid" set={(x) => setV({ ...v, payer_id: x, shares: [] })} /></F>
                {v.payer_id && <div className="small muted">Enter only your share. It counts as your spending and as money you owe {find('people', v.payer_id)?.name}.</div>}
                {!v.payer_id && <>
                  {shares.map((s, i) => (
                    <div key={i} className="row nw">
                      <RefSelect res="people" aria-label="Shared with" v={s.person_id} blank="Person…" set={(x) => setShare(i, { person_id: x, kind: find('people', x)?.kind === 'employer' ? 'reimbursement' : 'shared' })} />
                      <select aria-label="Share type" value={s.kind || 'shared'} onChange={(e) => setShare(i, { kind: e.target.value, ...(e.target.value === 'reimbursement' && shares.length === 1 ? { amount: v.amount } : {}) })}><option value="shared">Owes me</option><option value="reimbursement">Reimbursable</option></select>
                      <MoneyIn aria-label="Their share" style={{ width: 110 }} v={s.amount} set={(x) => setShare(i, { amount: x })} />
                      <button type="button" className="btn ghost sm" aria-label="Remove share" onClick={() => set('shares', shares.filter((_, j) => j !== i))}>✕</button>
                    </div>
                  ))}
                  <div className="row">
                    <button type="button" className="btn sm" onClick={() => set('shares', [...shares, { person_id: null, amount: null, kind: 'shared' }])}>+ Share with someone</button>
                    {shares.length > 0 && <button type="button" className="btn sm" onClick={() => splitEvenly()}>Split equally</button>}
                    {shares.length > 0 && <span className="small grow right">Your share: <b><M v={(v.amount || 0) - shared} cur={cur} /></b></span>}
                  </div>
                  {(shares.some((s) => !s.person_id) || !b.people.length) && <div className="row nw"><input className="grow" placeholder="New person or employer" value={newPerson} onChange={(e) => setNewPerson(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (newPerson.trim()) addPerson(); } }} /><button type="button" className="btn" disabled={!newPerson.trim()} onClick={addPerson}>Add</button></div>}
                </>}
              </div>
            )}
          </>}
          {(more || !simple) && <div className="full">{edit ? <Attachments owner="txns" id={edit.id} /> : (
            <div className="f"><span>Receipts</span><div className="row"><label className="btn sm">+ Add image or PDF<input type="file" hidden multiple accept="image/*,application/pdf" onChange={(e) => setFiles([...files, ...Array.from(e.target.files || [])])} /></label>{files.map((f, i) => <Pill key={i}>{f.name}</Pill>)}</div></div>
          )}</div>}
        </div>
        {err && <div className="err" role="alert" style={{ marginTop: 12 }}>{err}</div>}
        <div className="mf">
          {edit && <button type="button" className="btn danger" onClick={del}>Delete</button>}
          {edit?.kind === 'expense' && <button type="button" className="btn" onClick={() => openTxn({ kind: 'refund', refund_of: edit.id, account_id: edit.account_id || defAcct, payee: edit.payee, amount: edit.amount, key: 'r' + edit.id, ...(edit.splits.length === 1 ? { item_id: edit.splits[0].item_id, category_id: edit.splits[0].category_id, goal_id: edit.splits[0].goal_id, exclude_budget: edit.splits[0].exclude_budget } : { splits: edit.splits.map((s: any) => ({ item_id: s.item_id, category_id: s.category_id, amount: s.gross, goal_id: s.goal_id, exclude_budget: s.exclude_budget })) }) })}>Refund</button>}
          {edit && simple && !v.refund_of && <button type="button" className="btn hide-m" onClick={() => openTxn({ ...edit.input, date: b.today, key: 'd' + edit.id })}>Duplicate</button>}
          <span className="grow" />
          <button type="button" className="btn danger" onClick={() => modal(null)}>Cancel</button>
          <button className="btn primary big" disabled={busy}>{busy ? 'Saving…' : edit ? 'Save' : 'Add'}</button>
        </div>
      </form>
    </Modal>
  );
}
