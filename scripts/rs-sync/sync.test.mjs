import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const TODAY = new Date('2026-12-31T10:00:00Z');
let server, base, db, portalUsers, waybills, invoices, invoiceAccess, vat, auth, uploads, calls, run;

const wb = (o) => ({ id: 1, type: 2, status: 1, number: '0912345678', tin: '205123456', name: 'შპს ბეტონი & კო', amount: 1180, begin: '2026-12-29T09:00:00', created: '2026-12-29T08:00:00', goods: [['ბეტონი B25', 10, 118, 1180, 0]], ...o });
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const head = (w) => `<ID>${w.id}</ID><TYPE>${w.type}</TYPE><CREATE_DATE>${w.created}</CREATE_DATE><SELLER_NAME>${x(w.name)}</SELLER_NAME><SELLER_TIN>${w.tin}</SELLER_TIN><START_ADDRESS>თბილისი</START_ADDRESS><END_ADDRESS>თელავი</END_ADDRESS><STATUS>${w.status}</STATUS><FULL_AMOUNT>${w.amount}</FULL_AMOUNT><CAR_NUMBER>AA001AA</CAR_NUMBER><WAYBILL_NUMBER>${w.number}</WAYBILL_NUMBER><BEGIN_DATE>${w.begin}</BEGIN_DATE>`;
const goods = (w) => `<GOODS_LIST>${w.goods.map(([n, q, p, a, v], i) => `<GOODS><ID>${900 + i}</ID><W_NAME>${x(n)}</W_NAME><UNIT_ID>1</UNIT_ID><UNIT_TXT/><QUANTITY>${q}</QUANTITY><PRICE>${p}</PRICE><AMOUNT>${a}</AMOUNT><STATUS>1</STATUS><VAT_TYPE>${v}</VAT_TYPE></GOODS>`).join('')}</GOODS_LIST>`;

const inv = (o) => ({ id: 50, status: 2, k: -1, no: 1234, un: 77, date: '2026-12-28T00:00:00', reg: '2026-12-29T10:00:00', goods: [['მომსახურება', 1, 1180, 180]], nums: [], ...o });
const table = (op, row, list) => `<${op}Result><xs:schema xmlns:xs="x"><xs:element name="ID"/></xs:schema><diffgr:diffgram xmlns:diffgr="d"><DocumentElement xmlns="">${list.map((f, i) => `<${row} diffgr:id="${row}${i + 1}" msdata:rowOrder="${i}">${Object.entries(f).map(([k, v]) => `<${k}>${x(v)}</${k}>`).join('')}</${row}>`).join('')}</DocumentElement></diffgr:diffgram></${op}Result>`;
const SELLERS = { 77: ['205123456', 'შპს ბეტონი & კო'], 88: ['208000000', 'შპს სერვისი'] };

