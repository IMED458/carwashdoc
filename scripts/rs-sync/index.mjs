/**
 * RS.GE → Firestore სინქრონიზაცია: მიღებული ზედნადებები და ანგარიშ-ფაქტურები.
 * ახალ ხარჯს თვითონ არასდროს ქმნის: აყენებს რიგში (`rsWaybills`, state 'review') და მომხმარებელი წყვეტს,
 * სამრეცხაოსია თუ პირადი (src/services/rsApprove.ts). უკვე არსებულ ხარჯს დოკუმენტს თავისით აბამს.
 * უშვებს .github/workflows/rs-sync.yml.
 * ⚠️ რეპო საჯაროა და Actions-ის ლოგიც საჯაროა: აქ იბეჭდება მხოლოდ რაოდენობები.
 */
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createClient, ping, RsError } from './rs.mjs';
import * as store from './store.mjs';
import { digits, findSupplier, matchInvoice, matchWaybills, nameKey, toCandidate } from './match.mjs';
import {
  classifyInvoice, classifyWaybill, documentIdOf, documentOf, fillGaps, label, ledgerOf, round2, waybillVat, windows, STATUS_CORRECTION,
} from './logic.mjs';

const DAY = 86_400_000;
const LOOKBACK_DAYS = 30; // ამდენ ხანს ვამჩნევთ უკვე ნანახი დოკუმენტის გაუქმებას/კორექტირებას
const sum = (list, f) => round2(list.reduce((s, x) => s + f(x), 0));
const same = (a, b) => Math.abs(Number(a) - Number(b)) <= 0.01;

