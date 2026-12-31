/**
 * firestore.rules + აპის რეალური auth/signatures კოდი Firebase ემულატორზე:
 *   npx firebase-tools emulators:exec --only auth,firestore --project carwashdoc-imed "node --test tests/security.test.mjs"
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { build } from 'esbuild';

process.env.FIRESTORE_URL = 'http://127.0.0.1:8080';
process.env.IDENTITY_URL = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com';
const memory = new Map();
globalThis.localStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) };

let app, store, mig, sync;
const asOwner = async (fn) => { store.setToken('owner'); try { return await fn(); } finally { store.setToken(''); } };
const denied = (p) => assert.rejects(p, (e) => e.code === 'permission-denied' || e.status === 403, 'უნდა აიკრძალოს');

before(async () => {
  await mkdir('tests/.tmp', { recursive: true });
  await build({
    stdin: { contents: "export * as auth from './src/services/auth'; export * as fs from './src/services/firestore'; export * as sign from './src/services/signatures'; export * as rs from './src/services/rsApprove'; export { app, auth as fbAuth, db } from './src/firebase';", resolveDir: process.cwd() },
    bundle: true, format: 'esm', platform: 'node', packages: 'external', outfile: 'tests/.tmp/app.mjs',
    define: { 'import.meta.env': '{"VITE_FIREBASE_EMULATOR":"1"}' },
  });
  app = await import('./.tmp/app.mjs');
  store = await import('../scripts/rs-sync/store.mjs');
  mig = await import('../scripts/security/migrate.mjs');
  await asOwner(async () => {
    const user = (id, username, pw, role, isActive = true) => app.auth.hashPassword(pw).then((passwordHash) => store.create('users', id, { username, name: username, passwordHash, role, isActive }));
    await user('a1', 'imedo', 'parol1', 'admin');
    await user('a2', 'imedo', 'parol1', 'admin');
    await user('b', 'lela', '12', 'admin'); // 6 სიმბოლოზე მოკლე პაროლიც უნდა მუშაობდეს
    await user('c', 'shorena', 'შორენა-1', 'accountant');
    await user('d', 'mnaxveli', 'nnn', 'viewer');
    await user('e', 'dabloked', 'eee', 'manager', false);
    await store.create('expenses', 'x1', { title: 'ხარჯი', amountWithVat: 10 });
    assert.deepEqual((await mig.migrate()).map((r) => r.result), ['migrated', 'duplicate', 'migrated', 'migrated', 'migrated', 'migrated']);
    assert.ok((await mig.migrate()).every((r) => r.result !== 'migrated'));
    sync = await mig.createSyncAccount();
    assert.equal(await mig.stripHashes(), 6);
  });
});
after(async () => {
  await rm('tests/.tmp', { recursive: true, force: true });
  setTimeout(() => process.exit(), 500).unref();
});

test('უცხო პირი ვერაფერს კითხულობს და ვერ წერს', async () => {
  assert.deepEqual(await mig.openCollections(), []);
  await denied(store.get('expenses', 'x1'));
  await denied(store.patch('expenses', 'x1', { title: 'hack' }, false));
  await denied(store.create('members', 'me', { role: 'admin', isActive: true }));
});

test('თვითნებურად შექმნილი ანგარიში უფლებას ვერ იღებს', async () => {
  const { idToken, localId } = await store.identity('signUp', { email: 'evil@example.com', password: 'evil-evil' });
  store.setToken(idToken);
  await denied(store.get('expenses', 'x1'));
  await denied(store.create('members', localId, { userId: 'a1', role: 'admin', isActive: true, loginKey: 'imedo' }));
  await denied(store.patch('logins', 'imedo', { email: 'evil@example.com' }, false));
  store.setToken('');
});

test('ყველა შედის იგივე სახელითა და პაროლით — მეორედაც', async () => {
  for (const [name, pw, id, role] of [['imedo', 'parol1', 'a1', 'admin'], [' LELA ', '12', 'b', 'admin'], ['shorena', 'შორენა-1', 'c', 'accountant'], ['mnaxveli', 'nnn', 'd', 'viewer']]) {
    for (let i = 0; i < 2; i++) {
      const u = await app.auth.login(name, pw);
      assert.deepEqual([u.id, u.role], [id, role]);
      assert.equal((await app.fs.getCollectionOnce('expenses')).length, 1);
      assert.equal((await app.auth.restoreSession()).id, id);
      app.auth.logout();
      await app.fbAuth.authStateReady();
    }
  }
  await assert.rejects(app.auth.login('imedo', 'parol2'), /არასწორია/);
  await assert.rejects(app.auth.login('ucnobi', 'x'), /არასწორია/);
  await assert.rejects(app.auth.login('dabloked', 'eee'), /დეაქტივირებულია/);
});

test('გაჟონილი ძველი ჰეშით შესვლა პირველი შესვლის შემდეგ აღარ მუშაობს', async () => {
  const hash = await app.auth.hashPassword('parol1');
  await assert.rejects(store.identity('signInWithPassword', { email: 'imedo@users.doc.imed.com.ge', password: hash }));
});

test('უფლებები როლებით', async () => {
  await app.auth.login('mnaxveli', 'nnn');
  await denied(app.fs.updateItem('expenses', 'x1', { title: 'v' }));
  await app.auth.login('shorena', 'შორენა-1');
  await app.fs.updateItem('expenses', 'x1', { title: 's' });
  await denied(app.fs.updateItem('users', 'c', { role: 'admin' }));
  await denied(app.fs.updateItem('members', app.fbAuth.currentUser.uid, { role: 'admin' }));
  await denied(app.fs.getCollectionOnce('members'));
});

test('ადმინი: ახალი მომხმარებელი, პაროლის შეცვლა, დაბლოკვა, წაშლა', async () => {
  await app.auth.login('lela', '12');
  await app.auth.createUser({ name: 'ახალი', username: 'ახალი', password: 'p1', role: 'manager' });
  assert.equal((await app.auth.restoreSession()).id, 'b', 'ადმინის სესია არ უნდა შეიცვალოს');
  await assert.rejects(app.auth.createUser({ name: 'x', username: 'IMEDO', password: 'p', role: 'admin' }), /უკვე არსებობს/);
  const id = (await app.auth.login('ახალი', 'p1')).id;
  await app.auth.login('lela', '12');
  await app.auth.changePassword(id, 'p2');
  await app.auth.changePassword('b', '34');
  await assert.rejects(app.auth.login('ახალი', 'p1'), /არასწორია/);
  await app.auth.login('ახალი', 'p2');
  await app.auth.login('lela', '34');
  await app.auth.setUserActive(id, false);
  await assert.rejects(app.auth.login('ახალი', 'p2'), /დეაქტივირებულია/);
  await app.auth.login('lela', '34');
  await app.auth.removeUser(id);
  await app.auth.removeUser('a2'); // დუბლის წაშლა მთავარს არ აზიანებს
  await app.auth.login('imedo', 'parol1');
});

test('საჯარო ხელმოწერის ბმული მუშაობს ავტორიზაციის გარეშე და მეტს ვერაფერს შვება', async () => {
  await app.auth.login('imedo', 'parol1');
  const req = await app.sign.createSignatureRequest({
    title: 'აქტი', originalUrl: 'u', originalPath: 'p', senderId: 'a1', senderName: 'i', message: '', expiresAt: '', expenseId: 'x1', docType: 'contract',
    recipients: [{ name: 'ხელმომწერი', email: 'a@b.c', role: 'signer', order: 0 }],
  });
  const draft = await app.sign.saveSignatureDraft({ title: 'დ', originalUrl: 'u', originalPath: 'p', senderId: 'a1', senderName: 'i', message: '', expiresAt: '', recipients: [] });
  app.auth.logout();
  await app.fbAuth.authStateReady();
  const token = req.recipients[0].token;
  const found = await app.sign.getByToken(token);
  assert.equal(found.request.title, 'აქტი');
  await app.sign.markOpened(req.id, req.recipients[0].id, 'ua');
  await denied(app.fs.getItem('signatureRequests', draft.id));
  await denied(app.fs.updateItem('signatureRequests', req.id, { expenseId: 'other' }));
  await denied(app.fs.updateItem('signatureRequests', req.id, { signedUrl: 'https://evil.example/x.pdf' }));
  await denied(app.fs.addItem('documents', { expenseId: 'x1', signatureRequestId: req.id, amount: 0 }));
  const signedUrl = 'https://sskhqvdukxqotssfdlgv.supabase.co/storage/v1/object/public/documents/documents/sign/1/s.pdf';
  await app.sign.recordSignature(req.id, req.recipients[0].id, { signatureType: 'draw', signatureUrl: signedUrl, signedUrl, signedHash: 'abcdef0123456789', ua: 'ua' });
  await denied(app.fs.updateItem('signatureRequests', req.id, { status: 'declined' }));
  assert.equal(await app.sign.getByToken(token), null, 'გამოყენებული ბმული აღარ მუშაობს');
  await app.auth.login('imedo', 'parol1');
  const docs = (await app.fs.getCollectionOnce('documents')).filter((d) => d.expenseId === 'x1');
  assert.deepEqual([docs.length, docs[0].fileUrl, docs[0].docType], [1, signedUrl, 'contract']);
  await app.sign.deleteSignatureRequest(req.id);
});

test('RS.GE სინქრონიზაცია საკუთარი ანგარიშით წერს, მომხმარებლებს ვერ ცვლის', async () => {
  await store.signIn(sync);
  assert.ok((await store.list('expenses')).length);
  await store.create('rsWaybills', 'w1', { state: 'review' });
  await store.patch('settings', 'rsSync', { lastRunAt: 'x' }, false);
  await denied(store.patch('users', 'c', { role: 'admin' }));
  await denied(store.list('members'));
  store.setToken('');
});

test('RS.GE რიგიდან დადასტურება და მიბმა რეალური წესებით; მნახველი ვერ ადასტურებს', async () => {
  await app.auth.login('imedo', 'parol1');
  const detail = JSON.stringify({ goods: [{ name: 'მილი', quantity: 2, unit: 'ც', amount: 118 }], extra: [], vat: 18, vatPayer: true });
  const base = { kind: 'waybill', number: '77', sellerTin: '205000001', sellerName: 'შპს მილი', amount: 118, date: '2026-12-01', state: 'review', detail };
  const ctx = { suppliers: [], expenses: [], payments: [], categories: [], userName: 'იმედო' };
  await app.fs.setItem('rsWaybills', 'q1', base);
  await app.fs.setItem('rsWaybills', 'q2', { ...base, number: '78' });
  await app.rs.approveAsExpense({ id: 'q1', ...base }, ctx, { id: 'k1', name: 'რკინეული', plannedBudget: 0 });
  const e = await app.fs.getItem('expenses', 'rs-q1');
  assert.deepEqual([e.title, e.amountWithVat, e.vat, e.category, e.supplier, e.status], ['მილი', 118, 18, 'რკინეული', 'შპს მილი', 'Payment To Clarify']);
  assert.equal((await app.fs.getItem('payments', 'rs-q1')).status, 'pending');
  assert.equal((await app.fs.getItem('suppliers', 'rs-205000001')).taxId, '205000001');
  assert.deepEqual([(await app.fs.getItem('rsWaybills', 'q1')).state, (await app.fs.getItem('rsWaybills', 'q1')).needsPdf], ['imported', true]);
  await app.fs.setItem('expenses', 'm1', { title: 'ხელით', amountWithVat: 118, vat: 0 });
  await app.rs.linkToExpense({ id: 'q2', ...base, number: '78' }, { id: 'm1', title: 'ხელით', amountWithVat: 118, vat: 0 }, ctx);
  const m = await app.fs.getItem('expenses', 'm1');
  assert.deepEqual([m.title, m.vat, m.invoiceNumber], ['ხელით', 18, '78']);
  assert.equal((await app.fs.getItem('rsWaybills', 'q2')).state, 'linked');
  await app.auth.login('mnaxveli', 'nnn');
  await denied(app.rs.approveAsExpense({ id: 'q2', ...base }, ctx));
});
