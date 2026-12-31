'use client';
import React, { useEffect } from 'react';
import { api, useApp } from './core';

export const GUIDE: { path: string; section: string; title: string; body: string }[] = [
  { path: '/', section: 'Start', title: 'Welcome', body: 'This short tour walks every main page in a sensible order: money accounts first, then categories and investments, then recurring salary and SIPs, then plan and daily tracking.' },
  { path: '/accounts', section: 'Money', title: 'Accounts', body: 'Rename Bank account to your real bank, add every account you use, and enter opening balances. Expenses and transfers always tie to an account here.' },
  { path: '/categories', section: 'Setup', title: 'Categories', body: 'Each expense uses an item (Auto, Groceries, Index fund SIP, …). Check the starter list and add items you use. Savings items are what SIPs and fund purchases use.' },
  { path: '/wealth', section: 'Money', title: 'Wealth & holdings', body: 'Before a recurring SIP, add each mutual fund or stock under Investments → Add holding (units, cost, price). Purchases and SIPs buy into these holdings—not into a bank balance. Use Adjust units after splits or bonus shares.' },
  { path: '/recurring', section: 'Money', title: 'Recurring entries', body: 'Salary, rent, SIPs and EMIs. Type SIP / investment for funds and stocks (holding required). Type Savings for deposits, FD top-ups, or goal contributions without a buy. Choose auto-post or confirm each month.' },
  { path: '/subscriptions', section: 'Money', title: 'Subscriptions', body: 'Streaming, apps and other renewals with price and next billing date. Optional auto-record when they renew.' },
  { path: '/credit', section: 'Money', title: 'Credit & loans', body: 'Credit cards and loans. Log purchases on the card; dashboard spending includes bill payments (transfers) and full EMI payments.' },
  { path: '/people', section: 'Money', title: 'People', body: 'Friends, family or employer for splits, loans and reimbursements.' },
  { path: '/insurance', section: 'Money', title: 'Insurance', body: 'Policies and renewal dates for premium reminders. Skip if you do not need it yet.' },
  { path: '/budgets', section: 'Plan', title: 'Budgets', body: 'Monthly limits for all spending, a category, group or item. Warnings as you approach limits.' },
  { path: '/goals', section: 'Plan', title: 'Goals', body: 'Savings goals, emergency fund or sinking funds for known future bills.' },
  { path: '/plan', section: 'Plan', title: 'Planning', body: 'Cash-flow forecast, purchase affordability and long-term FIRE numbers.' },
  { path: '/wishlist', section: 'Plan', title: 'Wishlist & Challenges', body: 'Wishlist and short rules like no-spend days or spending caps.' },
  { path: '/transactions', section: 'Daily', title: 'Transactions', body: 'Search and edit everything you have recorded. Filters by account, item, kind and date.' },
  { path: '/insights', section: 'Understand', title: 'Insights', body: 'Charts and trends: where money goes, income vs spending, and category breakdowns.' },
  { path: '/review', section: 'Understand', title: 'Monthly review', body: 'Close each month with notes, rating and a summary of how you did.' },
  { path: '/chat', section: 'Understand', title: 'Assistant', body: 'Ask about spending, budgets, goals and net worth. Connect an AI provider in Settings for open-ended chat.' },
  { path: '/alerts', section: 'Setup', title: 'Alerts', body: 'Budget warnings, upcoming bills and system messages in one place.' },
  { path: '/settings', section: 'Setup', title: 'Settings', body: 'Profile, API keys, backups, assistant and replaying this guide.' },
  { path: '/', section: 'Daily', title: 'Start recording', body: 'You have seen the main pages. Add day-to-day spending from + Add or press N. Recurring and SIPs will post on their own schedule if you set them to auto.' },
];

export function Guide() {
  const { b, go, refresh, openTxn } = useApp();
  const g = b.setupGuide || { done: false, step: 0 };
  const step = Math.max(0, Math.min(GUIDE.length - 1, Number(g.step) || 0));
  const cur = GUIDE[step];
  useEffect(() => {
    if (g.done) return;
    const path = location.pathname.replace(/(.)\/$/, '$1') || '/';
    if (path !== cur.path) go(cur.path);
  }, [g.done, step]);
  if (g.done) return null;
  const save = async (next: { step?: number; done?: boolean }) => {
    await api('setup-guide', 'PUT', next);
    await refresh();
  };
  const last = step === GUIDE.length - 1;
  return (
    <div className="guide" role="region" aria-label="Setup guide">
      <div className="guide-top">
        <span className="pill acc">{cur.section}</span>
        <span className="small muted">Step {step + 1} of {GUIDE.length}</span>
        <span className="grow" />
        <button type="button" className="btn ghost sm" onClick={() => save({ done: true })}>Skip guide</button>
      </div>
      <h2>{cur.title}</h2>
      <p>{cur.body}</p>
      <div className="row">
        <button type="button" className="btn" disabled={step === 0} onClick={() => save({ step: step - 1 })}>Back</button>
        {location.pathname.replace(/(.)\/$/, '$1') !== cur.path && <button type="button" className="btn" onClick={() => go(cur.path)}>Show this page</button>}
        <span className="grow" />
        {last ? <>
          <button type="button" className="btn" onClick={() => save({ done: true })}>Finish</button>
          <button type="button" className="btn primary" onClick={async () => { await save({ done: true }); openTxn(); }}>Add first expense</button>
        </> : <button type="button" className="btn primary" onClick={() => save({ step: step + 1 })}>Next</button>}
      </div>
    </div>
  );
}

export async function replayGuide() {
  await api('setup-guide', 'PUT', { done: false, step: 0 });
}