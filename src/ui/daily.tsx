'use client';
import React, { useEffect, useState } from 'react';
import { api, Bar, Bars, Card, Chk, COLORS, Donut, Empty, F, fd, fm, FormModal, groupSum, Head, ItemSelect, KV, Lines, Link, Load, M, MoneyIn, MonthNav, pc, Pill, qs, RefSelect, rel, Seg, StackedArea, Stat, useAct, useApp, useData, useEdit, useLookup } from './core';
import { TxnRow } from './txn';
import { addDays, diffDays, monthEnd, monthOf, monthPaydayDate, monthStart, PER_YEAR, shiftMonth, sum } from '../shared/util';
import { optLabel } from '../shared/resources';

const Delta = ({ a, b, invert }: { a: number; b: number; invert?: boolean }) => {
  if (!b) return <span>No data last month</span>;
  const d = ((a - b) / b) * 100;
  return <span><span className={(d > 0) !== !!invert ? 'good' : 'bad'}>{d > 0 ? '▲' : '▼'} {Math.abs(d).toFixed(0)}%</span> vs last month</span>;
};

export function Pending({ rows }: { rows: any[] }) {
  const { act, busy } = useAct(); const { modal } = useApp();
  if (!rows.length) return null;
  return (
    <Card title={`Waiting for confirmation (${rows.length})`} style={{ marginBottom: 14, borderColor: 'var(--warn)' }}>
      <div className="list">{rows.map((o) => (
        <div className="li" key={o.id} style={{ flexWrap: 'wrap' }}>
          <div className="grow" style={{ minWidth: 150 }}><div className="b">{o.name}</div><div className="small muted">{fd(o.due_date)} · {o.account}</div>{o.error && <div className="small bad">{o.error}</div>}</div>
          <b><M v={o.amount} cur={o.currency} /></b>
          <button className="btn sm primary" disabled={busy} onClick={() => act(() => api(`occurrences/${o.id}/confirm`, 'POST', {}), 'Posted')}>Confirm</button>
          <button className="btn sm" onClick={() => modal(<ConfirmOcc o={o} />)}>Adjust</button>
          <button className="btn sm ghost" disabled={busy} onClick={() => act(() => api(`occurrences/${o.id}/skip`, 'POST', {}), 'Skipped')}>Skip</button>
        </div>))}
      </div>
    </Card>
  );
}
function ConfirmOcc({ o }: { o: any }) {
  const [amount, setA] = useState<number | null>(o.amount); const [date, setD] = useState(o.due_date);
  return <FormModal title={`Confirm ${o.name}`} submit="Post" onSubmit={() => api(`occurrences/${o.id}/confirm`, 'POST', { amount, date })}>
    <F l="Amount"><MoneyIn v={amount} set={setA} required /></F><F l="Date"><input type="date" value={date} onChange={(e) => setD(e.target.value)} /></F>
  </FormModal>;
}

export function BudgetBar({ b }: { b: any }) {
  const tone = b.kind === 'save' ? 'save' : b.used > 100 ? 'bad' : b.used >= (b.alert_pct || 90) ? 'warn' : '';
  return (
    <div style={{ padding: '7px 0' }}>
      <div className="row between small"><span className="b">{b.name}</span><span><M v={b.spent} whole /> <span className="muted">of <M v={b.limit} whole /></span></span></div>
      <div style={{ margin: '5px 0 3px' }}><Bar v={b.used} tone={tone} /></div>
      <div className={'small ' + (b.left < 0 && b.kind !== 'save' ? 'bad' : 'muted')}>{b.kind === 'save' ? (b.left > 0 ? <><M v={b.left} whole /> to go</> : 'Target reached') : b.left < 0 ? <><M v={-b.left} whole /> over</> : <><M v={b.left} whole /> left</>}</div>
    </div>
  );
}

