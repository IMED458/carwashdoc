/**
 * Firebase ინიციალიზაცია — მთელი აპლიკაციის მონაცემები ინახება Firestore-ზე.
 * ლოკალურად ინახება მხოლოდ სესია.
 */
import { initializeApp } from 'firebase/app';
import { Auth, connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyDE-s-aFxpyDk1Vv_Sh9Li_0CALyyuhAR4',
  authDomain: 'carwashdoc-imed.firebaseapp.com',
  projectId: 'carwashdoc-imed',
  storageBucket: 'carwashdoc-imed.firebasestorage.app',
  messagingSenderId: '1054301295153',
  appId: '1:1054301295153:web:a45e6d327cc01ca8fa3b10',
};

export const app = initializeApp(firebaseConfig);

// auto-detect long-polling — უფრო საიმედოა proxy-ების/ქსელური შეზღუდვების პირობებში,
// სადაც Firestore-ის streaming (WebChannel) იბლოკება.
export const db = initializeFirestore(app, {
  experimentalForceLongPolling: true,
});

export const auth = getAuth(app);

// მხოლოდ ტესტებისთვის (tests/security.test.mjs) — Firebase ემულატორი.
const EMULATOR = import.meta.env?.VITE_FIREBASE_EMULATOR === '1';
export function connectAuth(target: Auth): void {
  if (EMULATOR) connectAuthEmulator(target, 'http://127.0.0.1:9099', { disableWarnings: true });
}
connectAuth(auth);
if (EMULATOR) connectFirestoreEmulator(db, '127.0.0.1', 8080);