function soap(op, body) {
  const f = (n) => new RegExp(`<${n}>([^<]*)`).exec(body)?.[1] ?? '';
  calls.push({ op, body });
  if (op === 'chek_service_user') return `<chek_service_userResult>${auth}</chek_service_userResult><un_id>1</un_id><s_user_id>1</s_user_id>`;
  if (op === 'get_service_users') return portalUsers ? `<get_service_usersResult><ServiceUsers xmlns="">${'<ServiceUser><ID>1</ID></ServiceUser>'.repeat(portalUsers)}</ServiceUsers></get_service_usersResult>` : '<get_service_usersResult />';
  if (op === 'get_waybill_units') return '<get_waybill_unitsResult><WAYBILL_UNITS xmlns=""><WAYBILL_UNIT><ID>1</ID><NAME>მ3</NAME></WAYBILL_UNIT></WAYBILL_UNITS></get_waybill_unitsResult>';
  if (op === 'is_vat_payer_tin') return `<is_vat_payer_tinResult>${vat.has(f('tin'))}</is_vat_payer_tinResult>`;
  const byId = () => invoices.find((v) => String(v.id) === f('invois_id'));
  if (op === 'chek') return `<chekResult>${invoiceAccess}</chekResult><user_id>5</user_id><sua>1</sua>`;
  if (op === 'get_un_id_from_user_id') return '<get_un_id_from_user_idResult>9</get_un_id_from_user_idResult>';
  if (op === 'get_tin_from_un_id') return `<get_tin_from_un_idResult>${SELLERS[f('un_id')][0]}</get_tin_from_un_idResult><name>${x(SELLERS[f('un_id')][1])}</name>`;
  if (op === 'get_buyer_invoices') return table(op, 'invoices', invoices.filter((v) => v.reg >= f('s_dt') && v.reg < f('e_dt')).map((v) => ({ ID: v.id, F_SERIES: 'ეა-01', F_NUMBER: v.no, OPERATION_DT: v.date, REG_DT: v.reg, SELLER_UN_ID: v.un, STATUS: v.status, K_ID: v.k })));
  if (op === 'get_invoice_desc') return table(op, 'invoices_descs', byId().goods.map(([n, q, a, v]) => ({ ID: 1, GOODS: n, G_UNIT: 'ცალი', G_NUMBER: q, FULL_AMOUNT: a, DRG_AMOUNT: v })));
  if (op === 'get_ntos_invoices_inv_nos') return table(op, 'ntos', byId().nums.map((n) => ({ ID: 1, OVERHEAD_NO: n })));
  if (op === 'get_print_pdf') return `<get_print_pdfResult>${Buffer.from('%PDF-1.4 x').toString('base64')}</get_print_pdfResult>`;
  if (op === 'get_waybill') { const w = waybills.find((v) => String(v.id) === f('waybill_id')); return `<get_waybillResult><WAYBILL xmlns=""><SUB_WAYBILLS/>${goods(w)}${head(w)}</WAYBILL></get_waybillResult>`; }
  if (op === 'get_buyer_waybills') {
    const [s, e] = [f('create_date_s'), f('create_date_e')];
    if (Date.parse(e) - Date.parse(s) > 72 * 3600e3) return '<get_buyer_waybillsResult><RESULT xmlns=""><STATUS>-1064</STATUS></RESULT></get_buyer_waybillsResult>';
    const hit = waybills.filter((w) => w.created >= s && w.created < e);
    return `<get_buyer_waybillsResult>${hit.length ? `<WAYBILL_LIST xmlns="">${hit.map((w) => `<WAYBILL>${head(w)}</WAYBILL>`).join('')}</WAYBILL_LIST>` : '<WAYBILL_LIST xmlns="" />'}</get_buyer_waybillsResult>`;
  }
}

before(async () => {
  server = http.createServer((q, r) => {
    let b = '';
    q.on('data', (c) => (b += c)).on('end', () => {
      const u = new URL(q.url, 'http://x');
      const send = (c, o) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
      if (u.pathname === '/rs') {
        const op = /"http:\/\/tempuri.org\/(\w+)"/.exec(q.headers.soapaction)[1];
        r.end(`<soap:Envelope><soap:Body><${op}Response xmlns="http://tempuri.org/">${soap(op, b)}</${op}Response></soap:Body></soap:Envelope>`);
        return;
      }
      if (u.pathname.startsWith('/storage/')) { uploads.push(u.pathname); return send(200, {}); }
      const [col, id] = u.pathname.split('/documents/')[1].split('/');
      db[col] ??= {};
      const doc = (i) => ({ name: `p/${col}/${i}`, fields: db[col][i] });
      if (q.method === 'GET') return id ? (db[col][id] ? send(200, doc(id)) : send(404, {})) : send(200, { documents: Object.keys(db[col]).map(doc) });
      const { fields } = JSON.parse(b);
      if (q.method === 'POST') { const n = u.searchParams.get('documentId'); if (db[col][n]) return send(409, {}); db[col][n] = fields; return send(200, doc(n)); }
      if (u.searchParams.get('currentDocument.exists') && !db[col][id]) return send(404, {});
      assert.deepEqual(u.searchParams.getAll('updateMask.fieldPaths').sort(), Object.keys(fields).sort());
      db[col][id] = { ...db[col][id], ...fields };
      send(200, doc(id));
    });
  });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, { RS_WAYBILL_URL: `${base}/rs`, RS_INVOICE_URL: `${base}/rs`, FIRESTORE_URL: base, SUPABASE_URL: base });
  ({ run } = await import('./index.mjs'));
});
after(() => server.close());
beforeEach(() => { db = {}; waybills = []; invoices = []; invoiceAccess = true; vat = new Set(['205123456']); auth = true; portalUsers = 0; uploads = []; calls = []; });

const go = () => run({ su: 'u', sp: 'p', anonKey: 'k', today: TODAY });
const val = (f) => (f ? (f.stringValue ?? (f.integerValue !== undefined ? Number(f.integerValue) : f.doubleValue ?? f.booleanValue)) : undefined);
const row = (c, i) => db[c]?.[i] && Object.fromEntries(Object.entries(db[c][i]).map(([k, v]) => [k, val(v)]));
const put = (c, i, o) => { (db[c] ??= {})[i] = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? { doubleValue: v } : { stringValue: v }])); };

