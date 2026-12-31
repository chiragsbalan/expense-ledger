'use client';
import React, { useEffect, useState } from 'react';
import { api, Attachments, Card, Donut, Empty, F, fd, fm, FieldIn, FormModal, Head, HBars, KV, Lines, Load, M, Modal, MoneyIn, NumIn, pc, Pill, rel, Stat, Tabs, useAct, useApp, useData, useEdit, useTab } from './core';
import { PER_YEAR, sum } from '../shared/util';
import { suggestHoldingItem } from '../shared/holdings';
import { isHoldingMf, optLabel, RESOURCES } from '../shared/resources';

export function Wealth() {
  const [tab, setTab] = useTab('networth');
  const { act, busy } = useAct();
  return (<>
    <Head title="Wealth" sub="Net worth, investments, assets and currencies."><button className="btn" disabled={busy} onClick={() => act(() => api('prices/refresh', 'POST', {}), (r: any) => { const p: string[] = []; if (r.funds) p.push(`${r.funds} funds`); if (r.stocks) p.push(`${r.stocks} stocks`); if (r.rates) p.push(`${r.rates} FX rates`); return (p.length ? 'Updated ' + p.join(', ') : 'Refreshed') + (r.stockErrors?.length ? ` · ${r.stockErrors.length} symbols missed` : ''); })}>{busy ? 'Refreshing…' : 'Refresh market prices'}</button></Head>
    <Tabs tabs={[['networth', 'Net worth'], ['investments', 'Investments'], ['assets', 'Assets'], ['fx', 'Currencies']]} value={tab} onChange={setTab} />
    {tab === 'networth' ? <NetWorth /> : tab === 'investments' ? <Investments /> : tab === 'assets' ? <Assets /> : <Fx />}
  </>);
}

function NetWorth() {
  const q = useData('networth');
  return <Load q={q}>{(d) => {
    const prev = d.history[d.history.length - 2];
    const cur = Object.entries<number>(d.byCurrency).filter(([, v]) => v);
    return (<>
      <div className="grid g4"><Stat l="Net worth" v={<M v={d.net} whole />} s={prev ? <><M v={d.net - prev.net} sign tone whole /> since {fm(prev.month)}</> : 'History builds up monthly'} /><Stat l="Assets" v={<M v={d.assets} whole tone="good" />} /><Stat l="Liabilities" v={<M v={d.liabilities} whole tone="bad" />} /></div>
      <div className="grid g2">
        <Card title="What you own"><Donut label="Assets" data={d.breakdown.assets.map((a: any) => ({ k: a.label, v: a.v }))} /></Card>
        <Card title="What you owe">{d.breakdown.liabilities.length ? <HBars data={d.breakdown.liabilities.map((a: any) => ({ k: a.label, v: a.v }))} /> : <Empty>No liabilities.</Empty>}
          {cur.length > 1 && <><h3 style={{ marginTop: 18 }}>By currency (in ₹)</h3>{cur.map(([c, v]) => <KV key={c} k={c}><M v={v} whole /></KV>)}</>}</Card>
      </div>
      <Card title="Over time">{d.history.length > 1 ? <Lines labels={d.history.map((h: any) => fm(h.month))} series={[{ name: 'Net worth', values: d.history.map((h: any) => h.net) }, { name: 'Assets', color: 'var(--c3)', values: d.history.map((h: any) => h.assets) }, { name: 'Liabilities', color: 'var(--c2)', values: d.history.map((h: any) => h.liabilities) }]} /> : <Empty>A snapshot is saved each month. The chart appears once there are two.</Empty>}</Card>
    </>);
  }}</Load>;
}

const SEC_CLASS = new Set(['stock', 'etf', 'foreign', 'bonds', 'gold']);

