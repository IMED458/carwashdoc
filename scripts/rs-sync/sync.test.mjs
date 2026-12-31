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

test('ახალი ზედნადები ქმნის მიმწოდებელს, ხარჯს, დასაზუსტებელ გადახდას და PDF-ს', async () => {
  waybills = [wb()];
  const r = await go();
  assert.deepEqual([r.imported, r.failed], [1, 0]);
  const s = row('suppliers', 'rs-205123456');
  assert.deepEqual([s.name, s.taxId, s.type, s.paysVat], ['შპს ბეტონი & კო', '205123456', 'company', true]);
  const e = row('expenses', 'rs-1');
  assert.deepEqual([e.amountWithVat, e.vat, e.amountNoVat, e.status, e.invoiceNumber, e.invoiceDate, e.supplierId], [1180, 180, 1000, 'Payment To Clarify', '0912345678', '2026-12-29', 'rs-205123456']);
  assert.match(e.description, /ბეტონი B25 — 10 მ3 × 118 = 1180 ₾/);
  assert.match(e.description, /თბილისი → თელავი/);
  const p = row('payments', 'rs-1');
  assert.deepEqual([p.status, p.amount, p.expenseId, p.paymentDate], ['pending', 1180, 'rs-1', '']);
  assert.ok(row('documents', 'rs-1-rs-1').fileUrl.includes('/public/documents/documents/rs-1/'));
  assert.equal(uploads.length, 1);
});

test('განმეორებითი გაშვება დუბლს არ ქმნის; წაშლილი ხარჯი უკან არ ბრუნდება', async () => {
  waybills = [wb()];
  await go();
  delete db.expenses['rs-1'];
  delete db.payments['rs-1'];
  delete db.documents['rs-1-rs-1'];
  const r = await go();
  assert.equal(r.imported, 0);
  assert.equal(row('expenses', 'rs-1'), undefined);
});

test('არსებულ მიმწოდებელს იყენებს და მის კატეგორიას იღებს', async () => {
  put('suppliers', 'sup1', { name: 'ბეტონი', taxId: '205 123 456' });
  put('expenses', 'old', { supplierId: 'sup1', categoryId: 'cat-concrete', category: 'ბეტონი', amountWithVat: 5, invoiceDate: '2026-01-01', createdAt: '2026-01-01' });
  waybills = [wb()];
  await go();
  assert.equal(Object.keys(db.suppliers).length, 1);
  assert.deepEqual([row('expenses', 'rs-1').supplierId, row('expenses', 'rs-1').categoryId], ['sup1', 'cat-concrete']);
});

const manual = (id, o) => put('expenses', id, { supplierId: 'sup1', supplier: 'შპს ბეტონი', status: 'Completed', ...o });
const sup1 = () => put('suppliers', 'sup1', { name: 'შპს ბეტონი', taxId: '205123456' });

test('ხელით შეყვანილი ხარჯი: ზედნადები მიება, ცარიელი ველები შეივსო, შეყვანილი არ შეიცვალა', async () => {
  sup1();
  manual('a', { amountWithVat: 1180, vat: 0, invoiceNumber: 'ბანკი 777' });
  put('payments', 'pa', { expenseId: 'a', amount: 1180, paymentDate: '2026-12-27', status: 'approved' });
  waybills = [wb()];
  const r = await go();
  assert.deepEqual([r.linked, r.imported], [1, 0]);
  const e = row('expenses', 'a');
  assert.deepEqual([e.vat, e.amountNoVat, e.invoiceDate, e.invoiceNumber, e.amountWithVat, e.status], [180, 1000, '2026-12-29', 'ბანკი 777', 1180, 'Completed']);
  assert.equal(Object.keys(db.payments).length, 1);
  assert.equal(Object.keys(db.documents).length, 1);
  assert.equal(row('suppliers', 'sup1').paysVat, true);
  assert.equal((await go()).linked, 0);
});