export function Dashboard() {
  const { b, openTxn, go } = useApp();
  const [m, setM] = useState(monthOf(b.today));
  const [view, setView] = useState('category');
  const q = useData('dashboard?month=' + m);
  return (<>
    <Head title={`Hello, ${b.user.name.split(' ')[0]}`} sub={q.data?.periodSubtitle ? <>Planning month · <span className="muted">{q.data.periodSubtitle}</span></> : "Here's where your money went."}><MonthNav m={m} set={setM} /></Head>
    <Load q={q}>{(d) => {
      const t = d.totals;
      const range = { from: d.from, to: d.to };
      const out = d.breakdown.filter((r: any) => r.bucket !== 'income');
      const cats = b.categories.map((c: any) => ({ c, rows: out.filter((r: any) => r.category_id === c.id) })).filter((x: any) => x.rows.length);
      let run = 0; const n = diffDays(d.from, d.to) + 1;
      const cum = Array.from({ length: n }, (_, i) => (run += d.daily.find((x: any) => x.date === addDays(d.from, i))?.v || 0));
      return (<>
        {d.count === 0 && b.setupGuide?.done && <div className="note">Start by setting opening balances in <Link to="/accounts">Accounts</Link>, check your <Link to="/categories">categories</Link>, then <a href="#" onClick={(e) => { e.preventDefault(); openTxn(); }}>add your first expense</a>. Press <b>N</b> anywhere to add one quickly.</div>}
        <Pending rows={d.pending} />
        <div className="grid g4">
          <Stat l="Spent" v={<M v={t.spend} whole />} s={<Delta a={t.spend} b={d.prev.spend} invert />} />
          <Stat l="Set aside" v={<M v={t.save} whole tone="save" />} s={<Delta a={t.save} b={d.prev.save} />} />
          <Stat l="Income" v={<M v={t.income} whole tone="good" />} s={<Delta a={t.income} b={d.prev.income} />} />
          <Stat l="Left over" v={<M v={t.income - t.spend - t.save} whole tone />} s={t.income ? `Kept ${pc(((t.income - t.spend - t.save) / t.income) * 100)} of income after bills` : 'Income − spent (incl. card & EMI payments) − set aside'} />
        </div>
        <div className="grid g2 eq">
          <Card title="Breakdown" right={<Seg opts={[['category', 'By category'], ['group', 'By group']]} value={view} onChange={setView} />}>
            {!out.length ? <Empty action={<button className="btn primary" onClick={() => openTxn()}>Add a transaction</button>}>Nothing recorded this month.</Empty>
              : view === 'category' ? cats.map(({ c, rows }: any, i: number) => (
                <div key={c.id} style={{ marginBottom: 14 }}>
                  <div className="row between b"><Link to={'/transactions?' + qs({ ...range, category: c.id })}><i className="dot" style={{ background: COLORS[i % 8] }} />{c.name}</Link><M v={sum<any>(rows, (r) => r.v)} /></div>
                  {groupSum(rows, (r) => String(r.group_id)).map((g) => { const r0 = rows.find((r: any) => String(r.group_id) === g.k); return <KV key={g.k} k={<span style={{ paddingLeft: 15 }}>{r0.icon} {r0.grp}</span>}><M v={g.v} /></KV>; })}
                </div>))
              : <Donut label="Spent" data={groupSum(out.filter((r: any) => r.bucket === 'spend'), (r) => r.grp)} />}
          </Card>
          <Card title="Last six months">
            <StackedArea labels={d.series.map((s: any) => fm(s.month, true))} series={[
              { name: 'Income', color: 'var(--c1)', values: d.series.map((s: any) => s.income) },
              { name: 'Spent', color: 'var(--c2)', values: d.series.map((s: any) => s.spend) },
              { name: 'Set aside', color: 'var(--c3)', values: d.series.map((s: any) => s.save) },
              { name: 'Left over', color: 'var(--c4)', values: d.series.map((s: any) => s.income - s.spend - s.save) },
            ]} />
          </Card>
          <Card title="Spending through the month"><Lines labels={cum.map((_, i) => String(Number(addDays(d.from, i).slice(8))))} series={[{ name: 'Spent so far', color: 'var(--c2)', values: cum }]} h={180} /></Card>
          <Card title="Budgets" right={<Link to="/budgets">Manage</Link>}>{d.budgets.length ? d.budgets.slice(0, 5).map((x: any) => <BudgetBar key={x.id} b={x} />) : <Empty action={<Link className="btn" to="/budgets">Set a budget</Link>}>No budgets yet.</Empty>}</Card>
          <Card title="Recent" right={<Link to={'/transactions?' + qs(range)}>See all</Link>}>{d.recent.length ? <div className="list">{d.recent.map((x: any) => <TxnRow key={x.id} t={x} showDate />)}</div> : <Empty>No transactions.</Empty>}</Card>
          <div className="stack">
            <Card title="Coming up" right={<Link to="/plan">Cash flow</Link>}>{d.upcoming.length ? <div className="list">{d.upcoming.map((u: any, i: number) => <div className="li" key={i}><div className="grow"><Link to={u.link}>{u.name}</Link><div className="small muted">{rel(u.date, b.today)}</div></div><M v={u.amount} cur={u.currency} tone={u.kind === 'income' ? 'good' : ''} /></div>)}</div> : <Empty action={<Link className="btn" to="/recurring">Add recurring entries</Link>}>Nothing due in the next two weeks.</Empty>}</Card>
            {d.goals.length > 0 && <Card title="Goals" right={<Link to="/goals">All goals</Link>}>{d.goals.map((g: any) => <div key={g.id} style={{ padding: '6px 0' }}><div className="row between small"><b>{g.name}</b><span><M v={g.saved} whole /> / <M v={g.effective_target} whole /></span></div><div style={{ marginTop: 4 }}><Bar v={g.effective_target ? (g.saved / g.effective_target) * 100 : 0} /></div></div>)}</Card>}
            <Card title="Accounts" right={<Link to="/accounts">All</Link>}>{b.accounts.filter((a: any) => !a.archived).slice(0, 6).map((a: any) => <div key={a.id} className="kv" style={{ cursor: 'pointer' }} onClick={() => go('/transactions?account=' + a.id)}><span>{a.name}</span><M v={a.balance} cur={a.currency} tone={a.balance < 0 ? 'bad' : ''} /></div>)}</Card>
          </div>
        </div>
      </>);
    }}</Load>
  </>);
}

