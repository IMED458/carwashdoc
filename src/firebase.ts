/**
 * Firebase ინიციალიზაცია — მთელი აპლიკაციის მონაცემები ინახება Firestore-ზე.
 * ლოკალურად ინახება მხოლოდ სესია.
 */
import { initializeApp } from 'firebase/app';
import { Auth, connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyDf3ZpDjMnQxvfxxfNEeYPhvaVvIiTIuOE',
  authDomain: 'carwashdocflow.firebaseapp.com',
  projectId: 'carwashdocflow',
  storageBucket: 'carwashdocflow.firebasestorage.app',
  messagingSenderId: '680786871183',
  appId: '1:680786871183:web:735619d89549d8c7b5c1fa',
  measurementId: 'G-84WQ1C51MN',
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
