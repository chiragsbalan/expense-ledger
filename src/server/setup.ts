import fs from 'fs';
import path from 'path';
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

function backupStatus(): { configured: boolean; ok: boolean | null; message: string } {
  const configured = !!process.env.AGE_RECIPIENT?.trim();
  if (!configured) return { configured: false, ok: null, message: 'Set AGE_RECIPIENT so nightly backups can be encrypted.' };
  const dir = process.env.BACKUP_DIR || '/backups';
  try {
    const raw = fs.readFileSync(path.join(dir, 'status.json'), 'utf8');
    const j = JSON.parse(raw);
    return { configured: true, ok: !!j.ok, message: j.ok ? 'Backup service is ready.' : String(j.error || 'Last backup check failed.') };
  } catch {
    return { configured: true, ok: null, message: 'Backup service is configured; the first snapshot runs on schedule.' };
  }
}

export async function setupStatus() {
  const db = await sys();
  const needsSetup = !(await db.one('select 1 from users limit 1'));
  await db.q('select 1');
  const [stock, backups] = await Promise.all([stockApiOk(), Promise.resolve(backupStatus())]);
  const providers = Object.entries(AI.PROVIDERS).map(([id, p]) => ({ id, label: p.label, model: p.model }));
  return {
    needsSetup,
    checks: {
      database: true,
      stockApi: stock,
      backups,
    },
    ai: { providers },
    hints: {
      backupKey: process.env.LEDGER_BACKUP_KEY_HINT || null,
      dataDir: process.env.LEDGER_DATA_HINT || null,
    },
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