const manual = (id, o) => put('expenses', id, { supplierId: 'sup1', supplier: 'შპს ბეტონი', status: 'Completed', ...o });
const sup1 = () => put('suppliers', 'sup1', { name: 'შპს ბეტონი', taxId: '205123456' });
const item = (id, number, amount, o) => wb({ id, number, amount, goods: [['ნივთი', 1, amount, amount, 0]], ...o });
/** რასაც აპი აკეთებს „სამრეცხაოსია"-ზე (src/services/rsApprove.ts). */
const approve = async (key) => {
  const { buildRecords, fromLedger } = await import('./logic.mjs');
  const d = fromLedger({ id: key, ...row('rsWaybills', key) });
  const r = buildRecords(d, { suppliers: [], expenses: [], categories: [], sellerPaysVat: d.vatPayer, now: 'n' });
  put('expenses', r.expense.id, r.expense.data);
  put('payments', r.payment.id, r.payment.data);
  put('documents', `rs-${key}-${r.expense.id}`, { fileUrl: '' });
  Object.assign(db.rsWaybills[key], { state: { stringValue: 'imported' }, expenseId: { stringValue: r.expense.id }, expenseIds: { stringValue: r.expense.id }, needsPdf: { booleanValue: true } });
  return r;
};

test('ახალი შესყიდვა მხოლოდ რიგში დგება — რეესტრში არაფერი იწერება', async () => {
  waybills = [wb(), item(2, '2', 600, { tin: '204000000', name: 'ტექნიკა', goods: [['საშრობი', 1, 600, 600, 0]] })];
  invoices = [inv({ un: 88 })];
  const r = await go();
  assert.deepEqual([r.review, r.linked, r.failed], [3, 0, 0]);
  for (const c of ['expenses', 'payments', 'suppliers', 'documents']) assert.equal(Object.keys(db[c] || {}).length, 0, c);
  assert.equal(uploads.length, 0, 'პირადი შესყიდვის PDF საცავში არ უნდა მოხვდეს');
  assert.deepEqual([row('rsWaybills', '1').state, row('rsWaybills', '1').reason], ['review', 'new']);
  assert.match(row('rsWaybills', '2').detail, /საშრობი/);
  assert.equal((await go()).review, 0);
});

test('დადასტურება ქმნის სწორ ჩანაწერებს და PDF შემდეგ გაშვებაზე ემატება', async () => {
  waybills = [wb()];
  await go();
  const r = await approve('1');
  assert.deepEqual([r.supplier.data.name, r.supplier.data.taxId, r.supplier.data.type, r.supplier.data.paysVat], ['შპს ბეტონი & კო', '205123456', 'company', true]);
  const e = r.expense.data;
  assert.deepEqual([e.amountWithVat, e.vat, e.amountNoVat, e.status, e.invoiceNumber, e.invoiceDate], [1180, 180, 1000, 'Payment To Clarify', '0912345678', '2026-12-29']);
  assert.match(e.description, /ბეტონი B25 — 10 მ3 × 118 = 1180 ₾/);
  assert.match(e.description, /თბილისი → თელავი/);
  assert.deepEqual([r.payment.data.status, r.payment.data.amount, r.payment.data.paymentDate], ['pending', 1180, '']);
  await go();
  assert.match(row('documents', 'rs-1-rs-1').fileUrl, /public/);
  assert.equal(row('rsWaybills', '1').needsPdf, false);
  assert.equal(uploads.length, 1);
  delete db.expenses['rs-1'];
  await go();
  assert.equal(row('expenses', 'rs-1'), undefined, 'წაშლილი ხარჯი უკან არ ბრუნდება');
});

test('პირადი: გამოტოვებული რჩება გამოტოვებული; მთელი მიმწოდებლის გამორთვა; მისი ფაქტურაც პირადია', async () => {
  waybills = [wb()];
  await go();
  db.rsWaybills['1'].state = { stringValue: 'ignored' };
  invoices = [inv({ nums: ['0912345678'] })];
  await go();
  assert.equal(row('rsWaybills', 'f50').state, 'ignored');
  put('settings', 'rsSync', { ...row('settings', 'rsSync'), ignoredTins: '208000000' });
  invoices.push(inv({ id: 60, un: 88, reg: '2026-12-30T10:00:00' }));
  const r = await go();
  assert.deepEqual([r.review, r.ignored, row('rsWaybills', 'f60').state, row('rsWaybills', '1').state], [0, 1, 'ignored', 'ignored']);
  assert.equal(row('settings', 'rsSync').ignoredTins, '208000000');
});

