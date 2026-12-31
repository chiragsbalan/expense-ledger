'use client';
import React, { useState } from 'react';
import { api, Attachments, Bar, Card, Empty, F, fd, fm, Head, KV, Link, Load, M, Modal, MoneyIn, MonthNav, pc, Pill, rel, Stat, Tabs, useApp, useData, useEdit, useTab } from './core';
import { amortise, monthOf, sum } from '../shared/util';
import { optLabel } from '../shared/resources';

const useBank = () => { const { b } = useApp(); return b.accounts.find((a: any) => a.type === 'bank' && !a.archived)?.id ?? null; };

export function Credit() {
  const [tab, setTab] = useTab('cards');
  return (<>
    <Head title="Credit & loans" sub="Card bills, EMIs and rewards." />
    <Tabs tabs={[['cards', 'Credit cards'], ['loans', 'Loans'], ['rewards', 'Card rewards']]} value={tab} onChange={setTab} />
    {tab === 'cards' ? <Cards /> : tab === 'loans' ? <Loans /> : <Rewards />}
  </>);
}

function Cards() {
  const q = useData('cards'); const edit = useEdit(); const { openTxn, b } = useApp(); const bank = useBank();
  const add = () => edit('accounts', undefined, { title: 'Add credit card', init: { type: 'credit_card', opening: null, min_due_pct: null, reward_rate: null, point_value: null }, hide: ['type'] });
  return <Load q={q}>{(rows: any[]) => {
    const lim = sum(rows, (c) => c.credit_limit || 0), owed = sum(rows, (c) => c.owed);
    if (!rows.length) return <Card><Empty action={<button className="btn primary" onClick={add}>Add a credit card</button>}>No credit cards yet. Log swipes on the card; on the dashboard, spending counts when you pay the bill (transfer from bank).</Empty></Card>;
    return (<>
      <div className="grid g4"><Stat l="Total owed" v={<M v={owed} whole />} /><Stat l="Due on statements" v={<M v={sum(rows, (c) => c.remaining || 0)} whole />} /><Stat l="Utilisation" v={lim ? pc((owed / lim) * 100) : '–'} s={<>of <M v={lim} whole /></>} /></div>
      <div className="row end" style={{ marginBottom: 10 }}><button className="btn" onClick={add}>Add card</button></div>
      <div className="grid g3">{rows.map((c) => (
        <Card key={c.id} title={c.name} right={<button className="btn sm ghost" onClick={() => edit('accounts', c)}>Edit</button>}>
          <div style={{ fontSize: 22, fontWeight: 650 }}><M v={c.owed} cur={c.currency} /></div>
          {c.credit_limit ? <><div style={{ margin: '6px 0' }}><Bar v={c.utilisation} tone={c.utilisation > 70 ? 'bad' : c.utilisation > 30 ? 'warn' : ''} /></div><div className="small muted" style={{ marginBottom: 8 }}>{pc(c.utilisation)} used · <M v={c.available} cur={c.currency} whole /> available</div></> : null}
          {c.statement_date ? <>
            <KV k={`Statement ${fd(c.statement_date, false)}`}><M v={c.billed} cur={c.currency} /></KV>
            <KV k="Paid since"><M v={c.paid} cur={c.currency} /></KV>
            <KV k="Remaining due"><b><M v={c.remaining} cur={c.currency} /></b></KV>
            {c.remaining > 0 && <><KV k="Minimum due"><M v={c.min_due} cur={c.currency} /></KV><KV k="Due"><Pill t={c.days_left < 0 ? 'bad' : c.days_left <= 5 ? 'warn' : ''}>{fd(c.due_date, false)} · {rel(c.due_date, b.today)}</Pill></KV></>}
            <KV k="Unbilled"><M v={c.unbilled} cur={c.currency} /></KV>
            <KV k="Next statement">{fd(c.next_statement, false)}</KV>
          </> : <p className="small muted">Add statement and due days to track bills.</p>}
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn primary sm" disabled={!c.owed} onClick={() => openTxn({ kind: 'transfer', title: `Pay ${c.name}`, account_id: bank, to_account_id: c.id, amount: c.remaining || c.owed })}>Pay bill</button>
            <button className="btn sm" onClick={() => openTxn({ account_id: c.id })}>Add spend</button>
            <Link className="btn sm ghost" to={`/transactions?account=${c.id}`}>History</Link>
          </div>
        </Card>))}</div>
    </>);
  }}</Load>;
}

