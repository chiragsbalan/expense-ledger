import crypto from 'crypto';
import { promisify } from 'util';
import { asUser, bad, HttpError, notFound, sys } from './db';
import { seedUser } from './seed';

const scrypt = promisify(crypto.scrypt) as (p: string, s: Buffer, n: number, o: any) => Promise<Buffer>;
const OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const token = (n = 32) => crypto.randomBytes(n).toString('base64url');

export async function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${(await scrypt(pw, salt, 64, OPTS)).toString('hex')}`;
}
export async function checkPassword(pw: string, stored: string) {
  const [, salt, hash] = stored.split('$');
  const got = await scrypt(pw, Buffer.from(salt, 'hex'), 64, OPTS);
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
}
export function validPassword(pw: any) {
  if (typeof pw !== 'string' || pw.length < 10) bad('Use a password of at least 10 characters');
  if (pw.length > 200) bad('Password is too long');
  return pw as string;
}
export function validUsername(u: any) {
  const s = String(u ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._@-]{3,60}$/.test(s)) bad('Username needs 3–60 letters, digits or . _ @ -');
  return s;
}

export interface User { id: number; username: string; name: string; is_admin: boolean }

export async function createUser(username: string, name: string, pw: string, admin = false): Promise<User> {
  const db = await sys();
  const u = validUsername(username);
  validPassword(pw);
  if (await db.one('select 1 from users where username=$1', [u])) bad('That username is taken');
  const user = await db.insert('users', { username: u, name: String(name || u).trim().slice(0, 80) || u, password_hash: await hashPassword(pw), is_admin: admin });
  try { await asUser(user.id, seedUser); } catch (e) { await db.q('delete from users where id=$1', [user.id]); throw e; }
  return { id: user.id, username: u, name: user.name, is_admin: admin };
}

export async function throttle(key: string, max = 10) {
  const db = await sys();
  const r = await db.one(`insert into login_attempts(key,count,first_at) values ($1,1,now())
    on conflict (key) do update set count = case when login_attempts.first_at < now()-interval '15 minutes' then 1 else login_attempts.count+1 end,
    first_at = case when login_attempts.first_at < now()-interval '15 minutes' then now() else login_attempts.first_at end returning count`, [key]);
  if (r.count > max) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
}

let dummy: Promise<string> | null = null;
export async function login(username: string, pw: string) {
  const db = await sys();
  const u = String(username ?? '').trim().toLowerCase().slice(0, 60);
  await throttle('login:' + u);
  const user = await db.one('select * from users where username=$1', [u]);
  dummy ??= hashPassword('not-a-real-password');
  const ok = await checkPassword(String(pw ?? '').slice(0, 200), user?.password_hash ?? (await dummy));
  if (!user || !ok || user.disabled) throw new HttpError(401, 'Wrong username or password');
  await db.q('delete from login_attempts where key=$1', ['login:' + u]);
  await db.q('update users set last_login=now() where id=$1', [user.id]);
  return newSession(user.id);
}
export async function newSession(uid: number) {
  const t = token();
  await (await sys()).q(`insert into sessions(token_hash,user_id,expires_at) values ($1,$2,now()+interval '30 days')`, [sha(t), uid]);
  return t;
}
export async function sessionUser(t?: string): Promise<User | null> {
  if (!t) return null;
  return (await (await sys()).one(`select u.id,u.username,u.name,u.is_admin from sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires_at>now() and not u.disabled`, [sha(t)])) ?? null;
}
export async function logout(t?: string) { if (t) await (await sys()).q('delete from sessions where token_hash=$1', [sha(t)]); }

export async function changePassword(uid: number, current: string, next: string) {
  const db = await sys();
  await throttle('pw:' + uid);
  const u = await db.one('select password_hash from users where id=$1', [uid]);
  if (!(await checkPassword(String(current ?? ''), u.password_hash))) bad('Current password is wrong');
  validPassword(next);
  await db.q('update users set password_hash=$2 where id=$1', [uid, await hashPassword(next)]);
  await db.q('delete from sessions where user_id=$1', [uid]);
  return newSession(uid);
}

export async function createInvite(kind: 'invite' | 'setup' | 'reset', label = '', uid: number | null = null, days = 7) {
  const t = token(24);
  const r = await (await sys()).one(`insert into invites(token_hash,label,kind,user_id,expires_at) values ($1,$2,$3,$4,now()+($5||' days')::interval) returning id, expires_at`, [sha(t), String(label).slice(0, 80), kind, uid, String(days)]);
  return { ...r, token: t };
}
export async function findInvite(t: string) {
  const r = await (await sys()).one(`select i.*, u.username from invites i left join users u on u.id=i.user_id where token_hash=$1 and used_at is null and expires_at>now()`, [sha(String(t))]);
  return r ?? notFound('Invite link');
}
export async function acceptInvite(t: string, body: any) {
  const db = await sys();
  const inv = await findInvite(t);
  validPassword(body.password);
  if (inv.kind !== 'reset') validUsername(body.username);
  const claimed = await db.one('update invites set used_at=now() where id=$1 and used_at is null returning id', [inv.id]);
  if (!claimed) notFound('Invite link');
  try {
    if (inv.kind === 'reset') {
      await db.q('update users set password_hash=$2 where id=$1', [inv.user_id, await hashPassword(body.password)]);
      await db.q('delete from sessions where user_id=$1', [inv.user_id]);
      await db.q('delete from api_keys where user_id=$1', [inv.user_id]);
      await asUser(inv.user_id, (d) => d.q(`insert into alerts(key,level,title,body,link) values ($1,'warn','Your password was reset','An administrator-issued link was used to reset your password. API keys were revoked.','/settings')`, ['reset:' + inv.id]));
      return newSession(inv.user_id);
    }
    if (inv.kind === 'setup' && (await db.one('select 1 from users limit 1'))) bad('Setup is already complete');
    const u = await createUser(body.username, body.name, body.password, inv.kind === 'setup');
    return newSession(u.id);
  } catch (e) { await db.q('update invites set used_at=null where id=$1', [inv.id]); throw e; }
}

export async function createApiKey(uid: number, name: string, scope: string, days?: number) {
  if (!String(name ?? '').trim()) bad('Give the key a name');
  const t = 'lk_' + token(30);
  const r = await (await sys()).one(`insert into api_keys(user_id,name,prefix,token_hash,scope,expires_at) values ($1,$2,$3,$4,$5, case when $6::int > 0 then now()+($6::int * interval '1 day') end) returning id,name,prefix,scope,created_at,expires_at`,
    [uid, String(name).trim().slice(0, 60), t.slice(0, 9), sha(t), scope === 'write' ? 'write' : 'read', Math.min(Math.max(Math.trunc(Number(days) || 0), 0), 3650)]);
  return { ...r, key: t };
}
export async function apiKeyUser(t: string) {
  return (await (await sys()).one(`update api_keys k set last_used=now() from users u where k.token_hash=$1 and u.id=k.user_id and not u.disabled and (k.expires_at is null or k.expires_at>now())
    returning u.id,u.username,u.name,false as is_admin,k.scope`, [sha(t)])) ?? null;
}

// Encryption for secrets stored per user (AI provider keys).
const encKey = () => crypto.createHash('sha256').update(process.env.APP_SECRET || 'dev-only-secret').digest();
export function seal(s: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const body = Buffer.concat([c.update(s, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}
export function unseal(s?: string) {
  if (!s) return '';
  try {
    const [iv, tag, body] = s.split('.').map((x) => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', encKey(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]).toString();
  } catch { return ''; }
}