test('ხელით შეყვანილი ხარჯი: ზედნადები მიება, ცარიელი ველები შეივსო, შეყვანილი არ შეიცვალა', async () => {
  sup1();
  manual('a', { amountWithVat: 1180, vat: 0, invoiceNumber: 'ბანკი 777' });
  put('payments', 'pa', { expenseId: 'a', amount: 1180, paymentDate: '2026-12-27', status: 'approved' });
  waybills = [wb()];
  const r = await go();
  assert.deepEqual([r.linked, r.review], [1, 0]);
  const e = row('expenses', 'a');
  assert.deepEqual([e.vat, e.amountNoVat, e.invoiceDate, e.invoiceNumber, e.amountWithVat, e.status], [180, 1000, '2026-12-29', 'ბანკი 777', 1180, 'Completed']);
  assert.deepEqual([Object.keys(db.payments).length, Object.keys(db.documents).length], [1, 1]);
  assert.equal(row('suppliers', 'sup1').paysVat, true);
  assert.equal((await go()).linked, 0);
});

test('ბეტონის ოთხი რეისი: ხარჯში ერთის ნომერი წერია — დანარჩენი სამიც მას ებმება, ფაქტურაც', async () => {
  sup1();
  manual('a', { amountWithVat: 7215, invoiceNumber: '1008152204', invoiceDate: '2026-12-17' });
  const d = { created: '2026-12-17T09:00:00', begin: '2026-12-17T09:00:00' };
  waybills = [item(1, '1008152204', 1755, d), item(2, '22', 1950, d), item(3, '33', 1755, d), item(4, '44', 1755, d)];
  invoices = [inv({ goods: [['ბეტონი', 1, 7215, 1100.59]], date: '2026-12-17T00:00:00' })];
  const r = await go();
  assert.deepEqual([r.linked, r.review], [5, 0]);
  // იგივე, როცა ერთი რეისი უკვე ადრე მიება
  for (const k of ['2', '3', '4', 'f50']) delete db.rsWaybills[k];
  db.settings.rsSync.coveredFrom = { stringValue: '' };
  db.settings.rsSync.invoicesCoveredFrom = { stringValue: '' };
  assert.deepEqual([(await go()).linked, Object.keys(db.expenses).length, Object.keys(db.documents).length], [4, 1, 5]);
});

test('რამდენიმე რეისი ერთ ხარჯად, საკომისიოთი და ნომრის გარეშე', async () => {
  sup1();
  manual('a', { amountWithVat: 3001 });
  put('payments', 'pa', { expenseId: 'a', amount: 3000, fee: 1, paymentDate: '2026-12-28', status: 'approved' });
  waybills = [item(1, '901', 500), item(2, '902', 1100), item(3, '903', 1400)];
  const r = await go();
  assert.deepEqual([r.linked, r.review], [3, 0]);
  assert.equal(row('expenses', 'a').vat, 457.63);
});

test('ახლო თარიღის განსხვავებული თანხა — რიგში მინიშნებით; ძველი ხარჯი მინიშნებას არ იწვევს', async () => {
  sup1();
  manual('b', { amountWithVat: 700, invoiceDate: '2026-12-25' });
  waybills = [item(2, '2', 710)];
  await go();
  assert.deepEqual([row('rsWaybills', '2').reason, row('rsWaybills', '2').candidateExpenseId], ['similar', 'b']);
  db = {};
  put('suppliers', 'sup1', { name: 'სს "ბეტონი & კო"', taxId: ' ' });
  manual('old', { supplier: '', amountWithVat: 5, invoiceDate: '2026-10-01' });
  await go();
  assert.equal(row('rsWaybills', '2').reason, 'new');
});

test('ზედნადების ფაქტურა რიგში მეორედ არ დგება და დადასტურების შემდეგ თავისით ებმება', async () => {
  waybills = [wb()];
  invoices = [inv({ nums: ['0912345678'] })];
  assert.equal((await go()).review, 1);
  await approve('1');
  const r = await go();
  assert.deepEqual([r.linked, r.review, row('rsWaybills', 'f50').expenseId], [1, 0, 'rs-1']);
  // გამყიდველმა ნომერი არ მიუთითა
  db = {};
  invoices = [inv({})];
  assert.equal((await go()).review, 1);
  await approve('1');
  assert.equal((await go()).linked, 1);
});

