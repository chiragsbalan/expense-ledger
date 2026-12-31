'use client';
import React, { useState } from 'react';
import { AcctSelect, api, Bar, Card, Empty, F, fd, FormModal, Head, ItemSelect, KV, Lines, Link, Load, M, MoneyIn, NumIn, pc, Pill, Seg, Stat, Tabs, useAct, useApp, useData, useEdit, useTab } from './core';
import { addDays, addMonths, monthEnd, monthOf, monthStart, sum } from '../shared/util';
import { optLabel } from '../shared/resources';

export function Plan() {
  const [tab, setTab] = useTab('cashflow');
  return (<>
    <Head title="Planning" sub="Look ahead at cash flow, big purchases and financial independence." />
    <Tabs tabs={[['cashflow', 'Cash flow'], ['afford', 'Can I afford it?'], ['fire', 'FIRE']]} value={tab} onChange={setTab} />
    {tab === 'cashflow' ? <Cashflow /> : tab === 'afford' ? <Afford /> : <Fire />}
  </>);
}

function Cashflow() {
  const [days, setDays] = useState('90'); const q = useData('cashflow?days=' + days);
  return <Load q={q}>{(d) => (<>
    {!d.hasIncome && <div className="note warn">No recurring income is set up, so this forecast only shows money going out. <Link to="/recurring">Add your salary</Link>.</div>}
    {d.low.balance < 0 && <div className="note bad">Your cash could fall to <b><M v={d.low.balance} whole /></b> on {fd(d.low.date)}.</div>}
    <div className="grid g4"><Stat l="Cash now" v={<M v={d.start} whole />} /><Stat l={`In ${days} days`} v={<M v={d.end} whole tone={d.end < 0 ? 'bad' : ''} />} /><Stat l="Lowest point" v={<M v={d.low.balance} whole tone={d.low.balance < 0 ? 'bad' : ''} />} s={fd(d.low.date)} /><Stat l="Everyday spending" v={<M v={d.daily} whole />} s="per day, from recent history" /></div>
    <Card title="Projected cash & bank balance" right={<Seg opts={[['30', '30d'], ['90', '90d'], ['180', '6m'], ['365', '1y']]} value={days} onChange={setDays} />} style={{ marginBottom: 14 }}>
      <Lines h={260} labels={d.series.map((s: any) => fd(s.date, false))} series={[{ name: 'Balance', values: d.series.map((s: any) => s.balance) }]} />
    </Card>
    <Card title="Scheduled" right={<span className="small"><M v={d.inflow} whole tone="good" sign /> · <M v={-d.outflow} whole /></span>}>
      {d.events.length ? <div className="list">{d.events.slice(0, 150).map((e: any, i: number) => <div className="li" key={i}><span className="muted small" style={{ width: 90 }}>{fd(e.date, false)}</span><span className="grow">{e.label}</span><Pill>{e.type}</Pill><M v={e.amount} sign tone={e.amount > 0 ? 'good' : ''} /></div>)}</div> : <Empty>Nothing scheduled in this period.</Empty>}
    </Card>
  </>)}</Load>;
}

