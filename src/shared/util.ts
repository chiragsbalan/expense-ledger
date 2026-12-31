export const TZ = 'Asia/Kolkata';

export function today(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export const isDate = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
export const isMonth = (s: any) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const d = (s: string) => new Date(s + 'T00:00:00Z');
const iso = (x: Date) => x.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => iso(new Date(d(s).getTime() + n * 86400000));
export const diffDays = (a: string, b: string) => Math.round((d(b).getTime() - d(a).getTime()) / 86400000);
export const daysInMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
export function addMonths(s: string, n: number, anchor?: number): string {
  const [y, m, day] = s.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  const ym = `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  return `${ym}-${String(Math.min(anchor ?? day, daysInMonth(ym))).padStart(2, '0')}`;
}
export const monthOf = (s: string) => s.slice(0, 7);
export const shiftMonth = (ym: string, n: number) => addMonths(ym + '-01', n).slice(0, 7);
export const monthStart = (ym: string) => ym + '-01';
export const monthEnd = (ym: string) => `${ym}-${String(daysInMonth(ym)).padStart(2, '0')}`;
function isWeekday(date: string) {
  const w = d(date).getUTCDay();
  return w >= 1 && w <= 5;
}

/** Last or second-to-last Mon–Fri in a month (for recurring paydays). */
export function monthPaydayDate(ym: string, mode: 'last' | 'penultimate'): string {
  let cur = monthEnd(ym);
  while (!isWeekday(cur)) cur = addDays(cur, -1);
  if (mode === 'last') return cur;
  let prev = addDays(cur, -1);
  const start = monthStart(ym);
  while (!isWeekday(prev) && prev >= start) prev = addDays(prev, -1);
  return prev >= start ? prev : cur;
}
export const monthsBetween = (a: string, b: string) => { const [y1, m1] = a.split('-').map(Number); const [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
export const dayInMonth = (ym: string, day: number) => `${ym}-${String(Math.min(Math.max(1, day), daysInMonth(ym))).padStart(2, '0')}`;

export const FREQS = ['daily', 'weekly', 'monthly', 'quarterly', 'halfyearly', 'yearly'] as const;
export type Freq = typeof FREQS[number];
export const FREQ_MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 };
export const PER_YEAR: Record<string, number> = { daily: 365, weekly: 52, monthly: 12, quarterly: 4, halfyearly: 2, yearly: 1 };
export function nextOccurrence(date: string, freq: string, anchorDay?: number, monthPayday?: 'last' | 'penultimate' | null): string {
  if (freq === 'daily') return addDays(date, 1);
  if (freq === 'weekly') return addDays(date, 7);
  const n = FREQ_MONTHS[freq] ?? 1;
  if (monthPayday) return monthPaydayDate(shiftMonth(monthOf(date), n), monthPayday);
  return addMonths(date, n, anchorDay);
}

/** Indian financial year starting in April. Returns the start year. */
export const fyOf = (s: string) => { const [y, m] = s.split('-').map(Number); return m >= 4 ? y : y - 1; };
export const fyRange = (fy: number): [string, string] => [`${fy}-04-01`, `${fy + 1}-03-31`];
export const fyLabel = (fy: number) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;

export function fmtMoney(minor: number, currency = 'INR', opts: { compact?: boolean; sign?: boolean } = {}): string {
  const v = (minor || 0) / 100;
  const abs = Math.abs(v);
  let out: string;
  if (opts.compact && currency === 'INR' && abs >= 100000) {
    const [div, suf] = abs >= 1e7 ? [1e7, 'Cr'] : [1e5, 'L'];
    const n = abs / (div as number);
    out = (v < 0 ? '-' : '') + '₹' + (n >= 100 ? n.toFixed(0) : n.toFixed(2).replace(/\.?0+$/, '')) + ' ' + suf;
  } else {
    try {
      out = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
        style: 'currency', currency, notation: opts.compact && abs >= 10000 ? 'compact' : 'standard',
        minimumFractionDigits: Number.isInteger(v) || opts.compact ? 0 : 2, maximumFractionDigits: opts.compact ? 1 : 2,
      }).format(v);
    } catch { out = `${currency} ${v.toFixed(2)}`; }
  }
  return opts.sign && v > 0 ? '+' + out : out;
}

/** Parse "1,234.50" or "100+50" into minor units. Returns null if invalid. */
export function parseMoney(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : null;
  const s = input.replace(/[,\s₹]/g, '');
  if (!s) return null;
  if (!/^-?(\d+\.?\d*|\.\d+)([+-](\d+\.?\d*|\.\d+))*$/.test(s)) return null;
  let total = 0;
  for (const part of s.match(/[+-]?[^+-]+/g)!) total += Math.round(parseFloat(part) * 100);
  return Number.isSafeInteger(total) ? total : null;
}

export function emiFor(principal: number, annualRate: number, months: number): number {
  if (months <= 0) return principal;
  const r = annualRate / 1200;
  if (r === 0) return Math.round(principal / months);
  const f = Math.pow(1 + r, months);
  return Math.round((principal * r * f) / (f - 1));
}

export function amortise(balance: number, annualRate: number, emi: number, start: string, max = 600) {
  const rows: { n: number; date: string; emi: number; interest: number; principal: number; balance: number }[] = [];
  let b = balance;
  const anchor = Number(start.slice(8));
  for (let n = 0; n < max && b > 0; n++) {
    const interest = Math.round((b * annualRate) / 1200);
    if (emi <= interest) break;
    const principal = Math.min(b, emi - interest);
    b -= principal;
    rows.push({ n: n + 1, date: addMonths(start, n, anchor), emi: principal + interest, interest, principal, balance: b });
  }
  return rows;
}

/** Months needed to grow `current` to `target`. null if unreachable within 100 years. */
export function monthsToTarget(current: number, target: number, monthly: number, annualReturn = 0): number | null {
  if (current >= target) return 0;
  const r = Math.pow(1 + annualReturn / 100, 1 / 12) - 1;
  let b = current;
  for (let m = 1; m <= 1200; m++) {
    b = b * (1 + r) + monthly;
    if (b >= target) return m;
    if (monthly <= 0 && (r <= 0 || b <= 0)) return null;
  }
  return null;
}
export function requiredMonthly(current: number, target: number, months: number, annualReturn = 0): number {
  const r = Math.pow(1 + annualReturn / 100, 1 / 12) - 1;
  if (months <= 0) return Math.max(0, target - current);
  const grown = current * Math.pow(1 + r, months);
  const gap = target - grown;
  if (gap <= 0) return 0;
  return Math.ceil(r === 0 ? gap / months : (gap * r) / (Math.pow(1 + r, months) - 1));
}
export function project(current: number, monthly: number, months: number, annualReturn = 0): number {
  const r = Math.pow(1 + annualReturn / 100, 1 / 12) - 1;
  let b = current;
  for (let m = 0; m < months; m++) b = b * (1 + r) + monthly;
  return Math.round(b);
}

export const sum = <T,>(a: T[], f: (x: T) => number) => a.reduce((s, x) => s + (f(x) || 0), 0);
export const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);
