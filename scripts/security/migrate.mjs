/**
 * ერთჯერადი: არსებული მომხმარებლების გადატანა Firebase Authentication-ზე — იგივე სახელი და პაროლი.
 * ანგარიში იქმნება უკვე შენახული ჰეშით, პაროლის ცოდნა საჭირო არ არის. განმეორებით გაშვება უსაფრთხოა.
 *
 *   node scripts/security/migrate.mjs run <ფაილი>    ანგარიშები + უფლებები; სინქრონიზაციის გასაღები → ფაილი
 *   node scripts/security/migrate.mjs check          რა დარჩა ღია (ავტორიზაციის გარეშე)
 *   node scripts/security/migrate.mjs strip          ძველი ჰეშების წაშლა (run-ის შემდეგ, დახურვამდე)
 */
import { writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as store from '../rs-sync/store.mjs';

const DOMAIN = 'users.doc.imed.com.ge';
// იგივე წესი, რაც src/services/auth.ts → loginKeyOf
export const loginKeyOf = (name) => {
  const u = String(name || '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]*$/.test(u) ? u : `x-${Buffer.from(u).toString('hex')}`;
};

async function account(email, password) {
  try {
    return await store.identity('signUp', { email, password });
  } catch (e) {
    if (e.code !== 'EMAIL_EXISTS') throw e;
    return store.identity('signInWithPassword', { email, password });
  }
}

export async function migrate() {
  const report = [];
  const done = new Set();
  const members = await store.list('members');
  for (const u of await store.list('users')) {
    const key = loginKeyOf(u.username);
    if (done.has(key)) {
      report.push({ user: u.username, result: 'duplicate' }); // ძველი შესვლაც მხოლოდ პირველს პოულობდა
      continue;
    }
    done.add(key);
    if (members.some((m) => m.userId === u.id)) {
      report.push({ user: u.username, result: 'already' });
      continue;
    }
    if (!u.passwordHash) {
      report.push({ user: u.username, result: 'no-hash' });
      continue;
    }
    const email = `${key}@${DOMAIN}`;
    const { localId } = await account(email, u.passwordHash);
    await store.patch('logins', key, { email }, false);
    await store.patch('members', localId, { userId: u.id, role: u.role, isActive: u.isActive !== false, loginKey: key }, false);
    report.push({ user: u.username, result: 'migrated' });
  }
  return report;
}

export async function createSyncAccount() {
  const password = randomBytes(24).toString('base64url');
  const { localId } = await store.identity('signUp', { email: store.SYNC_EMAIL, password });
  await store.patch('members', localId, { userId: 'rs-sync', role: 'sync', isActive: true, loginKey: 'rs-sync' }, false);
  return password;
}

/** ჰეშს შლის მხოლოდ იმას, ვისაც უკვე აქვს ახალი ანგარიში ან დუბლია. */
export async function stripHashes() {
  const users = await store.list('users');
  const keys = new Set((await store.list('members')).map((m) => m.loginKey));
  let n = 0;
  for (const u of users) {
    if (!u.passwordHash || !keys.has(loginKeyOf(u.username))) continue;
    await store.patch('users', u.id, { passwordHash: '' });
    n++;
  }
  return n;
}

export async function openCollections() {
  const open = [];
  for (const c of ['users', 'members', 'expenses', 'payments', 'suppliers', 'documents', 'comments', 'settings', 'signatureRequests', 'signTokens', 'signAudit', 'logins', 'rsWaybills']) {
    await store.list(c).then(() => open.push(c), () => {});
  }
  return open;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [, , cmd, file] = process.argv;
  if (cmd === 'run') {
    console.table(await migrate());
    try {
      await writeFile(file, await createSyncAccount(), { mode: 0o600 });
      console.log(`სინქრონიზაციის გასაღები ჩაიწერა: ${file}`);
    } catch (e) {
      if (e.code !== 'EMAIL_EXISTS') throw e;
      console.log('სინქრონიზაციის ანგარიში უკვე არსებობს.');
    }
  } else if (cmd === 'strip') console.log('წაიშალა ჰეში:', await stripHashes());
  else if (cmd === 'check') console.log('ღიაა:', (await openCollections()).join(', ') || 'არაფერი — ბაზა დახურულია');
  else console.log('run <ფაილი> | check | strip');
}
