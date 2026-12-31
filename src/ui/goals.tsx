'use client';
import React, { useState } from 'react';
import { AcctSelect, api, Bar, Card, Chk, Empty, F, fd, fm, FormModal, Head, KV, Lines, Load, M, Modal, MoneyIn, NumIn, Pill, Stat, Tabs, useAct, useApp, useData, useEdit, useTab, useFmt } from './core';
import { addMonths, fmtMoney, monthOf, monthsToTarget, project, requiredMonthly, sum } from '../shared/util';
import { optLabel } from '../shared/resources';

const STATUS: Record<string, [string, string]> = { done: ['Reached', 'good'], ontrack: ['On track', 'good'], behind: ['Behind', 'warn'], overdue: ['Overdue', 'bad'], open: ['No deadline', ''] };
const SPLIT_HINT: Record<string, string> = {
  priority: 'Covers each goal’s planned monthly amount, then the rest by priority (1 = highest).',
  weighted: 'Splits your amount across goals—more to priority 1, less to priority 5.',
  even: 'Splits the same amount to every goal that still needs funding.',
};
const dur = (m: number | null) => (m === null ? 'Not at this pace' : m === 0 ? 'Now' : m < 12 ? `${m} mo` : `${Math.floor(m / 12)}y ${m % 12 ? (m % 12) + 'm' : ''}`);