test('ფაქტურა ხელით შეყვანილ ხარჯს ემთხვევა; დრაფტი არ შემოდის; კორექტირება — რიგში; გაუქმება აღინიშნება', async () => {
  sup1();
  manual('a', { amountWithVat: 1180, invoiceDate: '2026-12-20' });
  invoices = [inv({}), inv({ id: 51, status: 0 }), inv({ id: 52, status: 8, k: 50 })];
  const r = await go();
  assert.deepEqual([r.linked, r.review], [1, 1]);
  assert.deepEqual([row('rsWaybills', 'f52').reason, row('rsWaybills', 'f52').candidateExpenseId], ['correction', 'a']);
  invoices[0].status = 3;
  assert.equal((await go()).changed, 1);
  assert.equal(row('expenses', 'a').status, 'Completed');
});

test('ფაქტურებზე წვდომის გარეშე ზედნადებები მაინც შემოდის', async () => {
  invoiceAccess = false;
  waybills = [wb()];
  assert.equal((await go()).review, 1);
  assert.match(row('settings', 'rsSync').lastError, /ანგარიშ-ფაქტურ/);
  assert.equal(row('settings', 'rsSync').invoicesCoveredFrom, undefined);
});

test('შიდა გადაზიდვა, დაბრუნება, შენახული და გაუქმებული არ შემოდის', async () => {
  waybills = [wb({ id: 1, type: 1 }), wb({ id: 2, type: 5 }), wb({ id: 3, status: 0 }), wb({ id: 4, status: -2 })];
  const r = await go();
  assert.deepEqual([r.waybills, r.review], [4, 0]);
  waybills[2].status = 1;
  assert.equal((await go()).review, 1);
  waybills[2].status = -2;
  await go();
  assert.equal(row('rsWaybills', '3').state, 'cancelled', 'გაუქმებული რიგიდან ქრება');
});

test('დადასტურებულის გაუქმება და თანხის ცვლილება; გადახდილს არ ეხება', async () => {
  waybills = [wb(), wb({ id: 2, number: '2', tin: '206000000' }), wb({ id: 3, number: '3', tin: '207000000' })];
  await go();
  for (const k of ['1', '2', '3']) await approve(k);
  put('payments', 'rs-3', { ...row('payments', 'rs-3'), status: 'approved' });
  waybills[0].status = -2;
  waybills[1].amount = 1000;
  waybills[2].amount = 1000;
  assert.equal((await go()).changed, 3);
  assert.deepEqual([row('expenses', 'rs-1').status, row('payments', 'rs-1').status], ['Needs Correction', 'rejected']);
  assert.deepEqual([row('expenses', 'rs-2').amountWithVat, row('payments', 'rs-2').amount], [1000, 1000]);
  assert.deepEqual([row('expenses', 'rs-3').status, row('expenses', 'rs-3').amountWithVat, row('payments', 'rs-3').amount], ['Needs Correction', 1180, 1180]);
  assert.equal((await go()).changed, 0);
});

test('თარიღის მითითების გარეშე იწყებს პროგრამის პირველი ჩანაწერიდან და ძველს ერთხელ კითხულობს', async () => {
  put('payments', 'p', { expenseId: 'zz', amount: 1, paymentDate: '2026-07-20', status: 'approved' });
  waybills = [wb({ created: '2026-07-10T10:00:00', begin: '2026-07-10T10:00:00' }), wb({ id: 2, number: '2', created: '2026-06-01T10:00:00' })];
  const r = await go();
  assert.deepEqual([r.waybills, r.review], [1, 1]);
  calls = [];
  await go();
  assert.ok(calls.filter((c) => c.op === 'get_buyer_waybills').length <= 11);
});

test('არასწორი პაროლი — გასაგები შეცდომა და არაფერი იწერება', async () => {
  auth = false;
  waybills = [wb()];
  await assert.rejects(go, /სერვის-მომხმარებელი არ მიიღო/);
  assert.equal(Object.keys(db.rsWaybills || {}).length, 0);
  await assert.rejects(go, /ფორმატი სავარაუდოდ არასწორია/);
  portalUsers = 2;
  await assert.rejects(go, /პორტალის მომხმარებელია .* \(2\)/);
  portalUsers = 0;
  await assert.rejects(() => run({ su: 'carwash:123456789', sp: 'p', today: TODAY }), /ფორმატი სწორია/);
});