function HoldingLookup({ assetClass, set, releaseItemAuto }: { assetClass: string; set: (k: string, x: any) => void; releaseItemAuto?: () => void }) {
  const { b } = useApp();
  const mode = isHoldingMf(assetClass) ? 'fund' : SEC_CLASS.has(assetClass) ? 'security' : null;
  const [q, setQ] = useState(''); const [res, setRes] = useState<any[]>([]); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const apply = (patch: Record<string, any>) => { releaseItemAuto?.(); for (const [k, val] of Object.entries(patch)) set(k, val); };
  useEffect(() => {
    if (!mode) { setRes([]); setErr(''); return; }
    const min = mode === 'fund' ? 3 : 2;
    if (q.trim().length < min) { setRes([]); setErr(''); return; }
    const h = setTimeout(() => {
      const path = mode === 'fund' ? 'funds?q=' + encodeURIComponent(q) : 'securities?q=' + encodeURIComponent(q);
      api(path).then((r: any) => {
        if (mode === 'security' && r.enabled === false) { setRes([]); setErr('Stock search needs the stock API service (see README).'); return; }
        const list = mode === 'fund' ? r : r.results || [];
        setRes(list); setErr(list.length ? '' : mode === 'fund' ? 'No funds found' : 'No securities found');
      }).catch((e) => setErr(e.message));
    }, 350);
    return () => clearTimeout(h);
  }, [q, mode]);
  if (!mode) return null;
  const label = mode === 'fund' ? 'Find a mutual fund (optional)' : 'Find a security (optional)';
  const ph = ({ stock: 'e.g. reliance, infosys', etf: 'e.g. nifty bees, gold etf', foreign: 'e.g. VTI, AAPL', bonds: 'e.g. gilt etf, sdl', gold: 'e.g. gold etf, sovereign gold' } as Record<string, string>)[assetClass]
    || (mode === 'fund' ? 'e.g. parag parikh flexi direct' : 'e.g. company name or symbol');
  const pickFund = (f: any) => {
    apply({ name: f.name, amfi_code: f.code, symbol: null, price: f.nav, price_date: f.date, asset_class: 'mf', currency: 'INR' });
    setQ(''); setRes([]);
  };
  const pickSec = async (s: any) => {
    setBusy(true); setErr('');
    try {
      const qt = await api('securities/quote?symbol=' + encodeURIComponent(s.symbol));
      apply({
        name: qt.name || s.name,
        symbol: qt.symbol || s.symbol,
        amfi_code: null,
        price: qt.price,
        price_date: b.today,
        currency: assetClass === 'foreign' ? 'USD' : 'INR',
      });
      setQ(''); setRes([]);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return <div className="full f"><span>{label}</span><input value={q} disabled={busy} placeholder={ph} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
    {err && <small>{err}</small>}
    {res.length > 0 && <div className="box list" style={{ maxHeight: 180, overflowY: 'auto', padding: '4px 10px' }}>{res.map((row: any) => {
      const key = mode === 'fund' ? row.code : row.symbol;
      const sub = mode === 'fund' ? row.nav : row.symbol;
      return <div key={key} className="li click small" style={{ padding: '5px 0' }} onClick={() => (mode === 'fund' ? pickFund(row) : pickSec(row))}><span className="grow">{row.name}</span><span className="muted">{sub}</span></div>;
    })}</div>}
  </div>;
}

const holdingAssetField = RESOURCES.holdings.fields.find((f) => f.name === 'asset_class')!;

function Investments() {
  const q = useData('portfolio'); const edit = useEdit(); const { modal, b } = useApp();
  const add = () => edit('holdings', undefined, { hide: ['asset_class'], before: (v, set, h) => (<>
    <FieldIn f={holdingAssetField} res="holdings" v={v.asset_class} set={(x) => set('asset_class', x)} all={v} />
    <HoldingLookup assetClass={v.asset_class} set={set} releaseItemAuto={h?.releaseItemAuto} />
  </>), extra: (v, set) => <>
    <div className="full small muted">Already own some? Enter your existing units below. For an FD or PPF, use 1 unit and the balance as the price.</div>
    <F l="Units held"><NumIn v={v.units} set={(x) => set('units', x)} /></F>
    <F l="Total cost"><MoneyIn v={v.cost} set={(x) => set('cost', x)} /></F>
    <F l="Bought on"><input type="date" value={v.bought_on || b.today} onChange={(e) => set('bought_on', e.target.value)} /></F>
  </> });
  return <Load q={q}>{(d) => {
    const rows = d.rows.filter((h: any) => !h.archived || h.units > 0);
    if (!d.rows.length) return <Card><Empty action={<button className="btn primary" onClick={add}>Add a holding</button>}>Track mutual funds, stocks, deposits and more. Mutual fund prices update daily from AMFI.</Empty></Card>;
    return (<>
        <div className="grid g4">
          <Stat l="Current value" v={<M v={d.value} whole />} />
          <Stat l="Invested" v={<M v={d.cost} whole />} />
          <Stat l="Day P&L" v={d.dayPnl == null ? '–' : <M v={d.dayPnl} whole sign tone />} s={d.dayRef ? `vs end of ${fd(d.dayRef, false)}` : d.stockApi ? 'After nightly snapshot' : 'Set INDIAN_STOCK_API_URL for stocks'} />
          <Stat l="Total gain" v={<M v={d.value - d.cost} whole sign tone />} s={d.cost ? pc(((d.value - d.cost) / d.cost) * 100, 1) : ''} />
        </div>
        <Card title="Portfolio value" right={<span className="small muted">XIRR {pc(d.xirr, 1)} · realised <M v={d.realised} whole sign /></span>} style={{ marginBottom: 14 }}>{d.snaps?.length > 1 ? <Lines h={160} labels={d.snaps.map((s: any) => fd(s.date, false))} series={[{ name: 'Value', values: d.snaps.map((s: any) => s.value) }]} /> : <Empty>Add holdings and use Refresh market prices (or wait for the nightly job) to build daily history.</Empty>}</Card>
      <Card title="Holdings" right={<button className="btn sm primary" onClick={add}>Add holding</button>} style={{ marginBottom: 14 }}>
        <div className="tw"><table><thead><tr><th>Holding</th><th className="n hide-m">Units</th><th className="n hide-m">Price</th><th className="n hide-m">Invested</th><th className="n">Value</th><th className="n">Gain</th><th className="n hide-m">XIRR</th></tr></thead>
          <tbody>{rows.map((h: any) => <tr key={h.id} className="click" onClick={() => modal(<Holding h={h} />)}><td><div className="b">{h.name}</div><div className="small muted">{optLabel('holdings', 'asset_class', h.asset_class)}{h.price_date ? ` · ${fd(h.price_date)}` : ''}</div></td>
            <td className="n hide-m">{+h.units.toFixed(3)}</td><td className="n hide-m">{h.price ? h.price.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '–'}</td><td className="n hide-m"><M v={h.cost} cur={h.currency} whole /></td><td className="n"><M v={h.value} cur={h.currency} whole /></td>
            <td className="n"><M v={h.gain} cur={h.currency} whole sign tone /><div className="small muted">{h.cost ? pc((h.gain / h.cost) * 100, 1) : ''}</div></td><td className="n hide-m">{pc(h.xirr, 1)}</td></tr>)}</tbody></table></div>
      </Card>
      <Card title="Allocation"><Donut data={Object.entries<number>(d.byClass).map(([k, v]) => ({ k: optLabel('holdings', 'asset_class', k), v }))} /></Card>
    </>);
  }}</Load>;
}

function Holding({ h }: { h: any }) {
  const { modal, openTxn, b } = useApp(); const edit = useEdit(); const { act } = useAct();
  const hist = useData(`history/holding/${h.id}`);
  const defItem = h.item_id || suggestHoldingItem(h, b.items) || b.items.find((i: any) => i.name === 'Mutual funds')?.id || b.items.find((i: any) => i.name === 'Other')?.id;
  return <Modal title={h.name} wide onClose={() => modal(null)}>
    <div className="grid g2" style={{ gap: '0 24px' }}><div><KV k="Units">{+h.units.toFixed(4)}</KV><KV k="Average cost"><M v={h.units ? Math.round(h.cost / h.units) : 0} cur={h.currency} /></KV><KV k="Invested"><M v={h.cost} cur={h.currency} /></KV></div>
      <div><KV k="Value"><b><M v={h.value} cur={h.currency} /></b></KV><KV k="Unrealised"><M v={h.gain} cur={h.currency} sign tone /></KV></div></div>
    {hist.data?.length > 1 && <Lines h={140} zero={false} labels={hist.data.map((x: any) => fd(x.date, false))} series={[{ name: 'Price', values: hist.data.map((x: any) => Math.round(x.value * 100)) }]} />}
    <div className="row" style={{ margin: '14px 0' }}>
      <button className="btn primary" onClick={() => openTxn({ kind: 'expense', title: `Buy ${h.name}`, item_id: defItem, holding_id: h.id, payee: h.name })}>Buy</button>
      <button className="btn" disabled={!h.units} onClick={() => openTxn({ kind: 'sell', title: `Sell ${h.name}`, holding_id: h.id })}>Sell</button>
      <button className="btn" onClick={() => modal(<PriceForm h={h} />)}>Update price</button>
      <button className="btn" onClick={() => modal(<TradeForm h={h} />)}>Add past trade</button>
      <button className="btn" onClick={() => modal(<UnitsForm h={h} />)}>Adjust units</button>
      <button className="btn" onClick={() => edit('holdings', h)}>Edit</button>
    </div>
    {h.lots.length > 0 && <><h3>Open lots</h3><div className="tw"><table><thead><tr><th>Bought</th><th className="n">Units</th><th className="n">Cost</th><th className="n">Gain</th></tr></thead><tbody>{h.lots.map((l: any, i: number) => <tr key={i}><td>{fd(l.date)}</td><td className="n">{+l.units.toFixed(3)}</td><td className="n"><M v={l.cost} cur={h.currency} whole /></td><td className="n"><M v={Math.round(l.units * h.price * 100 - l.cost)} cur={h.currency} whole sign tone /></td></tr>)}</tbody></table></div></>}
    <details><summary>All trades ({h.trades.length})</summary><div className="list">{h.trades.map((t: any) => <div className="li" key={t.id}><span className="grow">{fd(t.date)} · {t.kind === 'buy' ? 'Bought' : 'Sold'} {+t.units.toFixed(3)}</span><M v={t.amount} cur={h.currency} />
      {t.txn_id ? <button className="btn sm ghost" onClick={async () => openTxn({ edit: await api('txns/' + t.txn_id) })}>View</button> : <button className="btn sm ghost danger" onClick={() => confirm('Delete this trade?') && act(() => api('trades/' + t.id, 'DELETE'), 'Deleted').then(() => modal(null))}>Delete</button>}</div>)}</div></details>
  </Modal>;
}
function PriceForm({ h }: { h: any }) {
  const [p, setP] = useState<number | null>(h.price); const { b } = useApp();
  return <FormModal title="Update price" onSubmit={() => api(`r/holdings/${h.id}`, 'PUT', { price: p, price_date: b.today })}><F l={`Price per unit (${h.currency})`} full><NumIn v={p} set={setP} autoFocus required /></F></FormModal>;
}
function TradeForm({ h }: { h: any }) {
  const { b } = useApp(); const [t, setT] = useState<any>({ kind: 'buy', date: b.today });
  return <FormModal title="Add past trade" onSubmit={() => api(`holdings/${h.id}/trades`, 'POST', t)}>
    <div className="full small muted">Records history for this holding without touching any account or monthly totals.</div>
    <F l="Type"><select value={t.kind} onChange={(e) => setT({ ...t, kind: e.target.value })}><option value="buy">Buy</option><option value="sell">Sell</option></select></F>
    <F l="Date"><input type="date" value={t.date} onChange={(e) => setT({ ...t, date: e.target.value })} /></F>
    <F l="Units"><NumIn v={t.units} set={(x) => setT({ ...t, units: x })} required /></F><F l="Total amount"><MoneyIn v={t.amount} set={(x) => setT({ ...t, amount: x })} required /></F>
  </FormModal>;
}
function UnitsForm({ h }: { h: any }) {
  const { b } = useApp(); const [units, setUnits] = useState<number | null>(h.units); const [date, setDate] = useState(b.today);
  return <FormModal title="Adjust units" onSubmit={() => api(`holdings/${h.id}/units`, 'POST', { units_after: units, date })}>
    <div className="full small muted">Use after a stock split, bonus shares, or merger when cash did not move—e.g. 10 shares become 20 after a 2:1 split, enter <b>20</b> as the new total. This adds a zero-cost buy or sell so FIFO lots stay consistent.</div>
    <F l="Effective date"><input type="date" value={date} required onChange={(e) => setDate(e.target.value)} /></F>
    <F l="Total units after adjustment"><NumIn v={units} set={setUnits} required /></F>
    <p className="full small muted" style={{ margin: 0 }}>Currently held: <b>{+h.units.toFixed(4)}</b></p>
  </FormModal>;
}

function Assets() {
  const q = useData('assets'); const edit = useEdit(); const { b } = useApp();
  const add = () => edit('assets', undefined, { init: { valued_on: b.today } });
  return <Load q={q}>{(rows: any[]) => !rows.length ? <Card><Empty action={<button className="btn primary" onClick={add}>Add an asset</button>}>Track property, vehicles, jewellery and deposits.</Empty></Card> : (<>
    <Card title={<>Total <M v={sum(rows, (a) => a.current_base)} whole /></>} right={<button className="btn sm primary" onClick={add}>Add asset</button>}>
      <div className="list">{rows.map((a) => <div className="li click" key={a.id} onClick={() => edit('assets', a, { after: a.history.length > 1 && <><h3>Valuations</h3>{a.history.map((x: any, i: number) => <KV key={i} k={fd(x.date)}><M v={x.value} cur={a.currency} /></KV>)}</> })}>
        <div className="grow"><div className="b">{a.name} {!a.in_networth && <Pill>Excluded</Pill>}</div><div className="small muted">{optLabel('assets', 'kind', a.kind)} · valued {fd(a.valued_on)}{a.growth ? ` · ${a.growth > 0 ? '+' : ''}${a.growth}%/yr` : ''}</div></div>
        <div className="right"><b><M v={a.current} cur={a.currency} whole /></b>{a.cost ? <div className="small"><M v={a.current - a.cost} cur={a.currency} whole sign tone /></div> : null}</div></div>)}</div>
    </Card></>)}</Load>;
}

function Fx() {
  const { b, toast } = useApp(); const edit = useEdit();
  const add = () => edit('fx_rates', undefined, { extra: (v, set) => <div className="full"><button type="button" className="btn sm" disabled={(v.code || '').length !== 3} onClick={async () => { try { set('rate', (await api('fx/' + v.code)).rate); } catch (e: any) { toast(e.message, { err: true }); } }}>Fetch today's rate</button></div> });
  return <Card title="Exchange rates" right={<button className="btn sm primary" onClick={add}>Add currency</button>}>
    <p className="small muted">Everything is reported in rupees. Each foreign transaction keeps the rate from the day it was recorded; balances use the latest rate.</p>
    {!b.fx_rates.length ? <Empty>Only INR is in use.</Empty> : <div className="list">{b.fx_rates.map((r: any) => <div className="li click" key={r.id} onClick={() => edit('fx_rates', r)}><b className="grow">{r.code}</b>{r.auto && <Pill t="acc">Auto</Pill>}<span>1 {r.code} = ₹{r.rate}</span><span className="small muted hide-m">{fd(r.updated)}</span></div>)}</div>}
  </Card>;
}

export function Insurance() {
  const q = useData('r/policies'); const edit = useEdit(); const { b, modal, openTxn } = useApp();
  return (<>
    <Head title="Insurance" sub="Policies, cover and renewals."><button className="btn primary" onClick={() => edit('policies')}>Add policy</button></Head>
    <Load q={q}>{(rows: any[]) => {
      const live = rows.filter((p) => p.status === 'active');
      const cover = (k: string[]) => sum(live.filter((p) => k.includes(p.kind)), (p) => p.cover || 0);
      if (!rows.length) return <Card><Empty action={<button className="btn primary" onClick={() => edit('policies')}>Add a policy</button>}>No policies yet.</Empty></Card>;
      return (<>
        <div className="grid g4"><Stat l="Health cover" v={<M v={cover(['health'])} compact />} /><Stat l="Life cover" v={<M v={cover(['term', 'life'])} compact />} /><Stat l="Premiums per year" v={<M v={sum(live, (p) => (p.premium || 0) * PER_YEAR[p.cycle])} whole />} /></div>
        <div className="grid g3">{rows.map((p) => {
          const soon = p.renewal && p.status === 'active' && (Date.parse(p.renewal) - Date.parse(b.today)) / 864e5 <= 30;
          const item = b.items.find((i: any) => i.name === (p.kind === 'health' ? 'Health insurance' : p.kind === 'vehicle' ? 'Vehicle insurance' : ['term', 'life'].includes(p.kind) ? 'Life insurance' : ''));
          return <Card key={p.id} title={p.name} right={<Pill t={p.status === 'active' ? 'acc' : ''}>{p.status === 'active' ? optLabel('policies', 'kind', p.kind) : optLabel('policies', 'status', p.status)}</Pill>}>
            <div className="small muted" style={{ marginBottom: 8 }}>{[p.insurer, p.policy_no].filter(Boolean).join(' · ')}</div>
            <KV k="Cover"><b><M v={p.cover} /></b></KV><KV k="Premium"><M v={p.premium} /> {optLabel('policies', 'cycle', p.cycle).toLowerCase()}</KV>
            {p.renewal && <KV k="Renewal"><span className={soon ? 'warn b' : ''}>{fd(p.renewal)}{soon ? ` (${rel(p.renewal, b.today)})` : ''}</span></KV>}
            {p.insured && <KV k="Covers">{p.insured}</KV>}{p.nominee && <KV k="Nominee">{p.nominee}</KV>}{p.maturity && <KV k="Ends">{fd(p.maturity)}</KV>}
            <div className="row" style={{ marginTop: 10 }}><button className="btn sm" onClick={() => edit('policies', p)}>Edit</button><button className="btn sm" onClick={() => modal(<Modal title={p.name} onClose={() => modal(null)}><Attachments owner="policies" id={p.id} /></Modal>)}>Documents</button>
              {p.premium > 0 && <button className="btn sm" onClick={() => openTxn({ title: `Pay ${p.name} premium`, amount: p.premium, item_id: item?.id, payee: p.insurer || p.name })}>Record payment</button>}</div>
          </Card>;
        })}</div>
      </>);
    }}</Load>
  </>);
}