function Loans() {
  const q = useData('loans'); const edit = useEdit(); const { openTxn, modal, b } = useApp(); const bank = useBank();
  const add = () => edit('loans', undefined, { init: { start_date: b.today, pay_from: bank, schedule: 'confirm' }, extra: (v, set) => <>
    <F l="Outstanding today" help="For an existing loan. Blank means the full amount."><MoneyIn v={v.outstanding} set={(x) => set('outstanding', x)} /></F>
    <F l="Monthly EMI entry"><select value={v.schedule || ''} onChange={(e) => set('schedule', e.target.value || null)}><option value="confirm">Ask me to confirm</option><option value="auto">Post automatically</option><option value="">Don't schedule</option></select></F>
  </> });
  return <Load q={q}>{(rows: any[]) => {
    const open = rows.filter((l) => !l.closed);
    if (!rows.length) return <Card><Empty action={<button className="btn primary" onClick={add}>Add a loan</button>}>No loans. When you pay an EMI, interest counts as spending and principal reduces the loan.</Empty></Card>;
    return (<>
      <div className="grid g4"><Stat l="Outstanding" v={<M v={sum(open, (l) => l.outstanding)} whole />} /><Stat l="Monthly EMIs" v={<M v={sum(open.filter((l) => l.outstanding), (l) => l.emi)} whole />} /><Stat l="Interest still to pay" v={<M v={sum(open, (l) => l.interest_left)} whole />} /></div>
      <div className="row end" style={{ marginBottom: 10 }}><button className="btn" onClick={add}>Add loan</button></div>
      <div className="grid g3">{rows.map((l) => (
        <Card key={l.id} title={l.name} right={l.closed ? <Pill>Closed</Pill> : <Pill>{optLabel('loans', 'kind', l.kind)}</Pill>}>
          <div style={{ fontSize: 22, fontWeight: 650 }}><M v={l.outstanding} whole /></div>
          <div style={{ margin: '6px 0' }}><Bar v={100 - (l.outstanding / l.principal) * 100} /></div>
          <div className="small muted" style={{ marginBottom: 8 }}>{pc(100 - (l.outstanding / l.principal) * 100)} repaid of <M v={l.principal} compact />{l.lender ? ' · ' + l.lender : ''}</div>
          <KV k="EMI"><M v={l.emi} /> at {l.rate}%</KV>
          {!l.closed && l.outstanding > 0 && <><KV k="Next EMI">{fd(l.next_date)}{l.scheduled ? ' ↻' : ''}</KV><KV k="Paid off by">{l.payoff ? `${fm(l.payoff)} (${l.months_left} EMIs)` : <span className="bad">EMI too low</span>}</KV></>}
          <KV k="Interest paid here"><M v={l.interest_paid} whole /></KV>
          <div className="row" style={{ marginTop: 12 }}>
            {!l.closed && <button className="btn primary sm" onClick={() => openTxn({ kind: 'emi', title: `Pay ${l.name} EMI`, loan_id: l.id, account_id: l.pay_from || bank, amount: Math.min(l.emi, l.outstanding + l.next_interest) || l.emi })}>Pay EMI</button>}
            {!l.closed && <button className="btn sm" onClick={() => openTxn({ kind: 'emi', title: `Prepay ${l.name}`, loan_id: l.id, account_id: l.pay_from || bank, interest: 0, note: 'Prepayment' })}>Prepay</button>}
            <button className="btn sm" onClick={() => modal(<LoanDetail id={l.id} />)}>Schedule</button>
            <button className="btn sm ghost" onClick={() => edit('loans', l)}>Edit</button>
          </div>
        </Card>))}</div>
    </>);
  }}</Load>;
}
function LoanDetail({ id }: { id: number }) {
  const { modal } = useApp(); const q = useData(`loans/${id}`);
  const [pre, setPre] = useState<number | null>(null); const [extra, setExtra] = useState<number | null>(null);
  return <Modal title="Repayment schedule" wide onClose={() => modal(null)}><Load q={q}>{({ loan, schedule }) => {
    const alt = pre || extra ? amortise(Math.max(0, loan.outstanding - (pre || 0)), loan.rate, loan.emi + (extra || 0), loan.next_date) : null;
    const rows = alt || schedule;
    return (<>
      <div className="form" style={{ marginBottom: 12 }}><F l="What if I prepay now"><MoneyIn v={pre} set={setPre} /></F><F l="What if I add to each EMI"><MoneyIn v={extra} set={setExtra} /></F></div>
      {alt && <div className="note good">Saves <b><M v={loan.interest_left - sum(alt, (r) => r.interest)} whole /></b> in interest and finishes {schedule.length - alt.length} months sooner.</div>}
      <div className="tw" style={{ maxHeight: 380, overflowY: 'auto' }}><table><thead><tr><th>#</th><th>Date</th><th className="n">EMI</th><th className="n">Interest</th><th className="n">Principal</th><th className="n">Balance</th></tr></thead>
        <tbody>{rows.map((r: any) => <tr key={r.n}><td>{r.n}</td><td>{fd(r.date)}</td><td className="n"><M v={r.emi} whole /></td><td className="n"><M v={r.interest} whole /></td><td className="n"><M v={r.principal} whole /></td><td className="n"><M v={r.balance} whole /></td></tr>)}</tbody></table></div>
      <div style={{ marginTop: 14 }}><Attachments owner="loans" id={id} /></div>
    </>);
  }}</Load></Modal>;
}