export async function run({ su, sp, anonKey, today = new Date() }) {
  const now = today.toISOString();
  const rs = createClient(su, sp);
  if (!(await rs.check())) throw new RsError(`RS.GE-მ სერვის-მომხმარებელი არ მიიღო. ${await rs.explainRejection()}.`);

  const [ledgerRows, suppliers, expenses, payments, state] = await Promise.all([
    store.list('rsWaybills'), store.list('suppliers'), store.list('expenses'), store.list('payments'), store.get('settings', 'rsSync'),
  ]);
  const ledger = new Map(ledgerRows.map((r) => [r.id, r]));
  const count = { linked: 0, ignored: 0, review: 0, changed: 0, failed: 0 };

  // საწყისი თარიღი: მითითებული, ან პროგრამაში არსებული პირველი ჩანაწერიდან 15 დღით ადრე.
  const lookback = new Date(today.getTime() - LOOKBACK_DAYS * DAY);
  const known = [...expenses.map((e) => e.invoiceDate), ...payments.map((p) => p.paymentDate)].filter((d) => /^\d{4}-\d\d-\d\d$/.test(d || '')).sort();
  const start = state?.startDate
    ? new Date(`${state.startDate}T00:00:00+04:00`)
    : new Date(Math.min(lookback.getTime(), known[0] ? Date.parse(known[0]) - 15 * DAY : Infinity));
  /** უკვე დაფარულ პერიოდს თავიდან აღარ ვკითხულობთ — მხოლოდ ბოლო LOOKBACK_DAYS-ს. */
  const plan = (covered) => {
    const full = !covered || start.toISOString() < covered;
    return { full, from: full ? start : new Date(Math.max(start.getTime(), lookback.getTime())) };
  };

  // --- საერთო მოქმედებები ----------------------------------------------------
  const vatCache = new Map();
  const paysVat = async (tin) => {
    if (!vatCache.has(tin)) vatCache.set(tin, await rs.isVatPayer(tin));
    return vatCache.get(tin);
  };
  const note = (expenseId, text) =>
    store.create('comments', `rs-${randomUUID()}`, { expenseId, userName: 'RS.GE', userRole: 'viewer', text, createdAt: now });
  const save = async (d, st, extra = {}) => {
    const row = ledgerOf(d, st, extra, now);
    await store.patch('rsWaybills', d.key, row, false);
    ledger.set(d.key, { id: d.key, ...row });
  };
  const guard = async (fn) => {
    try {
      await fn();
    } catch (e) {
      count.failed++; // ერთი პრობლემური დოკუმენტი დანარჩენს არ აჩერებს; შემდეგ გაშვებაზე ხელახლა ვცდით
      console.error(`დოკუმენტის დამუშავება ვერ მოხერხდა: ${e.name} ${e.status || e.code || ''}`);
    }
  };
  const sameSupplier = (e, d) => {
    const s = findSupplier(suppliers, d.sellerTin, d.sellerName);
    const names = new Set([nameKey(d.sellerName), nameKey(s?.name)].filter(Boolean));
    return (!!s && e.supplierId === s.id) || names.has(nameKey(e.supplier)) || names.has(nameKey(e.supplierId));
  };
  /** მიმწოდებლის ბარათზე ავსებს მხოლოდ იმას, რაც აკლია. */
  async function enrichSupplier(d, vatPayer) {
    const s = findSupplier(suppliers, d.sellerTin, d.sellerName);
    if (!s) return;
    const patch = { ...(digits(s.taxId) ? {} : { taxId: d.sellerTin }), ...(vatPayer && !s.paysVat ? { paysVat: true } : {}) };
    if (Object.keys(patch).length && (await store.patch('suppliers', s.id, patch))) Object.assign(s, patch);
  }
  /** ზედნადების PDF; null თუ ვერ მოხერხდა — მის გამო რეგისტრაცია არ უნდა ჩავარდეს. */
  async function pdfOf(key, expenseId) {
    try {
      const pdf = await rs.pdf(key);
      return pdf && { url: await store.uploadPdf(`documents/${expenseId}/${randomUUID()}.pdf`, pdf, anonKey), size: `${Math.round(pdf.length / 1024)} KB` };
    } catch {
      count.noPdf = (count.noPdf || 0) + 1;
      return null;
    }
  }
  async function attach(d, expenseId) {
    const file = d.kind === 'waybill' && anonKey ? await pdfOf(d.key, expenseId) : null;
    await store.create('documents', documentIdOf(d.key, expenseId), documentOf(d, expenseId, file, now));
  }
  async function link(docs, expenseIds) {
    for (const expenseId of expenseIds) {
      const e = expenses.find((x) => x.id === expenseId);
      if (!e) continue;
      for (const d of docs) await attach(d, expenseId);
      const covers = expenseIds.length === 1 && toCandidate(e, payments).amounts.includes(Math.round(sum(docs, (d) => d.amount) * 100));
      const patch = e.source === 'rs' ? {} : fillGaps(e, docs, covers ? sum(docs, (d) => d.vat) : 0);
      if (Object.keys(patch).length && (await store.patch('expenses', expenseId, { ...patch, updatedAt: now }))) Object.assign(e, patch);
      await note(expenseId, `RS.GE-დან მიება: ${docs.map(label).join(', ')}`);
    }
    for (const d of docs) {
      await enrichSupplier(d, d.vatPayer);
      await save(d, 'linked', { expenseId: expenseIds[0], expenseIds: expenseIds.join(',') });
      count.linked++;
    }
  }
  /** რიგში ჩაყენება. მუდმივად გამოტოვებული მიმწოდებელი რიგშიც არ ხვდება. */
  const ignoredTins = new Set(String(state?.ignoredTins || '').split(',').filter(Boolean));
  async function toReview(d, reason, candidate) {
    if (ignoredTins.has(digits(d.sellerTin))) {
      await save(d, 'ignored');
      count.ignored++;
      return;
    }
    await save(d, 'review', { reason, candidateExpenseId: candidate || '' });
    count.review++;
  }
  /** უკვე რეგისტრირებული დოკუმენტი RS.GE-ზე გაუქმდა. */
  async function voided(d, prev) {
    if (prev.state === 'imported') {
      const pay = await store.get('payments', prev.expenseId);
      if (pay?.status === 'pending') await store.patch('payments', prev.expenseId, { status: 'rejected' });
      if (await store.patch('expenses', prev.expenseId, { status: STATUS_CORRECTION, updatedAt: now })) {
        await note(prev.expenseId, `${label(d)} RS.GE-ზე გაუქმდა ან ჩანაცვლდა.${pay?.status === 'approved' ? ' ⚠️ გადახდა უკვე დადასტურებულია — გადაამოწმეთ.' : ''}`);
      }
    } else if (prev.state === 'linked') {
      for (const id of String(prev.expenseIds || prev.expenseId).split(',')) await note(id, `⚠️ ${label(d)} RS.GE-ზე გაუქმდა ან ჩანაცვლდა — გადაამოწმეთ.`);
    }
    await store.patch('rsWaybills', d.key, { state: 'cancelled', rsStatus: d.status, updatedAt: now });
    prev.state = 'cancelled';
    count.changed++;
  }

  // --- ზედნადებები -----------------------------------------------------------
  const units = await rs.unitNames().catch(() => new Map());
  async function waybillDoc(h) {
    const w = await rs.get(h.key);
    const vatPayer = await paysVat(h.sellerTin || w.sellerTin);
    const route = [w.startAddress, w.endAddress].filter(Boolean).join(' → ');
    const d = {
      ...h, sellerTin: h.sellerTin || w.sellerTin, sellerName: h.sellerName || w.sellerName, amount: w.amount || h.amount, date: h.date || w.date, vatPayer,
      goods: w.goods.map((g) => ({ name: g.name, quantity: g.quantity, unit: `${g.unitTxt || units.get(g.unitId) || ''} × ${g.price}`, amount: g.amount })),
      extra: [route && `მარშრუტი: ${route}`, w.carNumber && `ავტომობილი: ${w.carNumber}`].filter(Boolean),
    };
    d.vat = waybillVat({ goods: w.goods, amount: d.amount }, vatPayer);
    return d;
  }
  const wPlan = plan(state?.coveredFrom);
  const heads = new Map();
  for (const [a, b] of windows(wPlan.from, today)) {
    for (const w of await rs.listBuyer(a, b)) if (w.id) heads.set(String(w.id), { ...w, key: String(w.id), kind: 'waybill' });
  }
  const fresh = [];
  for (const h of heads.values()) {
    const prev = ledger.get(h.key);
    const kind = classifyWaybill(h);
    if (!prev) {
      if (kind === 'import') fresh.push(h); // გაუაქტიურებელს შემდეგ გაშვებაზე შევამჩნევთ
    } else if (kind === 'void' && prev.state !== 'cancelled') await guard(() => voided(h, prev));
    else if (kind === 'import' && !same(h.amount, prev.amount)) {
      await guard(async () => (['review', 'ignored'].includes(prev.state) ? save(await waybillDoc(h), prev.state) : amountChanged(h, prev)));
    }
  }
  async function amountChanged(h, prev) {
    const text = `${label(h)}: თანხა RS.GE-ზე შეიცვალა ${prev.amount} → ${h.amount} ₾`;
    const pay = prev.state === 'imported' ? await store.get('payments', prev.expenseId) : null;
    if (pay?.status === 'pending' && same(pay.amount, prev.amount)) {
      const d = await waybillDoc(h);
      await store.patch('expenses', prev.expenseId, { amountWithVat: d.amount, amount: d.amount, vat: d.vat, amountNoVat: round2(d.amount - d.vat), updatedAt: now });
      await store.patch('payments', prev.expenseId, { amount: d.amount });
      await note(prev.expenseId, text);
    } else {
      if (prev.state === 'imported') await store.patch('expenses', prev.expenseId, { status: STATUS_CORRECTION, updatedAt: now });
      for (const id of String(prev.expenseIds || prev.expenseId).split(',')) await note(id, `${text} — ხელით გადაამოწმეთ`);
    }
    await store.patch('rsWaybills', h.key, { amount: h.amount, rsStatus: h.status, updatedAt: now });
    count.changed++;
  }

  const linkedRows = (kind) => [...ledger.values()].filter((r) => (r.kind || 'waybill') === kind && ['linked', 'imported'].includes(r.state));
  const idsOf = (r) => String(r.expenseIds || r.expenseId || '').split(',').filter(Boolean);
  const groups = new Map();
  for (const h of fresh) groups.set(h.sellerTin, [...(groups.get(h.sellerTin) || []), h]);
  for (const docs of groups.values()) {
    const already = (id) => sum(linkedRows('waybill').filter((r) => idsOf(r).includes(id)), (r) => r.amount);
    const open = expenses
      .filter((e) => e.source !== 'rs' && sameSupplier(e, docs[0]))
      .map((e) => toCandidate(e, payments, already(e.id)))
      .filter((c) => c.amounts.length);
    const actions = matchWaybills(docs.map((d) => ({ ...d, id: d.key })), open);
    const links = new Map();
    for (const h of docs.sort((a, b) => a.date.localeCompare(b.date))) {
      const a = actions.get(h.key);
      if (a.action === 'link') links.set(a.expenseId, [...(links.get(a.expenseId) || []), h]);
      else await guard(async () => toReview(await waybillDoc(h), a.action === 'review' ? 'similar' : 'new', a.expenseId));
    }
    for (const [expenseId, list] of links) {
      await guard(async () => {
        const full = [];
        for (const h of list) full.push(await waybillDoc(h));
        await link(full, [expenseId]);
      });
    }
  }

  // --- ანგარიშ-ფაქტურები ------------------------------------------------------
  const failedBefore = count.failed;
  let invoiceError = '';
  let invoicesSeen = 0;
  const iPlan = plan(state?.invoicesCoveredFrom);
  try {
    const inv = await rs.invoices();
    const invoiceDoc = async (h) => {
      const goods = await inv.goods(h.key.slice(1));
      const seller = h.sellerTin ? { tin: h.sellerTin, name: h.sellerName } : await inv.seller(h.sellerUnId);
      const vat = sum(goods, (g) => g.vat);
      return { ...h, sellerTin: seller.tin, sellerName: seller.name, goods, vat, vatPayer: vat > 0, amount: sum(goods, (g) => g.amount) };
    };
    const list = new Map();
    for (const [a, b] of windows(iPlan.from, today, 30 * 24)) for (const i of await inv.list(a, b)) list.set(`f${i.id}`, { ...i, key: `f${i.id}`, kind: 'invoice' });
    invoicesSeen = list.size;
    for (const h of [...list.values()].sort((a, b) => a.date.localeCompare(b.date))) {
      await guard(async () => {
        const prev = ledger.get(h.key);
        const kind = classifyInvoice(h);
        if (prev) {
          if (kind === 'void' && prev.state !== 'cancelled') await voided(h, prev);
          return;
        }
        if (kind !== 'import' && kind !== 'correction') return;
        const d = await invoiceDoc(h);
        if (kind === 'correction') return toReview(d, 'correction', ledger.get(`f${h.correctedId}`)?.expenseId);
        const waybillNumbers = await inv.waybillNumbers(h.id);
        // ფაქტურა ზედნადებებზეა გამოწერილი → იმავე შესყიდვის მეორე დოკუმენტია და არა ახალი ხარჯი.
        const nums = new Set(waybillNumbers.map((n) => digits(n).replace(/^0+/, '')).filter(Boolean));
        const covered = [...ledger.values()].filter((r) => (r.kind || 'waybill') === 'waybill' && nums.has(digits(r.number).replace(/^0+/, '')));
        if (covered.some((r) => r.state === 'review')) return; // ჯერ ზედნადები უნდა გადაწყდეს
        const ids = [...new Set(covered.flatMap(idsOf))];
        if (ids.length) return link([d], ids);
        if (covered.length && covered.every((r) => r.state === 'ignored')) {
          count.ignored++;
          return save(d, 'ignored'); // პირადი შესყიდვის ფაქტურაც პირადია
        }
        // გამყიდველმა ზედნადები არ მიუთითა, მაგრამ იგივე თანხის ზედნადები რიგში დგას → ველოდებით გადაწყვეტილებას.
        if ([...ledger.values()].some((r) => r.state === 'review' && r.kind !== 'invoice' && r.sellerTin === d.sellerTin && same(r.amount, d.amount))) return;
        const used = new Set(linkedRows('invoice').flatMap(idsOf));
        const m = matchInvoice({ ...d, waybillNumbers }, expenses.filter((e) => !used.has(e.id) && sameSupplier(e, d)).map((e) => toCandidate(e, payments)));
        if (m.action === 'link') return link([d], m.expenseIds);
        if (m.action === 'review') return toReview(d, 'similar', m.expenseIds[0]);
        return toReview(d, 'new');
      });
    }
  } catch (e) {
    invoiceError = `ანგარიშ-ფაქტურები ვერ წამოვიდა: ${e instanceof RsError ? e.message : 'შიდა შეცდომა'}`;
    console.error(`ანგარიშ-ფაქტურები: ${e.name} ${e.code || ''}`);
  }

  // მომხმარებლის დადასტურებულ ხარჯებს PDF აქ ემატება (ბრაუზერს RS.GE-ზე წვდომა არ აქვს).
  if (anonKey) {
    for (const r of [...ledger.values()].filter((x) => x.needsPdf)) {
      await guard(async () => {
        const file = r.kind === 'waybill' ? await pdfOf(r.id, r.expenseId) : null;
        if (file) await store.patch('documents', documentIdOf(r.id, r.expenseId), { fileUrl: file.url, fileSize: file.size, comment: '' });
        if (file || r.kind !== 'waybill') await store.patch('rsWaybills', r.id, { needsPdf: false });
      });
    }
  }

  await store.patch('settings', 'rsSync', {
    lastRunAt: now, lastSuccessAt: now, lastFound: heads.size, lastInvoices: invoicesSeen, lastQueued: count.review, lastLinked: count.linked,
    lastError: [count.failed ? `${count.failed} დოკუმენტი ვერ დამუშავდა — შემდეგ გაშვებაზე განმეორდება.` : '', invoiceError].filter(Boolean).join(' '),
    // თუ რამე ჩავარდა, იგივე პერიოდი თავიდან უნდა გაიაროს.
    ...(wPlan.full && !failedBefore ? { coveredFrom: start.toISOString() } : {}),
    ...(iPlan.full && !invoiceError && count.failed === failedBefore ? { invoicesCoveredFrom: start.toISOString() } : {}),
  }, false);
  return { waybills: heads.size, invoices: invoicesSeen, ...count, ...(invoiceError ? { invoiceError: true } : {}) };
}

