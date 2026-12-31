/** Firestore + Supabase Storage REST-ით (npm დამოკიდებულებების გარეშე). */
const PROJECT = 'carwashdoc-imed';
const ROOT = `${process.env.FIRESTORE_URL || 'https://firestore.googleapis.com'}/v1/projects/${PROJECT}/databases/(default)/documents`;
const SUPABASE = process.env.SUPABASE_URL || 'https://sskhqvdukxqotssfdlgv.supabase.co';

const API_KEY = 'AIzaSyDE-s-aFxpyDk1Vv_Sh9Li_0CALyyuhAR4'; // საჯარო web-გასაღები (src/firebase.ts)
export const IDENTITY = process.env.IDENTITY_URL || 'https://identitytoolkit.googleapis.com';
let bearer = '';
export const setToken = (t) => (bearer = t);

/** Firebase Authentication REST. აბრუნებს { idToken, localId } ან შეცდომას .code-ით. */
export async function identity(action, body) {
  const res = await fetch(`${IDENTITY}/v1/accounts:${action}?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, returnSecureToken: true }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json();
  if (res.ok) return json;
  const err = new Error(`Firebase Auth: ${json.error?.message}`);
  err.code = String(json.error?.message || '').split(' ')[0];
  throw err;
}
export const SYNC_EMAIL = 'rs-sync@users.doc.imed.com.ge';
/** სინქრონიზაციის ანგარიშით შესვლა — საჭიროა მას შემდეგ, რაც ბაზა დახურულია. */
export async function signIn(password) {
  setToken((await identity('signInWithPassword', { email: SYNC_EMAIL, password })).idToken);
}

const enc = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
};
const dec = (v) => {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, dec(x)]));
  return null;
};
const fields = (o) => ({ fields: Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, enc(v)])) });
const obj = (d) => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, dec(v)])) });

async function req(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(bearer && { Authorization: `Bearer ${bearer}` }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (res.ok) return res.json();
  const err = new Error(`Firestore ${method} HTTP ${res.status}`);
  err.status = res.status;
  throw err;
}

export async function list(col) {
  const out = [];
  let token = '';
  do {
    const page = await req('GET', `${ROOT}/${col}?pageSize=300${token && `&pageToken=${encodeURIComponent(token)}`}`);
    out.push(...(page.documents || []).map(obj));
    token = page.nextPageToken || '';
  } while (token);
  return out;
}

export async function get(col, id) {
  try {
    return obj(await req('GET', `${ROOT}/${col}/${id}`));
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

/** ქმნის მხოლოდ თუ არ არსებობს — განმეორებითი გაშვება დუბლს ვერ შექმნის. */
export async function create(col, id, data) {
  try {
    await req('POST', `${ROOT}/${col}?documentId=${encodeURIComponent(id)}`, fields(data));
    return true;
  } catch (e) {
    if (e.status === 409) return false;
    throw e;
  }
}

/** ცვლის მხოლოდ მითითებულ ველებს. mustExist — წაშლილ ჩანაწერს არ აღადგენს. */
export async function patch(col, id, data, mustExist = true) {
  // undefined ველი mask-ში რომ მოხვდეს, Firestore მას წაშლიდა.
  const mask = Object.keys(data).filter((k) => data[k] !== undefined).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  try {
    await req('PATCH', `${ROOT}/${col}/${id}?${mask}${mustExist ? '&currentDocument.exists=true' : ''}`, fields(data));
    return true;
  } catch (e) {
    if (mustExist && e.status === 404) return false;
    throw e;
  }
}

/** ატვირთვა იმავე bucket-ში, რომელსაც აპი იყენებს. აბრუნებს საჯარო მისამართს. */
export async function uploadPdf(path, bytes, anonKey) {
  const res = await fetch(`${SUPABASE}/storage/v1/object/documents/${path}`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/pdf', 'x-upsert': 'false' },
    body: bytes,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Supabase HTTP ${res.status}`);
  return `${SUPABASE}/storage/v1/object/public/documents/${path}`;
}