test('ბეტონის რამდენიმე რეისი ერთ ხარჯად იყო შეყვანილი (საკომისიოთი) — ყველა მას მიება', async () => {
  sup1();
  manual('a', { amountWithVat: 3001 });
  put('payments', 'pa', { expenseId: 'a', amount: 3000, fee: 1, paymentDate: '2026-12-28', status: 'approved' });
  waybills = [500, 1100, 1400].map((amount, i) => wb({ id: i + 1, number: `90${i}`, amount, goods: [['ბეტონი', 1, amount, amount, 0]] }));
  const r = await go();
  assert.deepEqual([r.linked, r.imported, r.review], [3, 0, 0]);
  assert.equal(row('expenses', 'a').vat, 457.63);
});

test('ვერ დამთხვეული ახლო ხარჯი — განხილვა; გადაწყვეტილებას შემდეგი გაშვება ასრულებს', async () => {
  sup1();
  manual('b', { amountWithVat: 700, invoiceDate: '2026-12-25' });
  waybills = [wb({ id: 2, amount: 710, goods: [['ქვიშა', 1, 710, 710, 0]] }), wb({ id: 3, number: '3', amount: 720, goods: [['ღორღი', 1, 720, 720, 0]] })];
  assert.equal((await go()).review, 2);
  assert.equal(row('rsWaybills', '2').candidateExpenseId, 'b');
  db.rsWaybills['2'].decision = { stringValue: 'import' };
  Object.assign(db.rsWaybills['3'], { decision: { stringValue: 'link' }, expenseId: { stringValue: 'b' } });
  const r = await go();
  assert.deepEqual([r.imported, r.linked, r.failed], [1, 1, 0]);
  assert.deepEqual([row('rsWaybills', '2').state, row('rsWaybills', '3').state], ['imported', 'linked']);
  assert.ok(row('documents', 'rs-3-b'));
});

test('ძველი ხარჯი (2 თვის წინ) ახალ შესყიდვას არ აჩერებს; კოდის გარეშე მიმწოდებელი სახელით იპოვება', async () => {
  put('suppliers', 'sup1', { name: 'სს "ბეტონი & კო"', taxId: ' ' });
  manual('old', { supplier: '', amountWithVat: 5, invoiceDate: '2026-10-01', categoryId: 'c', category: 'ც' });
  waybills = [wb()];
  assert.equal((await go()).imported, 1);
  assert.equal(Object.keys(db.suppliers).length, 1);
  assert.equal(row('suppliers', 'sup1').taxId, '205123456');
});

test('ფაქტურა ზედნადების გარეშე (მომსახურება) ახალი ხარჯია', async () => {
  invoices = [inv({ un: 88 })];
  assert.equal((await go()).imported, 1);
  const e = row('expenses', 'rs-f50');
  assert.deepEqual([e.amountWithVat, e.vat, e.invoiceNumber, e.supplier, e.title], [1180, 180, 'ეა-01 1234', 'შპს სერვისი', 'მომსახურება']);
  assert.deepEqual([row('payments', 'rs-f50').status, row('documents', 'rs-f50-rs-f50').docType], ['pending', 'invoice']);
  assert.equal((await go()).imported, 0);
});

test('ზედნადები და მისი ფაქტურა ერთი ხარჯია — ნომრითაც და ნომრის გარეშეც', async () => {
  waybills = [wb()];
  invoices = [inv({ nums: ['0912345678'] })];
  assert.deepEqual([(await go()).imported, Object.keys(db.expenses).length, Object.keys(db.documents).length], [1, 1, 2]);
  db = {};
  waybills = [wb({ amount: 500, goods: [['ა', 1, 500, 500, 0]] }), wb({ id: 2, number: '22', amount: 680, goods: [['ბ', 1, 680, 680, 0]] })];
  invoices = [inv({})]; // გამყიდველმა ზედნადებები არ მიაბა; 500 + 680 = 1180
  const r = await go();
  assert.deepEqual([r.imported, r.linked, Object.keys(db.expenses).length], [2, 1, 2]);
});

test('ფაქტურა ხელით შეყვანილ ხარჯს ემთხვევა; დრაფტი არ შემოდის; კორექტირება — განხილვა; გაუქმება აღინიშნება', async () => {
  sup1();
  manual('a', { amountWithVat: 1180, invoiceDate: '2026-12-20' });
  invoices = [inv({}), inv({ id: 51, status: 0 }), inv({ id: 52, status: 8, k: 50 })];
  const r = await go();
  assert.deepEqual([r.linked, r.imported, r.review], [1, 0, 1]);
  assert.equal(row('rsWaybills', 'f52').candidateExpenseId, 'a');
  invoices[0].status = 3;
  assert.equal((await go()).changed, 1);
  assert.equal(row('expenses', 'a').status, 'Completed');
});