async function main() {
  await ping();
  console.log('RS.GE ხელმისაწვდომია.');
  if (process.argv.includes('--ping')) return;
  const su = process.env.RS_SERVICE_USER?.trim();
  const sp = process.env.RS_SERVICE_PASSWORD?.replace(/[\r\n]+$/, ''); // ჩასმისას შემთხვევით მოყოლილი ხაზის გადატანა
  if (!su || !sp) {
    console.log('RS_SERVICE_USER / RS_SERVICE_PASSWORD არ არის მითითებული — სინქრონიზაცია გამოტოვებულია.');
    return;
  }
  if (!process.env.FIREBASE_SYNC_PASSWORD) throw new Error('აკლია სეკრეტი FIREBASE_SYNC_PASSWORD — ბაზა დახურულია და სინქრონიზაცია ვერ ჩაწერს');
  await store.signIn(process.env.FIREBASE_SYNC_PASSWORD.trim());
  const cfg = await readFile(new URL('../../src/config/supabase.ts', import.meta.url), 'utf8');
  const anonKey = /'(eyJ[\w.-]+)'/.exec(cfg)?.[1];
  try {
    console.log('შედეგი:', JSON.stringify(await run({ su, sp, anonKey })));
  } catch (e) {
    const now = new Date().toISOString();
    await store.patch('settings', 'rsSync', { lastRunAt: now, lastError: e instanceof RsError ? e.message : 'სინქრონიზაცია ვერ შესრულდა' }, false).catch(() => {});
    throw e;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => {
    console.error(`${e.name}: ${e.message}`);
    process.exitCode = 1;
  });
}