function Rewards() {
  const { b } = useApp(); const [m, setM] = useState(monthOf(b.today)); const q = useData('rewards?month=' + m); const edit = useEdit();
  return <Load q={q}>{(d) => !d.cards.length ? <Card><Empty>Add a credit card with a reward rate to track rewards.</Empty></Card> : (<>
    <div className="row between" style={{ marginBottom: 12 }}><span className="muted">Estimated from your card spending and reward rules.</span><MonthNav m={m} set={setM} /></div>
    <div className="grid g2">{d.cards.map((c: any) => (
      <Card key={c.id} title={c.name} right={<button className="btn sm ghost" onClick={() => edit('accounts', b.accounts.find((a: any) => a.id === c.id), { title: 'Reward settings', only: ['reward_rate', 'point_value', 'annual_fee', 'fee_waiver', 'anniversary'] })}>Settings</button>}>
        <KV k="Base rate">{c.base_rate}%</KV><KV k={`Earned in ${fm(m)}`}><M v={c.month_earned} whole /> on <M v={c.month_spend} whole /></KV>
        <KV k="Available"><b><M v={c.balance} whole /></b>{c.point_value !== 1 && ` (${c.points.toLocaleString('en-IN')} pts)`}</KV>
        {c.fee_waiver > 0 && <div style={{ margin: '10px 0' }}><div className="small">Fee waiver: <M v={c.year_spend} whole /> of <M v={c.fee_waiver} whole /> by {fd(c.year_end)}</div><Bar v={(c.year_spend / c.fee_waiver) * 100} />{c.annual_fee > 0 && <div className="small muted">Saves <M v={c.annual_fee} /></div>}</div>}
        <h3 style={{ marginTop: 12 }}>Rules</h3>
        {c.rules.map((r: any) => <div key={r.id} className="kv" style={{ cursor: 'pointer' }} onClick={() => edit('reward_rules', r)}><span>{[r.grp, r.payee && `“${r.payee}”`].filter(Boolean).join(' + ') || 'Everything'}</span><span>{r.rate}%{r.monthly_cap ? <> up to <M v={r.monthly_cap} />/mo</> : ''}</span></div>)}
        {c.redemptions.slice(0, 3).map((r: any) => <div key={r.id} className="kv" style={{ cursor: 'pointer' }} onClick={() => edit('redemptions', r)}><span>Redeemed {fd(r.date)} {r.notes}</span><M v={-r.value} /></div>)}
        <div className="row" style={{ marginTop: 10 }}><button className="btn sm" onClick={() => edit('reward_rules', undefined, { init: { account_id: c.id } })}>Add rule</button><button className="btn sm" onClick={() => edit('redemptions', undefined, { init: { account_id: c.id, date: b.today } })}>Redeem</button></div>
      </Card>))}</div>
    {d.best.length > 0 && <Card title="Best card for your usual spending"><div className="tw"><table><thead><tr><th>Group</th><th>Card</th><th className="n">Rate</th><th className="n">Typical monthly</th><th className="n">Reward / yr</th></tr></thead><tbody>{d.best.map((x: any) => <tr key={x.group}><td>{x.group}</td><td>{x.card}</td><td className="n">{x.rate}%</td><td className="n"><M v={x.monthly} whole /></td><td className="n"><M v={(x.monthly * 12 * x.rate) / 100} whole /></td></tr>)}</tbody></table></div></Card>}
  </>)}</Load>;
}