export function Goals() {
  const [tab, setTab] = useTab('goals');
  const q = useData('goals'); const edit = useEdit(); const { modal, b } = useApp();
  const [arch, setArch] = useState(false);
  return (<>
    <Head title="Goals" sub="Savings goals, your emergency fund and sinking funds for known future costs.">
      <button className="btn" onClick={() => modal(<Allocate />)}>Allocate money</button>
      <button className="btn primary" onClick={() => edit('goals')}>Add goal</button>
    </Head>
    <Tabs tabs={[['goals', 'Goals'], ['whatif', 'What if']]} value={tab} onChange={setTab} />
    {tab === 'whatif' && <Load q={q}>{(d) => <WhatIf goals={d.rows.filter((g: any) => !g.archived)} />}</Load>}
    {tab === 'goals' && <Load q={q}>{(d) => {
      const live = d.rows.filter((g: any) => !g.archived);
      const hasEF = live.some((g: any) => g.kind === 'emergency');
      return (<>
        <div className="grid g4">
          <Stat l="Saved in goals" v={<M v={sum<any>(live, (g) => g.saved)} whole />} />
          <Stat l="Still needed" v={<M v={sum<any>(live, (g) => g.remaining)} whole />} />
          <Stat l="Planned per month" v={<M v={sum<any>(live, (g) => g.monthly || 0)} whole />} />
          <Stat l="Needed per month" v={<M v={sum<any>(live, (g) => g.need || 0)} whole />} s="To meet every target date" />
        </div>
        {!hasEF && <div className="note row between"><span>You don't have an emergency fund yet.{d.monthlyNeed > 0 && <> Six months of essentials is about <b><M v={d.monthlyNeed * 6} whole /></b>.</>}</span><button className="btn sm" onClick={() => edit('goals', undefined, { init: { name: 'Emergency fund', kind: 'emergency', priority: 1 } })}>Create one</button></div>}
        {!live.length && <Card><Empty action={<div className="row" style={{ justifyContent: 'center' }}><button className="btn primary" onClick={() => edit('goals')}>Add a goal</button><button className="btn" onClick={() => edit('goals', undefined, { init: { kind: 'sinking', target_date: addMonths(b.today, 12) } })}>Add a sinking fund</button></div>}>No goals yet.</Empty></Card>}
        <div className="grid g3">{(arch ? d.rows : live).map((g: any) => (
          <div key={g.id} className="card" style={{ cursor: 'pointer', opacity: g.archived ? 0.6 : 1 }} onClick={() => modal(<GoalDetail g={g} />)} data-testid="goal">
            <div className="row between"><h2>{g.name}</h2><Pill t={STATUS[g.status][1]}>{STATUS[g.status][0]}</Pill></div>
            <div className="small muted" style={{ marginBottom: 10 }}>{optLabel('goals', 'kind', g.kind)} · P{g.priority}{g.account ? ' · ' + g.account : ''}</div>
            <div style={{ fontSize: 20, fontWeight: 650 }}><M v={g.saved} whole /> <span className="small muted" style={{ fontWeight: 400 }}>of <M v={g.effective_target} whole /></span></div>
            <div style={{ margin: '8px 0' }}><Bar v={g.effective_target ? (g.saved / g.effective_target) * 100 : 0} tone={g.status === 'overdue' ? 'bad' : g.status === 'behind' ? 'warn' : ''} /></div>
            {g.cover !== null && <KV k="Covers">{g.cover.toFixed(1)} months</KV>}
            {g.target_date && <KV k="Target date">{fd(g.target_date)}</KV>}
            {g.status !== 'done' && g.need !== null && <KV k="Needed per month"><M v={g.need} whole /></KV>}
            {g.status !== 'done' && <KV k="Forecast">{g.eta_date ? fm(g.eta_date) : dur(g.eta)}</KV>}
          </div>))}</div>
        {d.rows.some((g: any) => g.archived) && <button className="btn ghost sm" onClick={() => setArch(!arch)}>{arch ? 'Hide' : 'Show'} archived</button>}
      </>);
    }}</Load>}
  </>);
}

function GoalDetail({ g }: { g: any }) {
  const { modal, openTxn, b } = useApp(); const edit = useEdit(); const { act } = useAct();
  const moves = useData(`goals/${g.id}/moves`);
  const acct = g.account_id ? b.accounts.find((a: any) => a.type === 'bank' && a.id !== g.account_id && !a.archived)?.id ?? null : null;
  return (
    <Modal title={g.name} onClose={() => modal(null)}>
      <div className="big-num"><M v={g.saved} /></div>
      <div className="muted small" style={{ marginBottom: 8 }}>of <M v={g.effective_target} whole />{g.auto_target ? ` (${g.cover_months} months of essential spending)` : ''}</div>
      <Bar v={g.effective_target ? (g.saved / g.effective_target) * 100 : 0} />
      <div style={{ margin: '12px 0' }}>
        <KV k="Planned monthly"><M v={g.monthly || 0} /></KV>
        <KV k="Recent pace"><M v={g.pace} whole /> / month</KV>
        {g.need !== null && <KV k={`Needed to finish by ${fd(g.target_date)}`}><M v={g.need} whole /> / month</KV>}
        <KV k="Expected completion">{g.eta === 0 ? 'Reached' : g.eta_date ? `${fm(g.eta_date)} (${dur(g.eta)})` : 'Not at this pace'}</KV>
        {g.kind === 'sinking' && <KV k="Repeats">Every {g.repeat_months} months</KV>}
        {g.notes && <p className="small" style={{ marginTop: 8 }}>{g.notes}</p>}
      </div>
      <div className="row">
        <button className="btn primary" onClick={() => openTxn({ kind: 'allocate', title: `Add to ${g.name}`, goal_id: g.id, account_id: acct, amount: g.monthly || null })}>Add money</button>
        <button className="btn" onClick={() => openTxn({ kind: 'expense', title: `Spend from ${g.name}`, goal_id: g.id, more: true, ...(g.account_id ? { account_id: g.account_id } : {}) })}>Spend</button>
        <button className="btn" onClick={() => openTxn({ kind: 'release', title: `Release from ${g.name}`, goal_id: g.id, account_id: acct })}>Release</button>
        {g.kind === 'sinking' && <button className="btn" onClick={() => act(() => api(`goals/${g.id}/roll`, 'POST', {}), 'Moved to the next cycle').then(() => modal(null))}>Next cycle</button>}
        <button className="btn" onClick={() => edit('goals', g)}>Edit</button>
      </div>
      {moves.data?.length > 0 && <><h3 style={{ marginTop: 18 }}>History</h3><div style={{ maxHeight: 220, overflowY: 'auto' }}>{moves.data.map((m: any, i: number) => <KV key={i} k={`${fd(m.date)} ${m.note ? '· ' + m.note : ''}`}><M v={m.delta} sign tone /></KV>)}</div></>}
    </Modal>
  );
}

function Allocate() {
  const [amount, setAmount] = useState<number | null>(null); const [strategy, setS] = useState('priority');
  const [rows, setRows] = useState<any[] | null>(null); const [emptyReason, setEmptyReason] = useState<string | null>(null); const [acct, setAcct] = useState<number | null>(null); const [count, setCount] = useState(true);
  const { toast, b } = useApp();
  const from = acct ? b.accounts.find((a: any) => a.id === acct) : null;
  const propose = async (s = strategy) => {
    try {
      const r = await api('goals/propose', 'POST', { amount, strategy: s, account_id: acct });
      setRows(r.allocations);
      setEmptyReason(r.empty_reason?.message ?? null);
      const got = sum<any>(r.allocations, (x) => x.amount || 0);
      if (got > 0 && (amount || 0) > got) toast('Split was reduced to fit available funds', { err: true });
    } catch (e: any) { toast(e.message, { err: true }); }
  };
  const total = sum(rows || [], (r) => r.amount || 0);
  return (
    <FormModal title="Allocate money across goals" submit="Allocate" onSubmit={() => { if (!rows?.length || total <= 0) throw new Error(emptyReason || "Can't allocate — suggest a split with amounts first"); return api('goals/allocate', 'POST', { allocations: rows, account_id: acct, count_saving: count }); }}>
      <F l="Amount to allocate"><MoneyIn v={amount} set={setAmount} autoFocus /></F>
      <F l="How to split" help={SPLIT_HINT[strategy] || SPLIT_HINT.priority}><select value={strategy} onChange={(e) => { setS(e.target.value); if (rows) propose(e.target.value); }}><option value="priority">Monthly needs, then priority</option><option value="weighted">Weighted by priority</option><option value="even">Evenly</option></select></F>
      <div className="full"><button type="button" className="btn" disabled={!amount} onClick={() => propose()}>Suggest split</button></div>
      {rows && <div className="full box">
        {!rows.length && emptyReason && <div className="note bad" style={{ marginBottom: 8 }}>{emptyReason}</div>}
        {!rows.length && !emptyReason && <span className="muted">Can't allocate to any goal.</span>}
        {rows.map((r, i) => <div key={r.goal_id} className="row nw" style={{ marginBottom: 6 }}><span className="grow">{r.name}</span><MoneyIn aria-label={r.name} style={{ width: 140 }} v={r.amount} set={(x) => setRows(rows.map((y, j) => (j === i ? { ...y, amount: x } : y)))} /></div>)}
        {rows.length > 0 && <KV k="Total allocated"><b><M v={total} /></b></KV>}
        {rows.length > 0 && (amount || 0) !== total && total > 0 && <div className="small warn"><M v={Math.abs((amount || 0) - total)} /> {total > (amount || 0) ? 'over the amount you entered' : 'left unallocated'}</div>}
      </div>}
      <F l="From account" full help={from ? `Suggest split respects up to ${fmtMoney(from.free_for_goals ?? from.balance, from.currency)} unallocated here when earmarking only, or outflow limits when moving money.` : 'Choose a source to move money, or leave blank to earmark only.'}><AcctSelect v={acct} set={(x) => { setAcct(x); setRows(null); setEmptyReason(null); }} blank="Don't move money" /></F>
      <Chk v={count} set={setCount}>Include in this month&apos;s savings</Chk>
      <div className="full small muted" style={{ marginTop: -6 }}>Uncheck if this money was already in the same bank account.</div>
    </FormModal>
  );
}

function WhatIf({ goals }: { goals: any[] }) {
  const { b } = useApp();
  const [gid, setGid] = useState<number>(goals[0]?.id || 0);
  const g = goals.find((x) => x.id === gid);
  const base = g ? { cur: g.saved, target: g.effective_target, monthly: g.rate, ret: g.expected_return || 0, months: g.months_left || 24 } : { cur: 0, target: 100000000, monthly: 1000000, ret: 10, months: 60 };
  const [o, setO] = useState<any>({});
  const v = { ...base, extra: 0, lump: 0, ...o };
  const set = (k: string) => (x: any) => setO({ ...o, [k]: x ?? 0 });
  const now = monthsToTarget(v.cur, v.target, v.monthly, v.ret);
  const alt = monthsToTarget(v.cur + v.lump, v.target, v.monthly + v.extra, v.ret);
  const horizon = Math.min(360, Math.max(12, Math.min(now ?? 120, 240), alt ?? 0, v.months));
  const step = Math.max(1, Math.ceil(horizon / 60));
  const pts: number[] = []; for (let i = 0; i <= horizon; i += step) pts.push(i);
  return (
    <div className="grid g2">
      <Card title="Scenario">
        <div className="form">
          <F l="Based on" full><select value={gid} onChange={(e) => { setGid(Number(e.target.value)); setO({}); }}>{goals.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}<option value={0}>Custom</option></select></F>
          <F l="Saved now"><MoneyIn v={v.cur} set={set('cur')} /></F><F l="Target"><MoneyIn v={v.target} set={set('target')} /></F>
          <F l="Monthly saving"><MoneyIn v={v.monthly} set={set('monthly')} /></F><F l="Return % a year"><NumIn v={v.ret} set={set('ret')} /></F>
          <F l="Extra per month (negative to cut)"><MoneyIn v={v.extra} set={set('extra')} /></F><F l="One-off top-up (negative to withdraw)"><MoneyIn v={v.lump} set={set('lump')} /></F>
          <F l="Or finish within (months)"><NumIn v={v.months} set={set('months')} /></F>
        </div>
      </Card>
      <Card title="Outcome">
        <KV k="Current plan">{now === null ? dur(null) : `${fm(addMonths(b.today, now))} (${dur(now)})`}</KV>
        <KV k="With changes"><b>{alt === null ? dur(null) : `${fm(addMonths(b.today, alt))} (${dur(alt)})`}</b></KV>
        {now !== null && alt !== null && now !== alt && <KV k="Difference"><span className={alt < now ? 'good' : 'bad'}>{dur(Math.abs(now - alt))} {alt < now ? 'sooner' : 'later'}</span></KV>}
        <KV k={`Monthly needed for ${v.months} months`}><M v={requiredMonthly(v.cur + v.lump, v.target, v.months, v.ret)} whole /></KV>
        <KV k={`Balance after ${v.months} months`}><M v={project(v.cur + v.lump, v.monthly + v.extra, v.months, v.ret)} whole /></KV>
        <div style={{ marginTop: 12 }}><Lines labels={pts.map((i) => fm(addMonths(b.today, i)))} series={[{ name: 'Current', color: 'var(--c8)', values: pts.map((i) => project(v.cur, v.monthly, i, v.ret)) }, { name: 'What if', values: pts.map((i) => project(v.cur + v.lump, v.monthly + v.extra, i, v.ret)) }, { name: 'Target', color: 'var(--c2)', values: pts.map(() => v.target) }]} /></div>
      </Card>
    </div>
  );
}
