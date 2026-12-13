import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { query, closePool } from '../db.js';
import { hashPassword } from '../lib/passwords.js';
import { isEmail, isMain } from './util.js';
import { migrate } from './migrate.js';

// Usage: npm run create-owner            (interactive)
//        OWNER_EMAIL=a@b.c OWNER_PASSWORD=... OWNER_NAME=... npm run create-owner
export async function createOwner({ email, name, password }) {
  if (!isEmail(email)) throw new Error('A valid email is required');
  if (!password || password.length < 10) throw new Error('Password must be at least 10 characters');
  const { rows } = await query('SELECT id FROM users WHERE role = $1', ['owner']);
  const hash = await hashPassword(password);
  if (rows[0]) {
    await query('UPDATE users SET email=$2, name=$3, password_hash=$4, active=true, failed_logins=0, locked_until=NULL, updated_at=now() WHERE id=$1',
      [rows[0].id, email.toLowerCase(), name, hash]);
    await query('DELETE FROM sessions WHERE user_id = $1', [rows[0].id]);
    await query(`INSERT INTO audit_logs (action, entity_type, entity_id, details) VALUES ('owner_reset','user',$1,'{"via":"cli"}')`, [rows[0].id]);
    return 'updated';
  }
  const ins = await query('INSERT INTO users (email, name, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id', [email.toLowerCase(), name, hash, 'owner']);
  await query(`INSERT INTO audit_logs (action, entity_type, entity_id, details) VALUES ('owner_created','user',$1,'{"via":"cli"}')`, [ins.rows[0].id]);
  return 'created';
}

if (isMain(import.meta.url)) {
  (async () => {
    let { OWNER_EMAIL: email, OWNER_PASSWORD: password, OWNER_NAME: name } = process.env;
    if (!email || !password) {
      const rl = readline.createInterface({ input: stdin, output: stdout });
      email ||= await rl.question('Owner email: ');
      name ||= await rl.question('Owner name: ');
      password ||= await rl.question('Password (min 10 chars, visible as you type): ');
      rl.close();
    }
    await migrate({ log: () => {} }); // safe on a brand-new database
    const what = await createOwner({ email: email.trim(), name: (name || '').trim(), password });
    console.log(`Owner account ${what}.`);
    await closePool();
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