const DK: Record<string, string> = { shared: 'Shared', reimbursement: 'Reimbursement', loan: 'Loan' };
export function People() {
  const q = useData('people'); const edit = useEdit(); const { openTxn, modal, b } = useApp();
  const [tab, setTab] = useTab('balances');
  const settle = (p: any) => {
    const kinds = ['shared', 'reimbursement', 'loan'].filter((k) => p[k]).sort((x, y) => Math.abs(p[y]) - Math.abs(p[x]));
    const k = kinds[0] || 'shared'; const amt = kinds.length > 1 ? p[k] : p.balance;
    openTxn({ kind: 'person', title: `Settle up with ${p.name}`, person_id: p.id, direction: amt > 0 ? 'in' : 'out', due_kind: k, amount: Math.abs(amt) || null, note: 'Settlement' });
  };
  const employer = b.people.find((p: any) => p.kind === 'employer' && !p.archived);
  return (<>
    <Head title="People" sub="Lending, shared costs and reimbursements. Only your own share counts as spending.">
      <button className="btn" onClick={() => edit('people')}>Add person</button>
      <button className="btn" onClick={() => openTxn({ kind: 'person', title: 'Lend or borrow', direction: 'out', due_kind: 'loan' })}>Lend / borrow</button>
      <button className="btn" onClick={() => openTxn({ title: 'Reimbursable expense', more: true, shares: [{ person_id: employer?.id ?? null, amount: null, kind: 'reimbursement' }] })}>Work expense</button>
      <button className="btn primary" onClick={() => openTxn({ title: 'Shared expense', more: true, shares: [{ person_id: null, amount: null, kind: 'shared' }] })}>Shared expense</button>
    </Head>
    <Tabs tabs={[['balances', 'Balances'], ['reimb', 'Reimbursements'], ['history', 'History']]} value={tab} onChange={setTab} />
    <Load q={q}>{(d) => {
      const reimb = d.open.filter((o: any) => o.kind === 'reimbursement' && o.open > 0);
      const Entry = ({ o }: { o: any }) => <div className="li"><div className="grow"><div className="b">{o.payee || o.what} <span className="muted" style={{ fontWeight: 400 }}>· {o.person}</span></div><div className="small muted">{fd(o.date)} · {o.age} days{o.due_date && <> · <span className={o.due_date < b.today ? 'bad' : ''}>due {rel(o.due_date, b.today)}</span></>}{o.note ? ' · ' + o.note : ''}</div></div><Pill>{DK[o.kind]}</Pill><b><M v={o.open} tone sign /></b><button className="btn sm" onClick={() => openTxn({ kind: 'person', title: `Settle with ${o.person}`, person_id: o.person_id, direction: o.open > 0 ? 'in' : 'out', due_kind: o.kind, amount: Math.abs(o.open), note: 'Settlement' })}>{o.open > 0 ? 'Received' : 'Paid'}</button></div>;
      return (<>
        <div className="grid g4"><Stat l="Owed to you" v={<M v={d.owedToMe} tone="good" />} /><Stat l="You owe" v={<M v={d.iOwe} tone="bad" />} /><Stat l="Pending reimbursements" v={<M v={sum<any>(reimb, (o) => o.open)} />} /></div>
        {tab === 'balances' && <div className="stack">
          <Card title="Balances">{!d.rows.length ? <Empty action={<button className="btn primary" onClick={() => edit('people')}>Add a person</button>}>Add friends, family or your employer.</Empty> : <div className="list">{d.rows.map((p: any) => (
            <div className="li" key={p.id} style={{ opacity: p.archived ? 0.5 : 1 }}>
              <div className="ico">{p.name[0]?.toUpperCase()}</div>
              <div className="grow" style={{ cursor: 'pointer' }} onClick={() => edit('people', p)}><div className="b">{p.name}</div><div className="small muted">{optLabel('people', 'kind', p.kind)}{['shared', 'reimbursement', 'loan'].filter((k) => p[k]).map((k) => <span key={k}> · {DK[k]} <M v={p[k]} sign /></span>)}</div></div>
              <div className="right">{p.balance ? <><b><M v={Math.abs(p.balance)} tone={p.balance > 0 ? 'good' : 'bad'} /></b><div className="small muted">{p.balance > 0 ? 'owes you' : 'you owe'}</div></> : <span className="muted small">Settled</span>}</div>
              {p.balance !== 0 && <button className="btn sm" onClick={() => settle(p)}>Settle</button>}
              <Link className="btn sm ghost hide-m" to={`/transactions?person=${p.id}`}>History</Link>
            </div>))}</div>}</Card>
          {d.open.length > 0 && <Card title="Open items"><div className="list">{d.open.map((o: any) => <Entry key={o.id} o={o} />)}</div></Card>}
        </div>}
        {tab === 'reimb' && <Card>{reimb.length ? <div className="list">{reimb.map((o: any) => <Entry key={o.id} o={o} />)}</div> : <Empty>No reimbursements pending. Add your employer as a person to track work expenses.</Empty>}</Card>}
        {tab === 'history' && <Card>{d.history.length ? <div className="list">{d.history.map((o: any) => <div key={o.id} className="li click" onClick={async () => { modal(null); openTxn({ edit: await api('txns/' + o.txn_id) }); }}><div className="grow"><div>{o.person} · {o.payee || o.what}</div><div className="small muted">{fd(o.date)} · {DK[o.kind]}</div></div><M v={o.delta} sign tone /></div>)}</div> : <Empty>No history yet.</Empty>}</Card>}
      </>);
    }}</Load>
  </>);
}
