import { pool, sys } from './server/db';
import { createInvite } from './server/auth';
import { runAllJobs } from './server/jobs';
import { QA_USERNAME, resetQaUser } from './qa/seed';

const base = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const db = await sys();
  if (cmd === 'setup') {
    if (await db.one('select 1 from users limit 1')) return console.log('Setup is already complete. Use "invite" or "reset <username>".');
    await db.q(`delete from invites where kind='setup'`);
    const i = await createInvite('setup', '', null, 7);
    console.log(`${base}/invite/${i.token}`);
    console.log('(Or open the app in a browser — the setup wizard runs automatically when no users exist.)');
  } else if (cmd === 'invite') {
    console.log(`${base}/invite/${(await createInvite('invite', arg || '')).token}`);
  } else if (cmd === 'reset') {
    const u = await db.one('select id,name from users where username=$1', [String(arg || '').toLowerCase()]);
    if (!u) throw new Error('No such user');
    console.log(`${base}/invite/${(await createInvite('reset', u.name, u.id, 1)).token}`);
  } else if (cmd === 'users') {
    for (const u of await db.q('select username,is_admin,disabled from users order by id')) console.log(u.username, u.is_admin ? '(admin)' : '', u.disabled ? '(disabled)' : '');
  } else if (cmd === 'jobs') { await runAllJobs(); console.log('done'); }
  else if (cmd === 'qa-reset') {
    const password = process.env.QA_PASSWORD || '';
    const user = await resetQaUser(password, process.env.QA_NAME || 'QA Test');
    console.log(`Reset ${QA_USERNAME} (id ${user.id})`);
  }
  else console.log('Usage: setup | invite [label] | reset <username> | users | jobs | qa-reset');
}
main().then(() => pool().end()).catch((e) => { console.error(e.message); process.exit(1); });
