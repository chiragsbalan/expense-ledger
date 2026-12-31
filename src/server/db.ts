import { Pool, PoolClient, types } from 'pg';
import { schemaSql } from './schema';

types.setTypeParser(20, (v) => Number(v)); // bigint
types.setTypeParser(1700, (v) => Number(v)); // numeric
types.setTypeParser(1082, (v) => v); // date

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const bad = (msg: string): never => { throw new HttpError(400, msg); };
export const notFound = (what = 'Record'): never => { throw new HttpError(404, `${what} not found`); };

export interface Db {
  uid: number;
  q<T = any>(sql: string, params?: any[]): Promise<T[]>;
  one<T = any>(sql: string, params?: any[]): Promise<T | undefined>;
  insert<T = any>(table: string, row: Record<string, any>): Promise<T>;
  update<T = any>(table: string, id: number, row: Record<string, any>): Promise<T | undefined>;
  savepoint<T>(fn: () => Promise<T>): Promise<T>;
}

const g = globalThis as any;

export function pool(): Pool {
  if (!g.__pool) {
    g.__pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
    g.__pool.on('error', (e: Error) => console.error('pg pool error', e.message));
  }
  return g.__pool;
}

export function migrate(): Promise<void> {
  if (!g.__migrated) {
    g.__migrated = (async () => {
      const c = await pool().connect();
      try {
        await c.query('select pg_advisory_lock(424242)');
        await c.query('begin');
        await c.query(schemaSql());
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        await c.query('select pg_advisory_unlock(424242)').catch(() => {});
        c.release();
      }
    })().catch((e) => { g.__migrated = null; throw e; });
  }
  return g.__migrated;
}

const enc = (v: any) => (v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v);

function wrap(c: PoolClient | Pool, uid: number): Db {
  let sp = 0;
  const db: Db = {
    uid,
    q: async (sql, params) => (await c.query(sql, params)).rows,
    one: async (sql, params) => (await c.query(sql, params)).rows[0],
    insert: async (table, row) => {
      const k = Object.keys(row).filter((x) => row[x] !== undefined);
      return (await db.one(`insert into ${table} (${k.map((x) => `"${x}"`).join(',')}) values (${k.map((_, i) => '$' + (i + 1)).join(',')}) returning *`, k.map((x) => enc(row[x]))))!;
    },
    update: async (table, id, row) => {
      const k = Object.keys(row).filter((x) => row[x] !== undefined);
      if (!k.length) return db.one(`select * from ${table} where id=$1`, [id]);
      return db.one(`update ${table} set ${k.map((x, i) => `"${x}"=$${i + 2}`).join(',')} where id=$1 returning *`, [id, ...k.map((x) => enc(row[x]))]);
    },
    savepoint: async (fn) => {
      const n = 'sp' + ++sp;
      await c.query(`savepoint ${n}`);
      try { const r = await fn(); await c.query(`release savepoint ${n}`); return r; }
      catch (e) { await c.query(`rollback to savepoint ${n}`); throw e; }
    },
  };
  return db;
}

/** System-level access. Only for auth, admin and job scheduling. */
export async function sys(): Promise<Db> { await migrate(); return wrap(pool(), 0); }

/** Run fn confined to one user's rows by Postgres row-level security. */
export async function asUser<T>(uid: number, fn: (db: Db) => Promise<T>): Promise<T> {
  await migrate();
  const c = await pool().connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('app.user_id', $1, true)`, [String(uid)]);
    await c.query('set local role ledger_app');
    const r = await fn(wrap(c, uid));
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

export async function getSetting<T = any>(db: Db, key: string, def: T): Promise<T> {
  const r = await db.one('select value from settings where key=$1', [key]);
  return r ? r.value : def;
}
export async function setSetting(db: Db, key: string, value: any) {
  await db.q('insert into settings(key, value) values ($1,$2) on conflict (user_id, key) do update set value=excluded.value', [key, JSON.stringify(value)]);
}
export async function getState<T = any>(key: string, def: T): Promise<T> {
  const r = await (await sys()).one('select value from system_state where key=$1', [key]);
  return r ? r.value : def;
}
export async function setState(key: string, value: any) {
  await (await sys()).q('insert into system_state(key, value) values ($1,$2) on conflict (key) do update set value=excluded.value, updated_at=now()', [key, JSON.stringify(value)]);
}