function Afford() {
  const { query } = useApp(); const base = useData('planning');
  const [v, setV] = useState<any>({ price: Number(query.get('price')) || null, mode: 'cash', months: 12, rate: 14, down: 0 });
  const [r, setR] = useState<any>(null); const [err, setErr] = useState('');
  const set = (k: string) => (x: any) => setV({ ...v, [k]: x });
  const run = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { setR(await api('affordability', 'POST', { ...v, months: v.mode === 'emi' ? v.months : 0 })); } catch (x: any) { setErr(x.message); } };
  const V: any = { good: ['Comfortably affordable', 'good'], ok: ['Affordable, with trade-offs', 'warn'], bad: ['Probably not right now', 'bad'] };
  return <div className="grid g2">
    <Card title="Purchase"><form className="form" onSubmit={run}>
      <F l="Price" full><MoneyIn v={v.price} set={set('price')} required autoFocus /></F>
      <div className="full"><Seg opts={[['cash', 'Pay in full'], ['emi', 'Pay by EMI']]} value={v.mode} onChange={set('mode')} /></div>
      {v.mode === 'emi' && <><F l="Down payment"><MoneyIn v={v.down} set={set('down')} /></F><F l="Months"><NumIn v={v.months} set={set('months')} /></F><F l="Interest % a year"><NumIn v={v.rate} set={set('rate')} /></F></>}
      <F l="Monthly income" help="Blank uses your average"><MoneyIn v={v.income} set={set('income')} placeholder={base.data ? String(Math.round(base.data.income / 100)) : ''} /></F>
      <F l="Monthly spending" help="Blank uses your average"><MoneyIn v={v.spend} set={set('spend')} placeholder={base.data ? String(Math.round(base.data.avg.spend / 100)) : ''} /></F>
      {err && <div className="err full">{err}</div>}
      <div className="full"><button className="btn primary">Check</button></div>
    </form>
      {base.data && <div style={{ marginTop: 16 }}><KV k="Cash & bank"><M v={base.data.liquid} whole /></KV><KV k="Card dues"><M v={base.data.cardDebt} whole /></KV><KV k="Earmarked for goals"><M v={base.data.earmarked} whole /></KV><KV k="Existing EMIs"><M v={base.data.emi} whole /></KV></div>}
    </Card>
    <Card title="Verdict">{!r ? <Empty>Enter a price to see how it fits.</Empty> : <>
      <div className={'note ' + V[r.verdict][1]}><b style={{ fontSize: 17 }}>{V[r.verdict][0]}</b></div>
      {r.checks.map((c: any, i: number) => <div key={i} className="row nw" style={{ padding: '4px 0', alignItems: 'flex-start' }}><span className={c.ok === 'good' ? 'good' : c.ok === 'ok' ? 'warn' : 'bad'}>{c.ok === 'good' ? '✓' : c.ok === 'ok' ? '!' : '✕'}</span><span>{c.text}</span></div>)}
      <div style={{ marginTop: 12 }}>
        {r.emi > 0 && <><KV k="EMI"><b><M v={r.emi} whole /></b></KV><KV k="Total interest"><M v={r.interest} whole /></KV></>}
        <KV k="Free cash before"><M v={r.free} whole /></KV><KV k="Free cash after"><M v={r.after} whole tone={r.after < 0 ? 'bad' : ''} /></KV><KV k="Monthly surplus"><M v={r.surplus} whole /></KV>
        {r.waitMonths && <KV k="Time to save the shortfall">{r.waitMonths} months</KV>}
      </div></>}
    </Card>
  </div>;
}

export function fireCalc(p: any) {
  const inf = p.inflation / 100, ret = p.ret / 100, post = p.postRet / 100;
  const needToday = Math.max(0, p.annualSpend - (p.pension || 0));
  const targetToday = p.swr > 0 ? needToday / (p.swr / 100) : 0;
  let c = p.corpus, monthly = p.monthly, hit: number | null = c >= targetToday && targetToday > 0 ? p.age : null;
  const rows: { age: number; real: number; target: number }[] = [{ age: p.age, real: c, target: targetToday }];
  let atRetire = p.retireAge <= p.age ? c : 0, runsOut: number | null = null;
  for (let a = p.age + 1; a <= p.lifeAge; a++) {
    const yrs = a - p.age, defl = Math.pow(1 + inf, yrs);
    if (a <= p.retireAge) { c = c * (1 + ret) + monthly * 12 * (1 + ret / 2); monthly *= 1 + p.stepUp / 100; if (a === p.retireAge) atRetire = c; }
    else { c = c * (1 + post) - needToday * defl; if (c < 0 && runsOut === null) runsOut = a; c = Math.max(0, c); }
    if (hit === null && a <= p.retireAge && c / defl >= targetToday) hit = a;
    rows.push({ age: a, real: c / defl, target: targetToday });
  }
  // Earliest age the corpus reaches the target if contributions continue.
  let e = p.corpus, m = p.monthly, earliest: number | null = e >= targetToday ? p.age : null;
  for (let a = p.age + 1; earliest === null && a <= p.lifeAge; a++) { e = e * (1 + ret) + m * 12 * (1 + ret / 2); m *= 1 + p.stepUp / 100; if (e / Math.pow(1 + inf, a - p.age) >= targetToday) earliest = a; }
  const n = Math.max(0, p.retireAge - p.age);
  const realRet = (1 + ret) / (1 + inf) - 1;
  const coast = targetToday / Math.pow(1 + realRet, n);
  const futureTarget = targetToday * Math.pow(1 + inf, n);
  const gap = futureTarget - p.corpus * Math.pow(1 + ret, n);
  const factor = n ? (ret ? ((Math.pow(1 + ret, n) - 1) / ret) * (1 + ret / 2) : n) : 0;
  return { targetToday, futureTarget, rows, atRetireReal: atRetire / Math.pow(1 + inf, n), runsOut, earliest, coast, needed: gap <= 0 ? 0 : factor ? gap / factor / 12 : gap, hit };
}

