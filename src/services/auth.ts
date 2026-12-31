/**
 * ავტორიზაცია — Firebase Authentication. ადამიანი შედის სახელითა და პაროლით; Firebase-ს ელფოსტა
 * სჭირდება, ამიტომ სახელიდან ვაგებთ ტექნიკურ მისამართს (წერილი იქ არასდროს იგზავნება).
 * უფლებები: `members/{auth uid}` (იხ. firestore.rules).
 *
 * გარდამავალი: სანამ Firebase Authentication არ ჩართულა, მუშაობს ძველი შესვლა `users` კოლექციით.
 */
import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from 'firebase/auth';
import { app, auth, connectAuth } from '../firebase';
import { getCollectionOnce, getItem, addItem, setItem, updateItem, deleteItem } from './firestore';
import { sha256Hex } from './sha256';
import { User, UserRole } from '../types';

const SESSION_KEY = 'carwashdoc.session.uid';
const DOMAIN = 'users.doc.imed.com.ge';

interface Member {
  id: string;
  userId: string;
  role: UserRole;
  isActive: boolean;
  loginKey: string;
}

/** ძველი ჰეში — `users.passwordHash`; ანგარიშები თავიდან სწორედ ამით შეიქმნა (scripts/security/migrate.mjs). */
export const hashPassword = (password: string): Promise<string> => sha256Hex(`carwashdoc::v1:${password}`);
/**
 * Firebase-ის პაროლი. ძველი ჰეშები დიდხანს ღიად იდო ბაზაში, ამიტომ პირველივე შესვლაზე ამით ვცვლით —
 * მომხმარებლის პაროლი იგივე რჩება, ძველი ჰეში კი უვარგისი ხდება.
 */
const secretOf = (password: string): Promise<string> => sha256Hex(`carwashdoc::v2:${password}`);

