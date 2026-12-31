import fs from 'fs/promises';
import path from 'path';
import { getState, notFound, sys } from './db';
import { sha, token } from './auth';

export const BACKUP_DIR = (process.env.BACKUP_DIR || '/backups');
const NAME = /^ledger-\d{8}-\d{6}\.tar\.age$/;

export async function listBackups() {
  const files = (await fs.readdir(BACKUP_DIR).catch(() => [] as string[])).filter((f) => NAME.test(f)).sort().reverse();
  return Promise.all(files.map(async (name) => {
    const st = await fs.stat(path.join(BACKUP_DIR, name));
    const hash = (await fs.readFile(path.join(BACKUP_DIR, name + '.sha256'), 'utf8').catch(() => '')).split(/\s/)[0];
    return { name, size: st.size, created: st.mtime.toISOString(), sha256: hash };
  }));
}
export async function backupPath(name: string) {
  if (!NAME.test(name)) notFound('Backup');
  const p = path.join(BACKUP_DIR, name);
  await fs.stat(p).catch(() => notFound('Backup'));
  return p;
}
export async function requestBackup() {
  await fs.mkdir(BACKUP_DIR, { recursive: true });
  await fs.writeFile(path.join(BACKUP_DIR, '.request'), String(Date.now()));
  return { ok: true };
}
export async function createCollector(name: string) {
  const t = 'bk_' + token(30);
  await (await sys()).insert('collectors', { name: String(name || 'Mac').slice(0, 60), token_hash: sha(t) });
  return { token: t };
}
export async function collectorFor(t: string) {
  return (await (await sys()).one('update collectors set last_seen=now() where token_hash=$1 returning *', [sha(t)])) ?? null;
}
export async function ackBackup(id: number, name: string) {
  if (!NAME.test(name)) notFound('Backup');
  await (await sys()).q('update collectors set last_collected=now(), last_file=greatest(coalesce(last_file,$2),$2) where id=$1', [id, name]);
  return { ok: true };
}

export async function backupStatus() {
  const s = await sys();
  const files = await listBackups();
  const collectors = await s.q('select id,name,created_at,last_seen,last_collected,last_file from collectors order by id');
  const last = collectors.reduce((m: any, c) => (c.last_collected && (!m || c.last_collected > m) ? c.last_collected : m), null);
  const status = await fs.readFile(path.join(BACKUP_DIR, 'status.json'), 'utf8').then(JSON.parse).catch(() => null);
  const pending = await fs.stat(path.join(BACKUP_DIR, '.request')).then(() => true, () => false);
  const stale = !last || Date.now() - new Date(last).getTime() > 3 * 86400e3;
  const noRecent = !files[0] || Date.now() - new Date(files[0].created).getTime() > 36 * 3600e3;
  return { files, collectors, lastCollected: last, stale, noRecent, status, pending, worker: await getState('worker', null) };
}