function Fire() { const q = useData('fire'); return <Load q={q}>{(d) => <FireForm d={d} />}</Load>; }
function FireForm({ d }: { d: any }) {
  const [p, setP] = useState<any>(() => { const o = { ...d.defaults, ...d.saved }; for (const k of ['corpus', 'monthly', 'annualSpend', 'pension']) o[k] = Math.round(o[k] / 100) * 100; return o; }); const { act } = useAct();
  const safe = { ...p, age: Math.min(Math.max(p.age || 18, 15), 100) }; safe.lifeAge = Math.min(Math.max(safe.lifeAge || 90, safe.age + 1), 120); safe.retireAge = Math.max(safe.retireAge || safe.age, safe.age);
  const r = fireCalc(safe);
  const num = (k: string, l: string, help?: string) => <F l={l} help={help}><NumIn v={p[k]} set={(x) => setP({ ...p, [k]: x ?? 0 })} /></F>;
  const mon = (k: string, l: string, help?: string) => <F l={l} help={help}><MoneyIn v={p[k]} set={(x) => setP({ ...p, [k]: x ?? 0 })} /></F>;
  return (<>
    <div className="grid g4">
      <Stat l="FIRE number (today's ₹)" v={<M v={r.targetToday} compact />} s={<>{pc(r.targetToday ? (p.corpus / r.targetToday) * 100 : 0)} there</>} />
      <Stat l="Earliest independence" v={r.targetToday && r.earliest !== null ? `Age ${r.earliest}` : '–'} s={r.earliest !== null && r.targetToday ? `in ${r.earliest - safe.age} years` : 'Not reached on this plan'} />
      <Stat l={`Corpus at ${safe.retireAge}`} v={<M v={r.atRetireReal} compact />} s="in today's rupees" />
      <Stat l="Money lasts" v={!r.targetToday ? '–' : r.runsOut ? <span className="bad">Until {r.runsOut}</span> : <span className="good">Beyond {safe.lifeAge}</span>} />
    </div>
    <div className="grid g2">
      <Card title="Assumptions" right={<><button className="btn sm ghost" onClick={() => { setP(d.defaults); act(() => api('fire', 'PUT', {})); }}>Reset</button><button className="btn sm primary" onClick={() => act(() => api('fire', 'PUT', p), 'Saved')}>Save</button></>}>
        <div className="form">
          {num('age', 'Current age')}{num('retireAge', 'Retirement age')}
          {mon('corpus', 'Invested now', 'Defaults to cash, deposits and investments')}{mon('monthly', 'Investing per month')}
          {mon('annualSpend', 'Yearly spending in retirement', "In today's rupees")}{mon('pension', 'Yearly pension / rent', "In today's rupees")}
          {num('ret', 'Return before retirement %')}{num('postRet', 'Return after retirement %')}
          {num('inflation', 'Inflation %')}{num('swr', 'Safe withdrawal rate %', '3–3.5% is common for India')}
          {num('stepUp', 'Yearly increase in investing %')}{num('lifeAge', 'Plan until age')}
        </div>
      </Card>
      <div className="stack">
        <Card title="Projection in today's rupees"><Lines h={260} labels={r.rows.map((x) => String(x.age))} series={[{ name: 'Corpus', values: r.rows.map((x) => x.real) }, { name: 'FIRE number', color: 'var(--c2)', values: r.rows.map((x) => x.target) }]} /></Card>
        <Card title="Milestones">
          <KV k={`Target at ${safe.retireAge} in future rupees`}><M v={r.futureTarget} compact /></KV>
          <KV k="Flat monthly investing needed"><M v={r.needed} whole /></KV>
          <KV k="Lean FIRE (70% spending)"><M v={r.targetToday * 0.7} compact /></KV>
          <KV k="Fat FIRE (150% spending)"><M v={r.targetToday * 1.5} compact /></KV>
          <KV k={`Coast FIRE (stop investing, retire at ${safe.retireAge})`}><M v={r.coast} compact /> {p.corpus >= r.coast && r.coast > 0 && <Pill t="good">Reached</Pill>}</KV>
        </Card>
      </div>
    </div>
  </>);
}

