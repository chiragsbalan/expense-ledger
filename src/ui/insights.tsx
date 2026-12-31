'use client';
import React, { useEffect, useState } from 'react';
import { api, Bar, Bars, Card, Chk, Empty, F, fd, fm, groupSum, HBars, Head, KV, Lines, Load, M, MonthNav, pc, qs, Seg, Stat, T, Tabs, useAct, useApp, useData, useFmt, useTab } from './core';
import { BudgetBar } from './daily';
import { daysInMonth, fyOf, fyRange, monthEnd, monthOf, monthStart, shiftMonth, sum } from '../shared/util';

export function Insights() {
  const [tab, setTab] = useTab('analytics');
  return (<><Head title="Insights" /><Tabs tabs={[['analytics', 'Analytics'], ['score', 'Health score'], ['reports', 'Reports']]} value={tab} onChange={setTab} />{tab === 'analytics' ? <Analytics /> : tab === 'score' ? <Score /> : <Reports />}</>);
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function Analytics() {
  const [n, setN] = useState('6'); const q = useData('analytics?months=' + n); const { go, openTxn, b } = useApp(); const f = useFmt();
  return (<>
    <div className="row end" style={{ marginBottom: 12 }}><Seg opts={[['3', '3m'], ['6', '6m'], ['12', '1y'], ['24', '2y']]} value={n} onChange={setN} /></div>
    <Load q={q}>{(d) => {
      const S = d.series; const labels = S.map((s: any) => fm(s.month, true));
      const inc = sum<any>(S, (s) => s.income), sp = sum<any>(S, (s) => s.spend);
      if (!inc && !sp) return <Card><Empty>Add some transactions to see analytics.</Empty></Card>;
      const topG = groupSum(d.byGroup, (r) => r.grp).slice(0, 6).map((g) => g.k);
      const stack = [...topG, 'Other'].map((g) => ({ name: g, values: S.map((s: any) => sum<any>(d.byGroup.filter((r: any) => r.month === s.month && (g === 'Other' ? !topG.includes(r.grp) : r.grp === g)), (r) => r.v)) })).filter((s) => s.values.some(Boolean));
      const cats = groupSum(d.byCat, (r) => r.category).map((c) => ({ name: c.k, values: S.map((s: any) => sum<any>(d.byCat.filter((r: any) => r.month === s.month && r.category === c.k), (r) => r.v)) }));
      const m = monthOf(b.today); const dm = new Map<string, number>(d.daily.map((x: any) => [x.date, x.v]));
      const mx = Math.max(1, ...d.daily.filter((x: any) => x.date.startsWith(m)).map((x: any) => x.v));
      const off = new Date(m + '-01T00:00:00Z').getUTCDay();
      return (<>
        <div className="grid g4"><Stat l="Average per day" v={<M v={d.avgDaily} whole />} /><Stat l="Savings rate" v={inc ? pc(((inc - sp) / inc) * 100) : '–'} s="Income kept" /><Stat l="No-spend days" v={d.noSpendDays} s={`of ${d.span} days`} /><Stat l="Small spends (≤ ₹200)" v={<M v={d.small.v} whole />} s={`${d.small.n} purchases`} /></div>
        <div className="grid g2">
          <Card title="Spending by group"><Bars stacked labels={labels} series={stack} /></Card>
          <Card title="By category"><Bars stacked labels={labels} series={cats} /></Card>
          <Card title="Fixed vs variable"><Bars stacked labels={labels} series={[{ name: 'Recurring & EMIs', color: 'var(--c6)', values: d.fixed.map((x: any) => x.fixed) }, { name: 'Variable', color: 'var(--c2)', values: d.fixed.map((x: any) => x.variable) }]} /></Card>
          <Card title="Net cash flow (income − spending)"><Lines labels={labels} series={[{ name: 'Net', values: S.map((s: any) => s.income - s.spend) }]} /></Card>
          <Card title="Average by weekday"><Bars labels={[1, 2, 3, 4, 5, 6, 0].map((i) => WD[i])} series={[{ name: 'Average', values: [1, 2, 3, 4, 5, 6, 0].map((i) => d.weekday[i].avg) }]} /></Card>
          <Card title={`Daily spending · ${fm(m)}`}><div className="cal">{WD.map((w) => <span key={w} className="small muted center">{w}</span>)}{Array.from({ length: off }, (_, i) => <span key={'o' + i} />)}
            {Array.from({ length: daysInMonth(m) }, (_, i) => { const day = `${m}-${String(i + 1).padStart(2, '0')}`; const v = dm.get(day) || 0; return <div key={day} title={`${fd(day)}: ${f(v)}`} style={{ background: v > 0 ? `color-mix(in srgb, var(--c2) ${15 + (v / mx) * 75}%, var(--panel2))` : undefined, cursor: v ? 'pointer' : undefined }} onClick={() => v && go(`/transactions?from=${day}&to=${day}`)}>{i + 1}</div>; })}</div></Card>
          <Card title="Top items"><div className="tw"><table><thead><tr><th>Item</th><th className="n">Times</th><th className="n">Average</th><th className="n">Total</th></tr></thead><tbody>{d.items.map((i: any) => <tr key={i.item_id} className="click" onClick={() => go(`/transactions?item=${i.item_id}&from=${d.from}`)}><td>{i.item}</td><td className="n">{i.n}</td><td className="n"><M v={i.avg} whole /></td><td className="n"><M v={i.v} whole /></td></tr>)}</tbody></table></div></Card>
          <div className="stack">
            <Card title="Top payees"><HBars data={d.payees.map((p: any) => ({ k: `${p.payee} (${p.n})`, v: p.v, id: p.payee }))} onClick={(x) => go('/transactions?' + qs({ q: x.id, from: d.from }))} /></Card>
            <Card title="Spending by account"><HBars data={d.accounts.map((a: any) => ({ k: a.name, v: a.v }))} /></Card>
          </div>
        </div>
        <Card title="Unusual spending in the last 60 days">{d.unusual.length ? <div className="list">{d.unusual.map((u: any, i: number) => <div key={i} className="li click" onClick={async () => openTxn({ edit: await api('txns/' + u.txn_id) })}><div className="grow"><b>{u.item}</b> {u.payee}<div className="small muted">{fd(u.date)} · usually about <M v={u.med} whole /></div></div><M v={u.counted} /></div>)}</div> : <Empty>Nothing unusual.</Empty>}</Card>
      </>);
    }}</Load>
  </>);
}

function Score() {
  const q = useData('score');
  return <Load q={q}>{(d) => {
    const C = 2 * Math.PI * 70; const col = d.score >= 65 ? 'var(--good)' : d.score >= 45 ? 'var(--warn)' : 'var(--bad)';
    return <div className="grid g2">
      <Card><div className="center" style={{ padding: 20 }}>
        <div style={{ position: 'relative', width: 180, height: 180, margin: '0 auto' }}><svg width={180} height={180} style={{ transform: 'rotate(-90deg)' }}><circle cx={90} cy={90} r={70} fill="none" stroke="var(--panel2)" strokeWidth={14} />{d.score !== null && <circle cx={90} cy={90} r={70} fill="none" stroke={col} strokeWidth={14} strokeLinecap="round" strokeDasharray={`${(d.score / 100) * C} ${C}`} />}</svg>
          <div className="big-num" style={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', fontSize: 44 }}>{d.score ?? '–'}</div></div>
        <h2 style={{ marginTop: 12 }}>{d.grade}</h2><p className="muted small" style={{ marginTop: 8 }}>Based on your last three months. Areas without data are left out of the score.</p>
      </div></Card>
      <Card title="What makes it up">{d.parts.map((p: any) => <div key={p.name} style={{ padding: '9px 0', opacity: p.known ? 1 : 0.6 }}>
        <div className="row between"><b>{p.name}</b><span>{p.known ? `${p.score} / ${p.max}` : '–'}</span></div>
        <div style={{ margin: '5px 0' }}><Bar v={(p.score / p.max) * 100} tone={p.score / p.max < 0.4 ? 'bad' : p.score / p.max < 0.7 ? 'warn' : ''} /></div>
        <div className="small"><T s={p.detail} /></div>{p.known && p.score < p.max * 0.8 && <div className="small muted">{p.tip}</div>}
      </div>)}</Card>
    </div>;
  }}</Load>;
}

function Reports() {
  const { b } = useApp(); const t = b.today, m = monthOf(t), fy = fyOf(t);
  const [q, setQ] = useState({ from: monthStart(shiftMonth(m, -5)), to: t, by: 'group', bucket: 'spend', pivot: '1' });
  const d = useData('report?' + qs(q));
  const presets: [string, string, string][] = [['This month', monthStart(m), t], ['Last month', monthStart(shiftMonth(m, -1)), monthEnd(shiftMonth(m, -1))], ['6 months', monthStart(shiftMonth(m, -5)), t], ['12 months', monthStart(shiftMonth(m, -11)), t], ['This FY', ...fyRange(fy)], ['Last FY', ...fyRange(fy - 1)]];
  const set = (k: string, v: string) => setQ({ ...q, [k]: v });
  return (<>
    <Card style={{ marginBottom: 14 }}><div className="noprint">
      <div className="chips" style={{ marginBottom: 10 }}>{presets.map(([l, a, z]) => <button key={l} className={'chip' + (q.from === a && q.to === z ? ' on' : '')} onClick={() => setQ({ ...q, from: a, to: z })}>{l}</button>)}</div>
      <div className="filters">
        <F l="From"><input type="date" value={q.from} onChange={(e) => set('from', e.target.value)} /></F><F l="To"><input type="date" value={q.to} onChange={(e) => set('to', e.target.value)} /></F>
        <F l="Show"><select value={q.bucket} onChange={(e) => set('bucket', e.target.value)}><option value="spend">Spending</option><option value="save">Money set aside</option><option value="income">Income</option></select></F>
        <F l="Group by"><select value={q.by} onChange={(e) => set('by', e.target.value)}>{['group', 'category', 'item', 'payee', 'account', 'month', 'week'].map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}</select></F>
      </div>
      <div className="row between"><Chk v={q.pivot === '1'} set={(x) => set('pivot', x ? '1' : '')}>Split by month</Chk><div className="row"><a className="btn" href={'/api/report.csv?' + qs(q)}>Export CSV</a><button className="btn" onClick={() => print()}>Print / PDF</button></div></div>
    </div></Card>
    <Load q={d}>{(r) => (<>
      <div className="grid g4"><Stat l="Income" v={<M v={r.totals.income} whole />} /><Stat l="Spent" v={<M v={r.totals.spend} whole />} /><Stat l="Set aside" v={<M v={r.totals.save} whole />} /><Stat l="Net" v={<M v={r.totals.income - r.totals.spend} whole tone />} /></div>
      <Card title={`${fd(r.from)} – ${fd(r.to)}`}>{!r.rows.length ? <Empty>No data in this range.</Empty> : <div className="tw"><table>
        <thead><tr><th style={{ textTransform: 'capitalize' }}>{r.by}</th>{r.cols.map((c: string) => <th key={c} className="n">{fm(c)}</th>)}<th className="n">Total</th><th className="n">Share</th><th className="n">Count</th></tr></thead>
        <tbody>{r.rows.map((x: any) => <tr key={x.key}><td>{r.by === 'month' ? fm(x.key) : r.by === 'week' ? 'Week of ' + fd(x.key) : x.key}</td>{r.cols.map((c: string) => <td key={c} className="n">{x.cells[c] ? <M v={x.cells[c]} whole /> : <span className="muted">–</span>}</td>)}<td className="n b"><M v={x.total} whole /></td><td className="n">{pc(r.total ? (x.total / r.total) * 100 : 0, 1)}</td><td className="n">{x.n}</td></tr>)}
          <tr className="tot"><td>Total</td>{r.cols.map((c: string) => <td key={c} className="n"><M v={sum<any>(r.rows, (x) => x.cells[c] || 0)} whole /></td>)}<td className="n"><M v={r.total} whole /></td><td /><td /></tr></tbody></table></div>}</Card>
    </>)}</Load>
  </>);
}

export function Review() {
  const { b, query } = useApp();
  const [m, setM] = useState(query.get('month') || (Number(b.today.slice(8)) <= 15 ? shiftMonth(monthOf(b.today), -1) : monthOf(b.today)));
  const q = useData('review?month=' + m);
  return (<>
    <Head title="Monthly review" sub={q.data?.periodSubtitle ? <>Planning month · <span className="muted">{q.data.periodSubtitle}</span></> : 'Look back, note what went well and what to change.'}><MonthNav m={m} set={setM} /><button className="btn" onClick={() => print()}>Print</button></Head>
    <Load q={q}>{(d) => (<>
      <div className="grid g4">{[['Spent', 'spend'], ['Set aside', 'save'], ['Income', 'income']].map(([l, k]) => <Stat key={k} l={l} v={<M v={d.cur[k]} whole />} s={<>Previous month <M v={d.prev[k]} whole /></>} />)}<Stat l="No-spend days" v={d.noSpendDays} s={d.avg3 ? <>3-month avg spend <M v={d.avg3} whole /></> : undefined} /></div>
      {d.notes.length > 0 && <div className="note">{d.notes.map((n: string) => <div key={n}>• <T s={n} /></div>)}</div>}
      <div className="grid g2">
        <Card title="Where it went"><HBars data={d.groups.map((g: any) => ({ k: g.grp, v: g.cur }))} /></Card>
        <Card title="Biggest changes">{d.movers.length ? d.movers.map((g: any) => <KV key={g.grp} k={g.grp}><M v={g.diff} sign whole tone={g.diff > 0 ? 'bad' : 'good'} /></KV>) : <Empty>Nothing to compare.</Empty>}
          {d.top.length > 0 && <><h3 style={{ marginTop: 14 }}>Largest expenses</h3>{d.top.map((t: any, i: number) => <KV key={i} k={`${fd(t.date, false)} · ${t.payee || t.item}`}><M v={t.counted} whole /></KV>)}</>}</Card>
        {d.budgets.length > 0 && <Card title="Budgets">{d.budgets.map((x: any) => <BudgetBar key={x.id} b={x} />)}</Card>}
        {d.goals.length > 0 && <Card title="Goals">{d.goals.map((g: any) => <KV key={g.name} k={g.name}><M v={g.added} sign whole tone="good" />{g.used > 0 && <> · used <M v={g.used} whole /></>}</KV>)}</Card>}
        <ReviewForm key={d.month} d={d} />
        {d.past.length > 0 && <Card title="Past reviews"><div className="chips">{d.past.map((p: any) => <button key={p.month} className={'chip' + (p.month === m ? ' on' : '')} onClick={() => setM(p.month)}>{fm(p.month)} {p.rating ? '★'.repeat(p.rating) : ''} {p.done ? '✓' : ''}</button>)}</div></Card>}
      </div>
    </>)}</Load>
  </>);
}
function ReviewForm({ d }: { d: any }) {
  const [v, setV] = useState(d.saved); const { act } = useAct();
  useEffect(() => setV(d.saved), [d.month]);
  return <Card title="Your notes">
    <div className="row" style={{ marginBottom: 10 }}><span className="muted small">How did the month go?</span>{[1, 2, 3, 4, 5].map((i) => <button key={i} className="btn ghost sm" aria-label={`Rate ${i}`} style={{ fontSize: 20, color: i <= (v.rating || 0) ? 'var(--warn)' : 'var(--muted)' }} onClick={() => setV({ ...v, rating: i })}>★</button>)}</div>
    <div className="stack"><F l="What went well"><textarea value={v.wins} onChange={(e) => setV({ ...v, wins: e.target.value })} /></F><F l="What to change next month"><textarea value={v.improve} onChange={(e) => setV({ ...v, improve: e.target.value })} /></F>
      <div className="row between"><Chk v={v.done} set={(x) => setV({ ...v, done: x })}>Review complete</Chk><button className="btn primary noprint" onClick={() => act(() => api('review/' + d.month, 'PUT', v), 'Review saved')}>Save</button></div></div>
  </Card>;
}
