import { addDays, dayInMonth, diffDays, isMonth, monthEnd, monthOf, monthPaydayDate, monthStart, shiftMonth, today } from './util';

export type PlanningAnchor = 'calendar' | 'penultimate' | 'last' | 'day';

export interface PlanningPeriod {
  anchor: PlanningAnchor;
  /** Day of month (1–31) when anchor is `day`. Period labelled January runs from this day in December through the day before in January. */
  day?: number;
}

export const DEFAULT_PLANNING_PERIOD: PlanningPeriod = { anchor: 'calendar' };

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function normalizePlanningPeriod(raw: any): PlanningPeriod {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PLANNING_PERIOD };
  const a = raw.anchor ?? raw.mode;
  const anchor: PlanningAnchor = a === 'penultimate' || a === 'last' || a === 'day' ? a : 'calendar';
  if (anchor === 'day') return { anchor, day: Math.min(31, Math.max(1, Number(raw.day) || 1)) };
  return { anchor };
}

function periodStart(ym: string, cfg: PlanningPeriod): string {
  if (cfg.anchor === 'calendar') return monthStart(ym);
  if (cfg.anchor === 'day') return dayInMonth(shiftMonth(ym, -1), cfg.day!);
  return monthPaydayDate(shiftMonth(ym, -1), cfg.anchor);
}

function periodEnd(ym: string, cfg: PlanningPeriod): string {
  if (cfg.anchor === 'calendar') return monthEnd(ym);
  if (cfg.anchor === 'day') return addDays(dayInMonth(ym, cfg.day!), -1);
  return addDays(monthPaydayDate(ym, cfg.anchor), -1);
}

/** Label month `ym` is the planning period [from, to] inclusive. */
export function periodBounds(ym: string, cfg: PlanningPeriod = DEFAULT_PLANNING_PERIOD) {
  const from = periodStart(ym, cfg);
  const to = periodEnd(ym, cfg);
  return { month: ym, from, to };
}

export function periodForDate(date: string, cfg: PlanningPeriod = DEFAULT_PLANNING_PERIOD): string {
  if (cfg.anchor === 'calendar') return monthOf(date);
  let ym = monthOf(date);
  for (let i = 0; i < 4; i++) {
    const { from, to } = periodBounds(ym, cfg);
    if (date >= from && date <= to) return ym;
    ym = date < from ? shiftMonth(ym, -1) : shiftMonth(ym, 1);
  }
  return monthOf(date);
}

export function periodKeysEnding(endYm: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => shiftMonth(endYm, i - (n - 1)));
}

export function formatPeriodSubtitle(from: string, to: string): string {
  const mon = (d: string) => MON[Number(d.slice(5, 7)) - 1];
  const f = `${Number(from.slice(8))} ${mon(from)}${from.slice(0, 4) !== to.slice(0, 4) ? ' ' + from.slice(0, 4) : ''}`;
  const t = `${Number(to.slice(8))} ${mon(to)} ${to.slice(0, 4)}`;
  return `${f} – ${t}`;
}

export function periodElapsedFraction(from: string, to: string, asOf = today()): number {
  if (asOf < from) return 0;
  if (asOf > to) return 1;
  const span = diffDays(from, to) + 1;
  return span > 0 ? (diffDays(from, asOf) + 1) / span : 0;
}

export function isPlanningMonth(s: any): boolean {
  return isMonth(s);
}