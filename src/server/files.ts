import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { Db, bad, notFound } from './db';

export const DATA_DIR = (process.env.DATA_DIR || '/data');
export const ATT_DIR = DATA_DIR + '/attachments';
export const MAX_FILE = 15 * 1024 * 1024;
export const ATTACHABLE = ['txns', 'loans', 'policies', 'assets'];

function sniff(b: Buffer): string | null {
  if (b.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (b.subarray(0, 4).toString() === 'GIF8') return 'image/gif';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (b.subarray(4, 8).toString() === 'ftyp' && /^(heic|heix|mif1|hevc)$/.test(b.subarray(8, 12).toString())) return 'image/heic';
  return null;
}

export async function addAttachment(db: Db, owner: string, ownerId: number, filename: string, buf: Buffer) {
  if (!ATTACHABLE.includes(owner)) bad('Files cannot be attached here');
  if (!(await db.one(`select 1 from ${owner} where id=$1`, [ownerId]))) notFound();
  if (!buf.length) bad('The file is empty');
  if (buf.length > MAX_FILE) bad('Files can be up to 15 MB');
  const mime = sniff(buf) ?? bad('Only images and PDFs are supported');
  const rel = `${db.uid}/${crypto.randomUUID()}`;
  await fs.mkdir(path.join(ATT_DIR, String(db.uid)), { recursive: true });
  await fs.writeFile(path.join(ATT_DIR, rel), buf);
  return db.one('insert into attachments(owner_type,owner_id,filename,mime,size,path) values ($1,$2,$3,$4,$5,$6) returning id,filename,mime,size,created_at',
    [owner, ownerId, path.basename(filename || 'file').slice(0, 150), mime, buf.length, rel]);
}
export const listAttachments = (db: Db, owner: string, id: number) => db.q('select id,filename,mime,size,created_at from attachments where owner_type=$1 and owner_id=$2 order by id', [owner, id]);
export async function readAttachment(db: Db, id: number) {
  const a = (await db.one('select * from attachments where id=$1', [id])) ?? notFound('File');
  return { ...a, data: await fs.readFile(path.join(ATT_DIR, a.path)) };
}
const unlink = (p: string) => fs.unlink(path.join(ATT_DIR, p)).catch(() => {});
export async function deleteAttachment(db: Db, id: number) {
  const a = (await db.one('delete from attachments where id=$1 returning path', [id])) ?? notFound('File');
  await unlink(a.path);
  return { ok: true };
}
export async function removeAttachments(db: Db, owner: string, id: number) {
  for (const a of await db.q('delete from attachments where owner_type=$1 and owner_id=$2 returning path', [owner, id])) await unlink(a.path);
}