/** Firestore-ის ID-ად და ელფოსტად ვარგისი გასაღები (ქართული სახელიც მუშაობს). */
export function loginKeyOf(username: string): string {
  const u = username.trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9_-]*$/.test(u)) return u;
  return `x-${Array.from(new TextEncoder().encode(u), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const codeOf = (e: unknown) => (e as { code?: string })?.code || '';
const isBadCredential = (e: unknown) => ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(codeOf(e));
const isAuthOff = (e: unknown) => ['auth/configuration-not-found', 'auth/operation-not-allowed'].includes(codeOf(e));

async function loadMember(): Promise<User | null> {
  const uid = auth.currentUser?.uid;
  const member = uid ? await getItem<Member>('members', uid) : null;
  if (!member?.isActive) return null;
  const user = await getItem<User>('users', member.userId);
  return user && { ...user, role: member.role, isActive: true };
}

async function legacyLogin(username: string, password: string): Promise<User> {
  const wrong = new Error('მომხმარებელი ან პაროლი არასწორია');
  let users: User[];
  try {
    users = await getCollectionOnce<User>('users');
  } catch (e) {
    if (codeOf(e) === 'permission-denied') throw wrong; // ბაზა დახურულია — ძველი გზა აღარ არსებობს
    throw new Error('Firebase-თან კავშირი ვერ დამყარდა');
  }
  const uname = username.trim().toLowerCase();
  const user = users.find((u) => (u.username || '').toLowerCase() === uname);
  if (!user || !user.passwordHash || (await hashPassword(password)) !== user.passwordHash) throw wrong;
  if (!user.isActive) throw new Error('მომხმარებელი დეაქტივირებულია');
  localStorage.setItem(SESSION_KEY, user.id);
  return user;
}

/** შესვლა username + password-ით. აბრუნებს მომხმარებელს ან აგდებს შეცდომას. */
export async function login(username: string, password: string): Promise<User> {
  const key = loginKeyOf(username);
  const mapped = await getItem<{ id: string; email: string }>('logins', key).catch(() => null);
  const email = mapped?.email || `${key}@${DOMAIN}`;
  const secret = await secretOf(password);
  try {
    try {
      await signInWithEmailAndPassword(auth, email, secret);
    } catch (e) {
      if (!isBadCredential(e)) throw e;
      const { user } = await signInWithEmailAndPassword(auth, email, await hashPassword(password));
      await updatePassword(user, secret);
    }
  } catch (e) {
    if (isAuthOff(e) || isBadCredential(e)) return legacyLogin(username, password);
    if (codeOf(e) === 'auth/too-many-requests') throw new Error('ძალიან ბევრი მცდელობა — სცადეთ რამდენიმე წუთში');
    throw new Error('შესვლა ვერ მოხერხდა — შეამოწმეთ ინტერნეტი');
  }
  const user = await loadMember();
  if (!user) {
    await signOut(auth);
    throw new Error('მომხმარებელი დეაქტივირებულია');
  }
  localStorage.removeItem(SESSION_KEY);
  return user;
}

/** გამოსვლა. */
export function logout(): void {
  localStorage.removeItem(SESSION_KEY);
  void signOut(auth);
}

/** გვერდის განახლების შემდეგ სესიის აღდგენა. */
export async function restoreSession(): Promise<User | null> {
  await auth.authStateReady();
  if (auth.currentUser) return loadMember();
  const uid = localStorage.getItem(SESSION_KEY);
  if (!uid) return null;
  const user = await getItem<User>('users', uid);
  if (user?.isActive) return user;
  localStorage.removeItem(SESSION_KEY);
  return null;
}

/** ახალი Firebase ანგარიში ადმინის სესიის შეუწყვეტლად (ცალკე app-ით). */
async function createAccount(key: string, password: string): Promise<{ uid: string; email: string }> {
  const temp = initializeApp(app.options, `create-${Date.now()}`);
  try {
    const tempAuth = getAuth(temp);
    connectAuth(tempAuth);
    // სუფიქსი ყოველთვის უნიკალურია: პაროლის აღდგენისას ძველი ანგარიში იმავე სახელით კვლავ არსებობს.
    const email = `${key}.${Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, '0')).join('')}@${DOMAIN}`;
    const { user } = await createUserWithEmailAndPassword(tempAuth, email, await secretOf(password));
    return { uid: user.uid, email };
  } finally {
    await deleteApp(temp);
  }
}

const membersOf = async (userId: string) => (await getCollectionOnce<Member>('members')).filter((m) => m.userId === userId);

/** ახალი მომხმარებლის შექმნა (მხოლოდ ადმინი). */
export async function createUser(input: { name: string; username: string; password: string; role: UserRole }): Promise<void> {
  const users = await getCollectionOnce<User>('users');
  const key = loginKeyOf(input.username);
  if (users.some((u) => loginKeyOf(u.username || '') === key)) throw new Error('ასეთი მომხმარებელი უკვე არსებობს');
  const profile = {
    name: input.name.trim(),
    username: input.username.trim(),
    role: input.role,
    isActive: true,
    createdAt: new Date().toISOString(),
  };
  if (!auth.currentUser) {
    await addItem('users', { ...profile, passwordHash: await hashPassword(input.password) });
    return;
  }
  const { uid, email } = await createAccount(key, input.password);
  const userId = await addItem('users', profile);
  await setItem('members', uid, { userId, role: input.role, isActive: true, loginKey: key });
  await setItem('logins', key, { email });
}

/** მომხმარებლის აქტიურობის გადართვა. */
export async function setUserActive(id: string, isActive: boolean): Promise<void> {
  if (auth.currentUser) await Promise.all((await membersOf(id)).map((m) => updateItem('members', m.id, { isActive })));
  await updateItem('users', id, { isActive });
}

/** პაროლის შეცვლა. სხვისი პაროლის შეცვლა ნიშნავს ახალ ანგარიშს იმავე უფლებებით. */
export async function changePassword(id: string, newPassword: string): Promise<void> {
  if (!auth.currentUser) {
    await updateItem('users', id, { passwordHash: await hashPassword(newPassword) });
    return;
  }
  const old = await membersOf(id);
  if (old.some((m) => m.id === auth.currentUser?.uid)) {
    try {
      await updatePassword(auth.currentUser, await secretOf(newPassword));
    } catch (e) {
      if (codeOf(e) === 'auth/requires-recent-login') throw new Error('უსაფრთხოებისთვის გამოდით, ხელახლა შედით და მერე შეცვალეთ პაროლი');
      throw e;
    }
    return;
  }
  const user = await getItem<User>('users', id);
  if (!user) throw new Error('მომხმარებელი ვერ მოიძებნა');
  const key = loginKeyOf(user.username || '');
  const { uid, email } = await createAccount(key, newPassword);
  await setItem('members', uid, { userId: id, role: user.role, isActive: user.isActive, loginKey: key });
  await setItem('logins', key, { email });
  await Promise.all(old.map((m) => deleteItem('members', m.id)));
}

/** მომხმარებლის წაშლა. */
export async function removeUser(id: string): Promise<void> {
  if (auth.currentUser) {
    const members = await membersOf(id);
    await Promise.all(members.flatMap((m) => [deleteItem('members', m.id), deleteItem('logins', m.loginKey)]));
  }
  await deleteItem('users', id);
}