test('ფაქტურებზე წვდომის გარეშე ზედნადებები მაინც შემოდის', async () => {
  invoiceAccess = false;
  waybills = [wb()];
  assert.equal((await go()).imported, 1);
  assert.match(row('settings', 'rsSync').lastError, /ანგარიშ-ფაქტურ/);
  assert.equal(row('settings', 'rsSync').invoicesCoveredFrom, undefined);
});

test('თარიღის მითითების გარეშე იწყებს პროგრამის პირველი ჩანაწერიდან', async () => {
  put('payments', 'p', { expenseId: 'zz', amount: 1, paymentDate: '2026-07-20', status: 'approved' });
  waybills = [wb({ created: '2026-07-10T10:00:00', begin: '2026-07-10T10:00:00' }), wb({ id: 2, number: '2', created: '2026-06-01T10:00:00' })];
  const r = await go();
  assert.deepEqual([r.waybills, r.imported], [1, 1]);
});

test('ერთი მიმწოდებლის ორი ერთნაირი ზედნადები ორივე შემოდის', async () => {
  waybills = [wb(), wb({ id: 2, number: '0900000002' })];
  assert.equal((await go()).imported, 2);
});

test('შიდა გადაზიდვა, დაბრუნება, შენახული და გაუქმებული არ შემოდის', async () => {
  waybills = [wb({ id: 1, type: 1 }), wb({ id: 2, type: 5 }), wb({ id: 3, status: 0 }), wb({ id: 4, status: -2 })];
  const r = await go();
  assert.equal(r.waybills, 4);
  assert.equal(r.imported, 0);
  waybills[2].status = 1;
  assert.equal((await go()).imported, 1);
});

test('გაუქმება და თანხის ცვლილება; დადასტურებულ გადახდას არ ეხება', async () => {
  waybills = [wb(), wb({ id: 2, number: '2', tin: '206000000' }), wb({ id: 3, number: '3', tin: '207000000' })];
  await go();
  put('payments', 'rs-3', { ...row('payments', 'rs-3'), status: 'approved' });
  waybills[0].status = -2;
  waybills[1].amount = 1000;
  waybills[2].amount = 1000;
  // გადახდების ID იგივეა, რაც ხარჯის
  assert.equal((await go()).changed, 3);
  assert.deepEqual([row('expenses', 'rs-1').status, row('payments', 'rs-1').status], ['Needs Correction', 'rejected']);
  assert.deepEqual([row('expenses', 'rs-2').amountWithVat, row('payments', 'rs-2').amount], [1000, 1000]);
  assert.deepEqual([row('expenses', 'rs-3').status, row('expenses', 'rs-3').amountWithVat, row('payments', 'rs-3').amount], ['Needs Correction', 1180, 1180]);
  assert.equal((await go()).changed, 0);
});

test('საწყისი თარიღი: ძველს ტვირთავს ერთხელ', async () => {
  put('settings', 'rsSync', { startDate: '2026-06-01' });
  waybills = [wb({ created: '2026-06-02T10:00:00', begin: '2026-06-02T10:00:00' }), wb({ id: 2, number: '9', created: '2026-05-20T10:00:00' })];
  assert.equal((await go()).imported, 1);
  calls = [];
  await go();
  assert.ok(calls.filter((c) => c.op === 'get_buyer_waybills').length <= 11 && calls.filter((c) => c.op === 'get_buyer_invoices').length <= 2);
});

test('არასწორი პაროლი — გასაგები შეცდომა და არაფერი იწერება', async () => {
  auth = false;
  waybills = [wb()];
  await assert.rejects(go, /სერვის-მომხმარებელი არ მიიღო/);
  assert.equal(db.expenses, undefined);
  await assert.rejects(go, /ფორმატი სავარაუდოდ არასწორია/);
  portalUsers = 2;
  await assert.rejects(go, /პორტალის მომხმარებელია .* \(2\)/);
  portalUsers = 0;
  await assert.rejects(() => run({ su: 'carwash:20001037617', sp: 'p', today: TODAY }), /ფორმატი სწორია/);
});