export function Wishlist() {
  const [tab, setTab] = useTab('wishlist');
  return (<><Head title="Wishlist & Challenges" /><Tabs tabs={[['wishlist', 'Wishlist'], ['challenges', 'Challenges']]} value={tab} onChange={setTab} />{tab === 'wishlist' ? <Wishes /> : <Challenges />}</>);
}
function Wishes() {
  const q = useData('wishlist'); const edit = useEdit(); const { modal, b } = useApp(); const { act } = useAct();
  const add = () => edit('wishlist', undefined, { init: { added_on: b.today }, hide: ['status'] });
  return <Load q={q}>{(rows: any[]) => {
    const open = rows.filter((w) => w.status === 'wanted' || w.status === 'saving');
    return (<>
      <div className="grid g4"><Stat l="On your list" v={<M v={sum(open, (w) => w.price)} whole />} s={`${open.length} items`} /><Stat l="Saved by dropping wishes" v={<M v={sum(rows.filter((w) => w.status === 'dropped'), (w) => w.price)} whole tone="good" />} /></div>
      <Card title="Wishlist" right={<button className="btn sm primary" onClick={add}>Add wish</button>}>
        {!rows.length ? <Empty action={<button className="btn primary" onClick={add}>Add a wish</button>}>Park things you want here and let a cooling-off period pass before buying.</Empty> : <div className="list">{rows.map((w) => {
          const live = w.status === 'wanted' || w.status === 'saving';
          return <div className="li" key={w.id} style={{ flexWrap: 'wrap', opacity: live ? 1 : 0.55 }}>
            <div className="grow" style={{ minWidth: 180, cursor: 'pointer' }} onClick={() => edit('wishlist', w)}>
              <div className="row"><b>{w.name}</b><Pill>P{w.priority}</Pill>{w.status === 'wanted' && (w.wait_left ? <Pill t="warn">Wait {w.wait_left} more days</Pill> : <Pill t="good">Ready to decide</Pill>)}{w.status !== 'wanted' && <Pill t="acc">{optLabel('wishlist', 'status', w.status)}</Pill>}{w.url && <a href={w.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="small">link</a>}</div>
              {w.goal_id && live && <div style={{ maxWidth: 300, marginTop: 6 }}><Bar v={(w.saved / w.price) * 100} /><span className="small muted"><M v={w.saved} whole /> saved</span></div>}
            </div>
            <b><M v={w.price} /></b>
            {live && <div className="row"><Link className="btn sm" to={`/plan?tab=afford&price=${w.price}`}>Afford?</Link>{!w.goal_id && <button className="btn sm" onClick={() => modal(<WishGoal w={w} />)}>Save up</button>}<button className="btn sm" onClick={() => modal(<WishBuy w={w} />)}>Bought</button><button className="btn sm ghost" onClick={() => act(() => api(`r/wishlist/${w.id}`, 'PUT', { status: 'dropped' }), 'Dropped')}>Drop</button></div>}
          </div>;
        })}</div>}
      </Card>
    </>);
  }}</Load>;
}
function WishGoal({ w }: { w: any }) {
  const { b } = useApp(); const [d, setD] = useState(addMonths(b.today, 6)); const [m, setM] = useState<number | null>(Math.ceil(w.price / 600) * 100);
  return <FormModal title={`Save up for ${w.name}`} submit="Create goal" onSubmit={() => api(`wishlist/${w.id}/goal`, 'POST', { target_date: d, monthly: m })}><F l="Target date"><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></F><F l="Monthly saving"><MoneyIn v={m} set={setM} /></F></FormModal>;
}
function WishBuy({ w }: { w: any }) {
  const { b } = useApp(); const [v, setV] = useState<any>({ amount: w.price, item_id: w.item_id, account_id: b.lastAccount || b.accounts[0]?.id });
  return <FormModal title={`Bought ${w.name}`} submit="Record purchase" onSubmit={() => api(`wishlist/${w.id}/buy`, 'POST', v)}>
    {w.wait_left > 0 && w.status === 'wanted' && <div className="note warn full">There are still {w.wait_left} days left in the cooling-off period.</div>}
    <F l="Amount paid"><MoneyIn v={v.amount} set={(x) => setV({ ...v, amount: x })} /></F><F l="Item"><ItemSelect kind="spend" v={v.item_id} set={(x) => setV({ ...v, item_id: x })} required /></F><F l="Account" full><AcctSelect v={v.account_id} set={(x) => setV({ ...v, account_id: x })} /></F>
  </FormModal>;
}

const CS: Record<string, [string, string]> = { active: ['In progress', 'acc'], won: ['Won', 'good'], lost: ['Missed', 'bad'], upcoming: ['Upcoming', ''] };
function Challenges() {
  const q = useData('challenges'); const edit = useEdit(); const { b } = useApp();
  const m = monthOf(b.today);
  const add = (init: any = {}) => edit('challenges', undefined, { init: { start_date: b.today, end_date: addDays(b.today, 29), ...init } });
  const presets: [string, any][] = [['10 no-spend days', { name: '10 no-spend days', kind: 'nospend', target_n: 10, start_date: monthStart(m), end_date: monthEnd(m), category_id: b.categories.find((c: any) => c.kind === 'spend' && !c.essential)?.id }], ['Spending cap', { kind: 'cap' }], ['Savings sprint', { kind: 'save' }]];
  return <Load q={q}>{(rows: any[]) => (<>
    <div className="row" style={{ marginBottom: 14 }}>{presets.map(([l, i]) => <button key={l} className="btn" onClick={() => add(i)}>+ {l}</button>)}<button className="btn primary" onClick={() => add()}>Custom challenge</button></div>
    {!rows.length && <Card><Empty>Set yourself a challenge, like ten no-spend days or a cap on food delivery.</Empty></Card>}
    <div className="grid g3">{rows.map((c) => {
      const isM = c.kind === 'cap' || c.kind === 'save'; const limit = c.kind === 'cap' || c.kind === 'count';
      const p = c.goal ? (c.value / c.goal) * 100 : c.value ? 100 : 0;
      return <div key={c.id} className="card" style={{ cursor: 'pointer' }} onClick={() => edit('challenges', c)}>
        <div className="row between"><h2>{c.name}</h2><Pill t={CS[c.state][1]}>{CS[c.state][0]}</Pill></div>
        <div className="small muted" style={{ margin: '4px 0 10px' }}>{optLabel('challenges', 'kind', c.kind)}{c.grp ? ' · ' + c.grp : ''}{c.category ? ' · ' + c.category : ''}<br />{fd(c.start_date, false)} – {fd(c.end_date)} · day {c.elapsed} of {c.total}</div>
        <div className="b" style={{ marginBottom: 6 }}>{isM ? <><M v={c.value} whole /> of <M v={c.goal} whole /></> : `${c.value} of ${c.goal} ${c.kind === 'nospend' ? 'days' : 'purchases'}`}</div>
        <Bar v={p} tone={c.state === 'lost' ? 'bad' : limit && p > 80 ? 'warn' : c.kind === 'save' ? 'save' : ''} />
        {c.kind === 'nospend' && c.days.length > 0 && <><div className="dots" style={{ marginTop: 10 }}>{c.days.slice(-62).map((d: any) => <i key={d.date} className={d.spent ? 'x' : ''} title={fd(d.date)} />)}</div><div className="small muted" style={{ marginTop: 6 }}>Current streak: {c.streak} days</div></>}
      </div>;
    })}</div>
  </>)}</Load>;
}
