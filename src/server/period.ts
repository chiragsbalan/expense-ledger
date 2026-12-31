import { Db, getSetting, setSetting } from './db';
import { isMonth, monthOf, today } from '../shared/util';
import { DEFAULT_PLANNING_PERIOD, normalizePlanningPeriod, periodBounds, PlanningPeriod } from '../shared/period';

export async function loadPlanningPeriod(db: Db): Promise<PlanningPeriod> {
  return normalizePlanningPeriod(await getSetting(db, 'planningPeriod', DEFAULT_PLANNING_PERIOD));
}

export async function savePlanningPeriod(db: Db, body: any): Promise<PlanningPeriod> {
  const next = normalizePlanningPeriod(body);
  await setSetting(db, 'planningPeriod', next);
  return next;
}

export function resolvePlanningMonth(qMonth: string | undefined, cfg: PlanningPeriod) {
  const month = isMonth(qMonth) ? qMonth! : monthOf(today());
  const bounds = periodBounds(month, cfg);
  return { ...bounds, planningPeriod: cfg };
}