import { Db } from './db';
import { today } from '../shared/util';

const base = () => process.env.INDIAN_STOCK_API_URL?.replace(/\/$/, '') ?? '';

export function stockApiEnabled() {
  return !!base();
}

/** NSE/BSE ticker for the Indian Stock Market API (default NSE `.NS`). */
export function stockTicker(symbol: string): string | null {
  const s = String(symbol || '').trim().toUpperCase();
  if (!s) return null;
  if (s.endsWith('.NS') || s.endsWith('.BO')) return s;
  return `${s}.NS`;
}

type Quote = { price: number; change: number | null };

/** Batch live quotes via GET /stock/list?symbols=…&res=num */
export async function fetchStockQuotes(tickers: string[]): Promise<Map<string, Quote>> {
  const root = base();
  const uniq = [...new Set(tickers.filter(Boolean))];
  const out = new Map<string, Quote>();
  if (!root || !uniq.length) return out;

  const chunk = 40;
  for (let i = 0; i < uniq.length; i += chunk) {
    const part = uniq.slice(i, i + chunk);
    const url = `${root}/stock/list?symbols=${encodeURIComponent(part.join(','))}&res=num`;
    const r = await fetch(url, { signal: AbortSignal.timeout(90_000), headers: { accept: 'application/json' } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.status !== 'success') throw new Error(j.message || `Stock API ${r.status}`);
    for (const s of j.stocks || []) {
      if (s.error) continue;
      const price = num(s.last_price);
      if (price == null || !(price > 0)) continue;
      const key = String(s.ticker || '').toUpperCase();
      out.set(key, { price, change: num(s.change) });
    }
  }
  return out;
}

function num(v: any): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v && typeof v === 'object' && typeof v.value === 'number') return v.value;
  return null;
}

const stockHeaders = { accept: 'application/json' };

/** Company/symbol search via GET /search?q=… */
export async function searchSecurities(q: string) {
  const root = base();
  const query = q.trim();
  if (!root) return { enabled: false, results: [] as { symbol: string; name: string }[] };
  if (query.length < 2) return { enabled: true, results: [] };
  const url = `${root}/search?q=${encodeURIComponent(query)}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: stockHeaders });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status !== 'success') throw new Error(j.message || `Stock API ${r.status}`);
  return {
    enabled: true,
    results: (j.results || []).slice(0, 20).map((x: any) => ({ symbol: String(x.symbol || ''), name: String(x.company_name || x.symbol || '') })),
  };
}

/** Single quote via GET /stock?symbol=…&res=num */
export async function quoteSecurity(symbol: string) {
  const root = base();
  const sym = String(symbol || '').trim();
  if (!root) throw new Error('Stock API is not configured');
  if (!sym) throw new Error('Symbol required');
  const url = `${root}/stock?symbol=${encodeURIComponent(sym)}&res=num`;
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: stockHeaders });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status !== 'success') throw new Error(j.message || `Stock API ${r.status}`);
  const price = num(j.data?.last_price);
  if (price == null || !(price > 0)) throw new Error('No price returned');
  return { symbol: String(j.symbol || sym).toUpperCase(), name: String(j.data?.company_name || sym), price };
}

export async function applyStockPrices(db: Db, history: (db: Db, kind: string, ref: number, date: string, value: number) => Promise<void>) {
  if (!stockApiEnabled()) return { stocks: 0, errors: [] as string[] };
  const rows = await db.q(`select id, symbol from holdings where coalesce(symbol,'') <> '' and asset_class in ('stock','etf') and not archived`);
  const byTicker = new Map<string, number[]>();
  for (const h of rows) {
    const t = stockTicker(h.symbol);
    if (!t) continue;
    byTicker.set(t, [...(byTicker.get(t) || []), h.id]);
  }
  const quotes = await fetchStockQuotes([...byTicker.keys()]);
  const d = today();
  let stocks = 0;
  const errors: string[] = [];
  for (const [ticker, ids] of byTicker) {
    const q = quotes.get(ticker);
    if (!q) { errors.push(ticker); continue; }
    for (const id of ids) {
      await db.update('holdings', id, { price: q.price, price_date: d });
      await history(db, 'holding', id, d, q.price);
      stocks++;
    }
  }
  return { stocks, errors };
}