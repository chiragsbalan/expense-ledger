import { asUser, bad, getState, setState, setSetting, sys } from './db';
import * as auth from './auth';
import * as AI from './ai';

async function stockApiOk(): Promise<boolean | null> {
  const base = (process.env.INDIAN_STOCK_API_URL || '').replace(/\/+$/, '');
  if (!base) return null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    const r = await fetch(base + '/', { signal: ctrl.signal });
    clearTimeout(t);
    return r.ok || r.status < 500;
  } catch {
    return false;
  }
}

export async function setupStatus() {
  const db = await sys();
  const needsSetup = !(await db.one('select 1 from users limit 1'));
  await db.q('select 1');
  const stock = await stockApiOk();
  const providers = Object.entries(AI.PROVIDERS).map(([id, p]) => ({ id, label: p.label, model: p.model }));
  return {
    needsSetup,
    checks: {
      database: true,
      stockApi: stock,
    },
    ai: { providers },
    install: await getState('install', null),
  };
}

export async function completeSetup(body: any, clientKey: string) {
  const db = await sys();
  if (await db.one('select 1 from users limit 1')) bad('Setup is already complete');
  await auth.throttle('setup:' + clientKey.slice(0, 120), 8);
  const user = await auth.createUser(body.username, body.name, body.password, true);
  const ai = body.ai;
  if (ai?.provider && ai.provider !== 'none') {
    await asUser(user.id, (d) => AI.saveAiConfig(d, ai, true));
  }
  await asUser(user.id, async (d) => {
    await setSetting(d, 'setupGuide', { done: false, step: 0 });
    await setSetting(d, 'theme', 'system');
  });
  await setState('install', { completedAt: new Date().toISOString(), via: 'wizard' });
  return auth.newSession(user.id);
}