const FKEYS = ['q', 'from', 'to', 'kind', 'account', 'category', 'group', 'item', 'person', 'goal', 'min', 'max'];
export function Transactions() {
  const { query, toast, refresh, modal, b, openTxn } = useApp();
  const initF = () => Object.fromEntries(FKEYS.map((k) => [k, query.get(k) || ''])) as Record<string, string>;
  const [f, setF] = useState(initF);
  const [trash, setTrash] = useState(false);
  const [limit, setLimit] = useState(100);
  const [sel, setSel] = useState<number[]>([]);
  const [search, setSearch] = useState(f.q);
  const [showF, setShowF] = useState(FKEYS.some((k) => k !== 'q' && f[k]));
  useEffect(() => { const n = initF(); setF(n); setSearch(n.q); if (FKEYS.some((k) => n[k])) setShowF(true); }, [query]);
  useEffect(() => { const h = setTimeout(() => setF((p) => (p.q === search ? p : { ...p, q: search })), 250); return () => clearTimeout(h); }, [search]);
  const q = useData('txns?' + qs(trash ? { deleted: 1, limit } : { ...f, limit }));
  const set = (k: string, v: any) => { setF({ ...f, [k]: v ?? '' }); setSel([]); };
  const { act } = useAct();
  const del = async () => { const ids = sel; await act(() => api('txns/delete', 'POST', { ids })); setSel([]); toast(`${ids.length} deleted`, { action: ['Undo', async () => { await api('txns/restore', 'POST', { ids }); refresh(); }] }); };
  const active = FKEYS.filter((k) => k !== 'q' && f[k]).length;
  const thisM = monthOf(b.today);
  return (<>
    <Head title={trash ? 'Recently deleted' : 'Transactions'} sub={trash ? 'Deleted transactions can be restored for 30 days.' : undefined}>
      {!trash && <a className="btn" href={'/api/txns.csv?' + qs(f)}>Export CSV</a>}
      <button className="btn" onClick={() => { setTrash(!trash); setSel([]); }}>{trash ? 'Back' : 'Recently deleted'}</button>
    </Head>
    {!trash && <>
      <div className="row nw" style={{ marginBottom: 10 }}>
        <input className="grow" type="search" placeholder="Search payee, note, item, group…" aria-label="Search transactions" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="btn" onClick={() => setShowF(!showF)}>Filters{active ? ` (${active})` : ''}</button>
        {(active > 0 || f.q) && <button className="btn ghost" onClick={() => { setF({}); setSearch(''); }}>Clear</button>}
      </div>
      {showF && <Card style={{ marginBottom: 12 }}>
        <div className="row" style={{ marginBottom: 10 }}>
          {[['This month', monthStart(thisM), monthEnd(thisM)], ['Last month', monthStart(shiftMonth(thisM, -1)), monthEnd(shiftMonth(thisM, -1))], ['Last 90 days', addDays(b.today, -90), b.today], ['This year', b.today.slice(0, 4) + '-01-01', b.today]].map(([l, a, z]) => <button key={l} className="chip" onClick={() => setF({ ...f, from: a, to: z })}>{l}</button>)}
        </div>
        <div className="filters">
          <F l="From"><input type="date" value={f.from || ''} onChange={(e) => set('from', e.target.value)} /></F>
          <F l="To"><input type="date" value={f.to || ''} onChange={(e) => set('to', e.target.value)} /></F>
          <F l="Type"><select value={f.kind || ''} onChange={(e) => set('kind', e.target.value)}><option value="">All</option>{[['expense', 'Expense'], ['income', 'Income'], ['transfer', 'Transfer'], ['refund', 'Refund'], ['emi', 'EMI'], ['person', 'People'], ['allocate', 'Goal saving'], ['release', 'Goal release'], ['sell', 'Sale']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></F>
          <F l="Account"><RefSelect res="accounts" blank="All" v={f.account} set={(v) => set('account', v)} /></F>
          <F l="Category"><RefSelect res="categories" blank="All" v={f.category} set={(v) => set('category', v)} /></F>
          <F l="Group"><RefSelect res="groups" blank="All" v={f.group} set={(v) => set('group', v)} /></F>
          <F l="Item"><ItemSelect blank="All" v={f.item} set={(v) => set('item', v)} /></F>
          <F l="Person"><RefSelect res="people" blank="All" v={f.person} set={(v) => set('person', v)} /></F>
          <F l="Min ₹"><MoneyIn v={f.min ? Number(f.min) : null} set={(v) => set('min', v)} /></F>
          <F l="Max ₹"><MoneyIn v={f.max ? Number(f.max) : null} set={(v) => set('max', v)} /></F>
        </div>
      </Card>}
    </>}
    {sel.length > 0 && <div className="note row" style={{ position: 'sticky', top: 60, zIndex: 5 }}>
      <b>{sel.length} selected</b><span className="grow" />
      {trash ? <button className="btn sm primary" onClick={() => act(() => api('txns/restore', 'POST', { ids: sel }), 'Restored').then(() => setSel([]))}>Restore</button>
        : <><button className="btn sm primary" onClick={() => modal(<Recat ids={sel} done={() => setSel([])} />)}>Recategorise</button><button className="btn sm danger" onClick={del}>Delete</button></>}
      <button className="btn sm ghost" onClick={() => setSel([])}>Clear</button>
    </div>}
    <Load q={q}>{(d) => {
      const days: [string, any[]][] = [];
      for (const t of d.rows) { const last = days[days.length - 1]; if (last && last[0] === t.date && !trash) last[1].push(t); else days.push([t.date, [t]]); }
      return (
        <Card>
          {!d.rows.length ? <Empty action={!trash && <button className="btn primary" onClick={() => openTxn()}>Add transaction</button>}>{trash ? 'Nothing here.' : 'No transactions match.'}</Empty> : <>
            <div className="row between small muted">
              <label className="chk"><input type="checkbox" checked={sel.length === d.rows.length} onChange={(e) => setSel(e.target.checked ? d.rows.map((t: any) => t.id) : [])} />{d.total} transaction{d.total === 1 ? '' : 's'}</label>
              {!trash && <span className="row"><span>Spent <b><M v={d.totals.spend} /></b></span><span>Set aside <b><M v={d.totals.save} tone="save" /></b></span><span>Income <b><M v={d.totals.income} tone="good" /></b></span></span>}
            </div>
            {days.map(([day, rows], i) => <div key={day + i}>
              {!trash && <div className="dayh"><span>{diffDays(day, b.today) === 0 ? 'Today' : diffDays(day, b.today) === 1 ? 'Yesterday' : fd(day)}</span><M v={sum(rows, (t) => sum<any>(t.splits, (s) => (s.bucket === 'spend' ? s.counted : 0)))} /></div>}
              <div className="list">{rows.map((t) => trash ? (
                <div className="li" key={t.id}><div className="grow" style={{ pointerEvents: 'auto' }} onClickCapture={(e) => { if ((e.target as any).type !== 'checkbox') { e.stopPropagation(); setSel(sel.includes(t.id) ? sel.filter((x) => x !== t.id) : [...sel, t.id]); } }}><TxnRow t={t} showDate sel={sel.includes(t.id)} onSel={() => setSel(sel.includes(t.id) ? sel.filter((x) => x !== t.id) : [...sel, t.id])} /></div>
                  <span className="small muted hide-m">{Math.max(0, 30 - Math.floor((Date.now() - Date.parse(t.deleted_at)) / 864e5))} days left</span>
                  <button className="btn sm" onClick={() => act(() => api('txns/restore', 'POST', { ids: [t.id] }), 'Restored')}>Restore</button></div>
              ) : <TxnRow key={t.id} t={t} sel={sel.includes(t.id)} onSel={() => setSel(sel.includes(t.id) ? sel.filter((x) => x !== t.id) : [...sel, t.id])} />)}</div>
            </div>)}
            {d.total > d.rows.length && limit < 1000 && <div className="center" style={{ marginTop: 10 }}><button className="btn" onClick={() => setLimit(limit + 200)}>Show more</button></div>}
          </>}
        </Card>);
    }}</Load>
  </>);
}
function Recat({ ids, done }: { ids: number[]; done: () => void }) {
  const [c, setC] = useState<number | null>(null); const [i, setI] = useState<number | null>(null); const { toast } = useApp();
  return <FormModal title={`Recategorise ${ids.length} transaction${ids.length > 1 ? 's' : ''}`} submit="Apply" onSubmit={async () => { const r = await api('txns/recategorise', 'POST', { ids, category_id: c, item_id: i }); toast(`${r.changed} updated${r.skipped ? `, ${r.skipped} skipped (not applicable)` : ''}`); done(); }}>
    <F l="New category" full><RefSelect res="categories" v={c} set={setC} blank={i ? "Item's default" : 'Choose…'} /></F>
    <F l="Also change item (optional)" full><ItemSelect v={i} set={setI} blank="Keep current item" /></F>
  </FormModal>;
}

export function Accounts() {
  const q = useData('accounts'); const edit = useEdit(); const { openTxn, go } = useApp();
  const [arch, setArch] = useState(false);
  return (<>
    <Head title="Accounts" sub="Bank, cash, wallets and cards. Loans are managed under Credit & loans.">
      <button className="btn" onClick={() => openTxn({ kind: 'transfer' })}>Transfer</button>
      <button className="btn primary" onClick={() => edit('accounts')}>Add account</button>
    </Head>
    <Load q={q}>{(rows: any[]) => {
      const live = rows.filter((a) => !a.archived);
      const types = [...new Set(live.map((a) => a.type))];
      return (<>
        <div className="grid g4">
          <Stat l="Cash & bank" v={<M v={sum(live.filter((a) => ['bank', 'cash', 'wallet'].includes(a.type)), (a) => a.base)} whole />} />
          <Stat l="Deposits & investment accounts" v={<M v={sum(live.filter((a) => ['deposit', 'investment'].includes(a.type)), (a) => a.base)} whole />} />
          <Stat l="Owed on cards & loans" v={<M v={-sum(live.filter((a) => ['credit_card', 'loan'].includes(a.type)), (a) => Math.min(0, a.base))} whole />} />
        </div>
        <div className="stack">{types.map((t) => <Card key={t} title={optLabel('accounts', 'type', t)}><div className="list">{live.filter((a) => a.type === t).map((a) => (
          <div className="li click" key={a.id} onClick={() => go('/transactions?account=' + a.id)}>
            <div className="grow"><div className="b">{a.name}</div>{a.credit_limit ? <div className="small muted">Limit <M v={a.credit_limit} cur={a.currency} /></div> : null}
              {!!a.goal_earmarked && <div className="small muted">In goals <M v={a.goal_earmarked} cur={a.currency} /> · <M v={a.free_for_goals} cur={a.currency} /> free</div>}</div>
            <div className="right"><b><M v={a.balance} cur={a.currency} tone={a.balance < 0 ? 'bad' : ''} /></b>{a.currency !== 'INR' && <div className="small muted">≈ <M v={a.base} whole /></div>}</div>
            <button className="btn sm" onClick={(e) => { e.stopPropagation(); edit('accounts', a); }}>Edit</button>
          </div>))}</div></Card>)}</div>
        {rows.some((a) => a.archived) && <div style={{ marginTop: 14 }}><button className="btn ghost sm" onClick={() => setArch(!arch)}>{arch ? 'Hide' : 'Show'} archived</button>
          {arch && <Card><div className="list">{rows.filter((a) => a.archived).map((a) => <div className="li click" key={a.id} onClick={() => edit('accounts', a)}><span className="grow muted">{a.name}</span><M v={a.balance} cur={a.currency} /></div>)}</div></Card>}</div>}
        <p className="small muted" style={{ marginTop: 14 }}>Need another currency? Add its rate under <Link to="/wealth?tab=fx">Wealth → Currencies</Link>.</p>
      </>);
    }}</Load>
  </>);
}

export function Categories() {
  const { b, find } = useLookup(); const edit = useEdit(); const { act } = useAct();
  const [arch, setArch] = useState(false);
  return (<>
    <Head title="Categories" sub="Each item sits in one group and has a default category, which you can change on any expense.">
      <button className="btn" onClick={() => edit('groups')}>Add group</button><button className="btn primary" onClick={() => edit('items')}>Add item</button>
    </Head>
    <Card title="Top-level categories" right={<button className="btn sm" onClick={() => edit('categories')}>Add</button>} style={{ marginBottom: 14 }}>
      <div className="chips">{b.categories.map((c: any) => <button key={c.id} className="chip" onClick={() => edit('categories', c)}>{c.name} <span className="muted small">· {optLabel('categories', 'kind', c.kind)}{c.essential ? ', essential' : ''}</span></button>)}</div>
    </Card>
    <div className="grid g3">{b.groups.map((g: any) => (
      <Card key={g.id} title={<a href="#" onClick={(e) => { e.preventDefault(); edit('groups', g); }} style={{ color: 'inherit' }}>{g.icon} {g.name}</a>} right={<button className="btn sm ghost" onClick={() => edit('items', undefined, { init: { group_id: g.id, category_id: b.items.find((i: any) => i.group_id === g.id)?.category_id ?? null } })}>+ Item</button>}>
        <div className="list">{b.items.filter((i: any) => i.group_id === g.id && (arch || !i.archived)).map((i: any) => (
          <div className="li click" key={i.id} style={{ padding: '6px 0' }} onClick={() => edit('items', i)}>
            <button className="btn ghost sm" aria-label={i.favorite ? 'Unfavourite' : 'Favourite'} style={{ color: i.favorite ? 'var(--warn)' : 'var(--muted)', padding: '0 4px' }} onClick={(e) => { e.stopPropagation(); act(() => api(`r/items/${i.id}`, 'PUT', { favorite: !i.favorite })); }}>{i.favorite ? '★' : '☆'}</button>
            <span className={'grow' + (i.archived ? ' muted' : '')}>{i.icon || g.icon} {i.name}</span>
            <Pill t={find('categories', i.category_id)?.kind === 'save' ? 'acc' : ''}>{find('categories', i.category_id)?.name}</Pill>
          </div>))}</div>
      </Card>))}</div>
    {b.items.some((i: any) => i.archived) && <button className="btn ghost sm" onClick={() => setArch(!arch)}>{arch ? 'Hide' : 'Show'} archived items</button>}
  </>);
}

const MONTHLY_FREQ = ['monthly', 'quarterly', 'halfyearly', 'yearly'];

function inferWhenInMonth(start: string, freq: string) {
  if (!MONTHLY_FREQ.includes(freq) || !start) return 'custom';
  const ym = monthOf(start);
  if (start === monthPaydayDate(ym, 'last')) return 'last';
  if (start === monthPaydayDate(ym, 'penultimate')) return 'penultimate';
  return 'custom';
}

function RecurringSchedule({ v, set }: { v: any; set: (k: string, x: any) => void }) {
  const { b } = useApp();
  const monthly = MONTHLY_FREQ.includes(v.freq);
  const when = monthly ? (v.when_in_month || 'custom') : 'custom';
  const refYm = monthOf(v.start_date || b.today);
  const pickWhen = (mode: string) => {
    set('when_in_month', mode);
    if (mode === 'last' || mode === 'penultimate') set('start_date', monthPaydayDate(refYm, mode));
  };
  if (!monthly) {
    return <F l="Starts on" help="First time this entry is due."><input type="date" value={v.start_date ?? ''} required onChange={(e) => set('start_date', e.target.value || null)} /></F>;
  }
  return (
    <div className="full stack" style={{ gap: 8 }}>
      <F l="Which day each month?" help="Uses business days (Mon–Fri). Last weekday skips month-end Saturdays and Sundays.">
        <Seg opts={[['penultimate', '2nd last weekday'], ['last', 'Last weekday'], ['custom', 'Pick a date']]} value={when} onChange={pickWhen} />
      </F>
      {when === 'custom'
        ? <F l="First due on"><input type="date" value={v.start_date ?? ''} required onChange={(e) => { set('start_date', e.target.value || null); set('when_in_month', 'custom'); }} /></F>
        : <p className="small muted" style={{ margin: 0 }}>First due <b>{fd(v.start_date || monthPaydayDate(refYm, when as 'last' | 'penultimate'))}</b></p>}
    </div>
  );
}

function OptionalEndDate({ v, set, help = 'After this date nothing else is posted and the entry turns off.' }: { v: any; set: (k: string, x: any) => void; help?: string }) {
  const [on, setOn] = useState(!!v.end_date);
  useEffect(() => { if (v.end_date) setOn(true); }, [v.end_date]);
  return (
    <div className="full stack" style={{ gap: 8 }}>
      <Chk v={on} set={(c) => { setOn(c); if (!c) set('end_date', null); }}>Set an end date</Chk>
      {on && (
        <F l="Ends on" help={help}>
          <input type="date" value={v.end_date ?? ''} required onChange={(e) => set('end_date', e.target.value || null)} />
        </F>
      )}
    </div>
  );
}

function inferRecurringKind(row: any, b: any) {
  if (row.kind !== 'expense') return row.kind;
  if (row.holding_id) return 'sip';
  const item = b.items?.find((i: any) => i.id === row.item_id);
  const cat = item ? b.categories?.find((c: any) => c.id === item.category_id) : null;
  if (cat?.kind === 'save') return 'saving';
  return 'expense';
}

export function Recurring() {
  const q = useData('recurring'); const edit = useEdit(); const { b } = useApp(); const { act } = useAct();
  const open = (row?: any) => edit('recurring', row, {
    title: row ? undefined : 'Add recurring transaction',
    init: row
      ? { when_in_month: inferWhenInMonth(row.start_date, row.freq), kind: inferRecurringKind(row, b) }
      : { start_date: b.today, account_id: b.lastAccount || b.accounts[0]?.id, when_in_month: 'custom' },
    hide: ['start_date', 'end_date', 'when_in_month'],
    extra: (v, set) => <><RecurringSchedule v={v} set={set} /><OptionalEndDate v={v} set={set} /></>,
  });
  const add = () => open();
  const fx = (c: string) => (c === 'INR' ? 1 : b.fx_rates.find((r: any) => r.code === c)?.rate || 0);
  return (<>
    <Head title="Recurring" sub="Salary, rent, SIPs and EMIs. Missed entries are caught up automatically.">
      <button className="btn primary" onClick={add}>Add recurring transaction</button>
    </Head>
    <Load q={q}>{(d) => {
      const per = (k: string[]) => sum<any>(d.rows.filter((r: any) => r.active && k.includes(r.kind)), (r) => (r.amount * fx(r.currency) * PER_YEAR[r.freq]) / 12);
      return (<>
        <Pending rows={d.pending} />
        <div className="grid g4"><Stat l="Monthly recurring income" v={<M v={per(['income'])} whole tone="good" />} /><Stat l="Monthly recurring outflow" v={<M v={per(['expense', 'emi'])} whole />} /></div>
        <Card>{!d.rows.length ? <Empty action={<button className="btn primary" onClick={add}>Add your salary or rent</button>}>No recurring entries yet.</Empty> : <div className="list">{d.rows.map((r: any) => (
          <div className="li click" key={r.id} onClick={() => open(r)} style={{ opacity: r.active ? 1 : 0.55 }}>
            <div className="grow"><div className="row"><span className="b">{r.name}</span><Pill>{optLabel('recurring', 'freq', r.freq)}</Pill>{r.mode === 'confirm' && <Pill t="warn">Asks first</Pill>}{!r.active && <Pill>Paused</Pill>}</div>
              <div className="small muted">{r.active ? `Next ${fd(r.next_date)} (${rel(r.next_date, b.today)})` : 'Not running'} · {r.account}{r.item ? ' · ' + r.item : ''}</div></div>
            <b><M v={r.amount} cur={r.currency} tone={r.kind === 'income' ? 'good' : ''} /></b>
            <button className="btn sm hide-m" onClick={(e) => { e.stopPropagation(); act(() => api(`r/recurring/${r.id}`, 'PUT', { active: !r.active })); }}>{r.active ? 'Pause' : 'Resume'}</button>
          </div>))}</div>}</Card>
      </>);
    }}</Load>
  </>);
}

const subFormExtra = { hide: ['end_date'] as string[], extra: (v: any, set: (k: string, x: any) => void) => <OptionalEndDate v={v} set={set} help="After this date no renewals are posted and the subscription is marked cancelled." /> };

export function Subscriptions() {
  const q = useData('subscriptions'); const edit = useEdit(); const { b } = useApp();
  const add = () => edit('subscriptions', undefined, {
    init: {
      next_renewal: b.today,
      item_id: b.items.find((i: any) => i.name === 'Software')?.id ?? b.items.find((i: any) => i.name === 'Streaming')?.id ?? null,
      account_id: b.lastAccount || (b.accounts.find((a: any) => !a.archived && a.type !== 'loan')?.id ?? null),
    },
    ...subFormExtra,
  });
  return (<>
    <Head title="Subscriptions" sub="Renewals, trials and price changes."><button className="btn primary" onClick={add}>Add subscription</button></Head>
    <Load q={q}>{(d) => (<>
      <div className="grid g4"><Stat l="Per year" v={<M v={d.yearly} whole />} /><Stat l="Per month" v={<M v={d.monthly} whole />} /><Stat l="Active" v={d.rows.filter((r: any) => r.status === 'active').length} />{d.trialYearly > 0 && <Stat l="Trials converting to" v={<M v={d.trialYearly} whole tone="warn" />} s="per year" />}</div>
      <Card>{!d.rows.length ? <Empty action={<button className="btn primary" onClick={add}>Add a subscription</button>}>No subscriptions yet.</Empty> : <div className="list">{d.rows.map((s: any) => {
        const h = s.history; const prev = h.length > 1 ? h[h.length - 2].value : null;
        const hist = <div><h3>Price history</h3>{h.map((x: any, i: number) => <KV key={i} k={fd(x.date)}><M v={x.value} cur={s.currency} /></KV>)}</div>;
        return (
          <div className="li click" key={s.id} onClick={() => edit('subscriptions', s, { after: hist, ...subFormExtra })} style={{ opacity: ['active', 'trial'].includes(s.status) ? 1 : 0.55 }}>
            <div className="grow"><div className="row"><span className="b">{s.name}</span>{s.status !== 'active' && <Pill t={s.status === 'trial' ? 'warn' : ''}>{optLabel('subscriptions', 'status', s.status)}</Pill>}{prev !== null && <Pill t={s.price > prev ? 'bad' : 'good'}>{s.price > prev ? '▲' : '▼'} {pc(Math.abs(((s.price - prev) / (prev || 1)) * 100))}</Pill>}{s.auto_post && <span className="muted small" title="Records expenses automatically">↻</span>}</div>
              <div className="small muted">{s.next_renewal && ['active', 'trial'].includes(s.status) ? `${s.status === 'trial' ? 'Trial ends' : 'Renews'} ${fd(s.next_renewal)} (${rel(s.next_renewal, b.today)})` : 'No renewal date'}{s.end_date ? ` · Ends ${fd(s.end_date)}` : ''}{s.account ? ' · ' + s.account : ''}</div></div>
            <div className="right"><b><M v={s.price} cur={s.currency} /></b> <span className="small muted">/ {optLabel('subscriptions', 'cycle', s.cycle).toLowerCase()}</span><div className="small muted"><M v={s.yearly} cur={s.currency} whole /> a year</div></div>
          </div>);
      })}</div>}</Card>
    </>)}</Load>
  </>);
}

export function Budgets() {
  const { b } = useApp(); const edit = useEdit(); const { act } = useAct();
  const [m, setM] = useState(monthOf(b.today));
  const q = useData('budgets?month=' + m);
  const add = (init: any = {}) => edit('budgets', undefined, { init: { start_date: monthStart(m), ...init } });
  return (<>
    <Head title="Budgets" sub={q.data?.periodSubtitle ? <>Planning month · <span className="muted">{q.data.periodSubtitle}</span></> : 'Monthly limits for all spending, a category, a group or an item.'}><MonthNav m={m} set={setM} /><button className="btn primary" onClick={() => add()}>Add budget</button></Head>
    <Load q={q}>{(d) => {
      const sug = d.suggest.filter((s: any) => s.v > 0 && !d.rows.some((r: any) => r.group_id === s.group_id));
      const round = (v: number) => Math.ceil(v / 50000) * 50000;
      return (<>
        {d.excluded > 0 && <div className="note"><M v={d.excluded} /> of spending this month is left out of budgets (for example, paid from goals).</div>}
        {!d.rows.length && <Card style={{ marginBottom: 14 }}><Empty action={<button className="btn primary" onClick={() => add({ scope: 'all' })}>Set an overall budget</button>}>No budgets for {fm(m)}.</Empty></Card>}
        <div className="grid g3">{d.rows.map((x: any) => (
          <div key={x.id} className="card" style={{ cursor: 'pointer' }} onClick={() => edit('budgets', x)}>
            <div className="row small muted"><Pill>{x.scope === 'all' ? 'Overall' : optLabel('budgets', 'scope', x.scope)}</Pill>{x.rollover && <span>Rollover <M v={x.carry} sign whole /></span>}</div>
            <BudgetBar b={x} />
            {x.kind === 'spend' && m === monthOf(b.today) && x.projected > 0 && <div className={'small ' + (x.projected > x.limit ? 'warn' : 'muted')}>On pace for <M v={x.projected} whole /></div>}
          </div>))}</div>
        {sug.length > 0 && <Card title="Suggestions from your last three months" right={<button className="btn sm" onClick={() => act(async () => { for (const s of sug) await api('r/budgets', 'POST', { scope: 'group', group_id: s.group_id, amount: round(s.v), start_date: monthStart(m) }); }, 'Budgets added')}>Add all</button>}>
          <div className="list">{sug.map((s: any) => <div className="li" key={s.group_id}><span className="grow">{s.grp}</span><span className="muted small">avg <M v={s.v} whole /></span><button className="btn sm" onClick={() => add({ scope: 'group', group_id: s.group_id, amount: round(s.v) })}>Add</button></div>)}</div>
        </Card>}
      </>);
    }}</Load>
  </>);
}
