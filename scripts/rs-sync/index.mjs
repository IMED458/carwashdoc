/**
 * RS.GE → Firestore სინქრონიზაცია. უშვებს .github/workflows/rs-sync.yml.
 * ⚠️ რეპო საჯაროა და Actions-ის ლოგიც საჯაროა: აქ იბეჭდება მხოლოდ რაოდენობები.
 */
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createClient, ping, RsError } from './rs.mjs';
import * as store from './store.mjs';
import { buildRecords, classify, findExisting, findSupplier, ledgerOf, vatOf, windows, STATUS_CORRECTION } from './logic.mjs';

const DAY = 86_400_000;
const LOOKBACK_DAYS = 30; // ამდენ ხანს ვამჩნევთ უკვე შემოსული ზედნადების გაუქმებას/კორექტირებას

const note = (expenseId, text, now) =>
  store.create('comments', `rs-${randomUUID()}`, { expenseId, userName: 'RS.GE', userRole: 'viewer', text, createdAt: now });

export async function run({ su, sp, anonKey, today = new Date() }) {
  const now = today.toISOString();
  const rs = createClient(su, sp);
  if (!(await rs.check())) {
    throw new RsError('RS.GE-მ სერვის-მომხმარებელი არ მიიღო: შეამოწმეთ სახელი/პაროლი და IP შეზღუდვა');
  }

  const [ledgerRows, suppliers, expenses, categories, state] = await Promise.all([
    store.list('rsWaybills'), store.list('suppliers'), store.list('expenses'), store.list('categories'), store.get('settings', 'rsSync'),
  ]);
  const ledger = new Map(ledgerRows.map((r) => [r.id, r]));
  const units = await rs.unitNames().catch(() => new Map());

  const lookback = new Date(today.getTime() - LOOKBACK_DAYS * DAY);
  const start = state?.startDate ? new Date(`${state.startDate}T00:00:00+04:00`) : lookback;
  // საწყისი თარიღი უფრო ადრეა, ვიდრე აქამდე დაფარული პერიოდი → ერთხელ მთლიანად ჩამოვტვირთავთ.
  const backfill = !state?.coveredFrom || start.toISOString() < state.coveredFrom;
  const from = backfill ? start : new Date(Math.max(start.getTime(), lookback.getTime()));

  const seen = new Map();
  for (const [a, b] of windows(from, today)) for (const w of await rs.listBuyer(a, b)) if (w.id) seen.set(String(w.id), w);
  // მომხმარებელმა „შემოტანა" დააჭირა — შეიძლება ფანჯარაში აღარ ხვდებოდეს.
  for (const r of ledgerRows) if (r.state === 'review' && r.decision === 'import' && !seen.has(r.id)) seen.set(r.id, await rs.get(r.id));

  const count = { imported: 0, linked: 0, review: 0, changed: 0, failed: 0 };
  const vatCache = new Map();
  const paysVat = async (tin) => {
    if (!vatCache.has(tin)) vatCache.set(tin, await rs.isVatPayer(tin));
    return vatCache.get(tin);
  };

  async function handle(id, head) {
    const prev = ledger.get(id);
    const kind = classify(head);

    if (prev?.state === 'imported') {
      const docId = prev.expenseId; // ხარჯსა და გადახდას ერთი ID აქვთ (rs-<ზედნადების ID>)
      if (kind === 'void') {
        const pay = await store.get('payments', docId);
        if (pay?.status === 'pending') await store.patch('payments', docId, { status: 'rejected' });
        if (await store.patch('expenses', docId, { status: STATUS_CORRECTION, updatedAt: now })) {
          await note(docId, `ზედნადები №${head.number} RS.GE-ზე გაუქმდა/უარყოფილია.${pay?.status === 'approved' ? ' ⚠️ გადახდა უკვე დადასტურებულია — გადაამოწმეთ.' : ''}`, now);
        }
        await store.patch('rsWaybills', id, { state: 'cancelled', rsStatus: head.status, updatedAt: now });
        count.changed++;
      } else if (kind === 'import' && Math.abs(head.amount - prev.amount) > 0.01) {
        const w = await rs.get(id);
        const pay = await store.get('payments', docId);
        const untouched = pay?.status === 'pending' && Math.abs(pay.amount - prev.amount) <= 0.01;
        const vat = vatOf(w, await paysVat(w.sellerTin));
        const patched = await store.patch('expenses', docId, untouched
          ? { amountWithVat: w.amount, amount: w.amount, vat, amountNoVat: Math.round((w.amount - vat) * 100) / 100, updatedAt: now }
          : { status: STATUS_CORRECTION, updatedAt: now });
        if (untouched) await store.patch('payments', docId, { amount: w.amount });
        if (patched) await note(docId, `ზედნადების თანხა RS.GE-ზე შეიცვალა: ${prev.amount} → ${w.amount} ₾${untouched ? '' : ' — ხელით გადაამოწმეთ, გადახდა უკვე შეცვლილია'}`, now);
        await store.patch('rsWaybills', id, { amount: w.amount, rsStatus: w.status, updatedAt: now });
        count.changed++;
      }
      return;
    }
    if (prev && !(prev.state === 'review' && prev.decision === 'import')) return; // უკვე გადაწყვეტილია
    if (kind !== 'import') return; // გააქტიურებას შემდეგ გაშვებაზე შევამჩნევთ

    if (!prev) {
      const match = findExisting(head, expenses, findSupplier(suppliers, head.sellerTin));
      if (match?.kind === 'exact') {
        await store.create('rsWaybills', id, ledgerOf(head, 'linked', { expenseId: match.expense.id }, now));
        count.linked++;
        return;
      }
      if (match || !(head.amount > 0)) {
        await store.create('rsWaybills', id, ledgerOf(head, 'review', {
          candidateExpenseId: match?.expense.id || '', reason: match ? 'similar' : 'zero',
        }, now));
        count.review++;
        return;
      }
    }

    const w = await rs.get(id);
    const vatPayer = await paysVat(w.sellerTin || head.sellerTin);
    // get_waybill ზოგ ველს (გამყიდველის სტატუსი) არ აბრუნებს — სიიდან ვავსებთ.
    const full = { ...w, sellerTin: w.sellerTin || head.sellerTin, sellerName: w.sellerName || head.sellerName, amount: w.amount || head.amount, date: w.date || head.date };
    const rec = buildRecords(full, { suppliers, expenses, categories, sellerPaysVat: vatPayer, units, now });

    // PDF სასურველია, მაგრამ მის გამო ხარჯი არ უნდა დაიკარგოს.
    try {
      const pdf = anonKey ? await rs.pdf(id) : null;
      if (pdf) {
        rec.document.data.fileUrl = await store.uploadPdf(`documents/${rec.expense.id}/${randomUUID()}.pdf`, pdf, anonKey);
        rec.document.data.fileSize = `${Math.round(pdf.length / 1024)} KB`;
      }
    } catch {
      count.noPdf = (count.noPdf || 0) + 1;
    }

    // ჟურნალი ბოლოს იწერება: შუაში გაწყვეტისას შემდეგი გაშვება უსაფრთხოდ დაასრულებს (ID-ები ფიქსირებულია).
    if (rec.supplier) {
      await store.create('suppliers', rec.supplier.id, rec.supplier.data);
      suppliers.push({ id: rec.supplier.id, ...rec.supplier.data });
    }
    await store.create('expenses', rec.expense.id, rec.expense.data);
    await store.create('payments', rec.payment.id, rec.payment.data);
    await store.create('documents', rec.document.id, rec.document.data);
    expenses.push({ id: rec.expense.id, ...rec.expense.data });
    await store.patch('rsWaybills', id, ledgerOf(full, 'imported', { expenseId: rec.expense.id }, now), false);
    count.imported++;
  }

  for (const [id, head] of seen) {
    try {
      await handle(id, head);
    } catch (e) {
      count.failed++; // ერთი პრობლემური ზედნადები დანარჩენს არ აჩერებს; შემდეგ გაშვებაზე ხელახლა ვცდით
      console.error(`ზედნადების დამუშავება ვერ მოხერხდა: ${e.name} ${e.status || e.code || ''}`);
    }
  }

  await store.patch('settings', 'rsSync', {
    lastRunAt: now, lastSuccessAt: now, lastFound: seen.size, lastImported: count.imported,
    lastError: count.failed ? `${count.failed} ზედნადები ვერ დამუშავდა — შემდეგ გაშვებაზე განმეორდება` : '',
    // თუ რამე ჩავარდა, იგივე პერიოდი თავიდან უნდა გაიაროს.
    ...(backfill && !count.failed ? { coveredFrom: start.toISOString() } : {}),
  }, false);
  return { found: seen.size, ...count };
}

async function main() {
  if (!(await ping())) throw new RsError('RS.GE არ პასუხობს');
  console.log('RS.GE ხელმისაწვდომია.');
  if (process.argv.includes('--ping')) return;
  const su = process.env.RS_SERVICE_USER;
  const sp = process.env.RS_SERVICE_PASSWORD;
  if (!su || !sp) {
    console.log('RS_SERVICE_USER / RS_SERVICE_PASSWORD არ არის მითითებული — სინქრონიზაცია გამოტოვებულია.');
    return;
  }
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
