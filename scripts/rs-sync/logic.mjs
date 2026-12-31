/** წესები: რომელი დოკუმენტი რეგისტრირდება და რა ჩანაწერებით. ქსელის გარეშე — ადვილად იტესტება. */
import { digits, findSupplier, nameKey } from './match.mjs';

export const STATUS_CLARIFY = 'Payment To Clarify';
export const STATUS_CORRECTION = 'Needs Correction';
export const round2 = (n) => Math.round(n * 100) / 100;

/** 2 ტრანსპორტირებით, 3 ტრანსპორტირების გარეშე, 6 ქვე-ზედნადები. შიდა გადაზიდვა (1), დისტრიბუციის მშობელი (4) და დაბრუნება (5) შესყიდვა არ არის. */
const PURCHASE_TYPES = new Set([2, 3, 6]);

/** 'import' | 'wait' (ჯერ არ გააქტიურებულა) | 'skip' (შესყიდვა არ არის) | 'void' (გაუქმებული/უარყოფილი) */
export function classifyWaybill(w) {
  if (!PURCHASE_TYPES.has(w.type)) return 'skip';
  if (w.status < 0 || w.confirmed === -1) return 'void';
  return w.status === 1 || w.status === 2 ? 'import' : 'wait';
}

/** ფაქტურა: 1 გამოგზავნილი, 2 დადასტურებული; 5/8 კორექტირება; 3 ჩანაცვლებული, 6/7 გაუქმება; 0/4 გამყიდველის დრაფტი. */
export function classifyInvoice(i) {
  if (i.status === 1 || i.status === 2) return 'import';
  if (i.status === 5 || i.status === 8) return 'correction';
  return i.status === 3 || i.status === 7 || i.status < 0 ? 'void' : 'wait';
}

export function waybillVat(w, sellerPaysVat) {
  if (!sellerPaysVat) return 0;
  const taxable = w.goods.filter((g) => g.vatType === 0).reduce((s, g) => s + g.amount, 0);
  return round2((Math.min(taxable, w.amount) * 18) / 118);
}

/** კატეგორია: იგივე მიმწოდებლის ბოლო ხარჯიდან, თუ არა — „სხვა". */
function pickCategory(supplierId, supplierName, expenses, categories) {
  const last = expenses
    .filter((e) => (e.supplierId === supplierId || nameKey(e.supplier) === nameKey(supplierName)) && (e.categoryId || e.category))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
  if (last) return { categoryId: last.categoryId || last.category, category: last.category || last.categoryId, guessed: true };
  if (!categories.length) return { categoryId: 'cat-other', category: 'სხვა', guessed: false };
  const other = categories.find((c) => c.name === 'სხვა');
  return { categoryId: other?.id || 'სხვა', category: 'სხვა', guessed: false };
}

export const goodsLines = (goods) =>
  goods.map((g) => `${g.name} — ${g.quantity} ${g.unit || ''} = ${g.amount} ₾`.replace(/\s+/g, ' '));

/** RS.GE დოკუმენტის დასახელება ტექსტებისთვის. */
export const label = (d) => (d.kind === 'invoice' ? `ანგარიშ-ფაქტურა ${d.number}` : `ზედნადები №${d.number}`);

/**
 * ახალი ხარჯის ჩანაწერები.
 * d: { key, kind, number, sellerTin, sellerName, amount, vat, date, goods:[{name,quantity,unit,amount}], extra:[string] }
 */
export function buildRecords(d, { suppliers, expenses, categories, sellerPaysVat, now }) {
  const existing = findSupplier(suppliers, d.sellerTin, d.sellerName);
  const supplierId = existing?.id || `rs-${digits(d.sellerTin)}`;
  const supplierName = existing?.name || d.sellerName || d.sellerTin;
  const cat = pickCategory(supplierId, supplierName, expenses, categories);
  const names = d.goods.map((g) => g.name).filter(Boolean);
  const title = names.length
    ? names.slice(0, 2).join(', ') + (names.length > 2 ? ` და კიდევ ${names.length - 2}` : '')
    : label(d);
  const id = `rs-${d.key}`;
  return {
    supplier: existing
      ? null
      : {
          id: supplierId,
          data: {
            name: supplierName,
            // 9 ციფრი — იურიდიული პირი; 11 — ფიზ. პირი/ი.მ. (RS.GE დოკუმენტს, წესით, ი.მ. წერს).
            type: digits(d.sellerTin).length === 9 ? 'company' : 'entrepreneur',
            taxId: d.sellerTin, phone: '', email: '', iban: '',
            paysVat: sellerPaysVat, paysIncomeTax: false, paysPension: false,
            source: 'rs', createdAt: now,
          },
        },
    expense: {
      id,
      data: {
        title, description: [...goodsLines(d.goods), ...(d.extra || [])].join('\n'),
        categoryId: cat.categoryId, category: cat.category,
        supplierId, supplier: supplierName,
        invoiceNumber: d.number, invoiceDate: d.date, date: d.date,
        amountNoVat: round2(d.amount - d.vat), vat: d.vat, amountWithVat: d.amount, amount: d.amount,
        responsiblePerson: '', projectStage: '',
        internalComment: cat.guessed ? '' : 'RS.GE-დან ავტომატურად — კატეგორია დასაზუსტებელია',
        status: STATUS_CLARIFY, source: 'rs', rsKey: d.key,
        createdAt: now, createdBy: 'rs-sync', createdByName: 'RS.GE', updatedAt: now, updatedBy: 'rs-sync',
      },
    },
    payment: {
      id,
      data: {
        expenseId: id, amount: d.amount, fee: 0,
        paymentDate: '', date: '', waybillDate: d.date,
        paymentMethod: 'bank', method: 'bank', payerAccount: '',
        recipientName: supplierName, purpose: label(d),
        status: 'pending', source: 'rs', createdAt: now,
      },
    },
  };
}

export const documentOf = (d, expenseId, file, now) => ({
  expenseId, docType: d.kind, docNumber: d.number, docDate: d.date,
  fileName: `${label(d)}.pdf`, fileUrl: file?.url || '', fileSize: file?.size || '', fileType: 'application/pdf',
  uploadDate: now, uploadedBy: 'RS.GE', status: 'active', amount: d.amount, checksum: '', version: 1,
  comment: file ? '' : 'ფაილი ინახება RS.GE-ზე',
});

/** ხელით შეყვანილი ხარჯის შესავსები ველები — მხოლოდ ცარიელი; შეყვანილს არასდროს ცვლის. */
export function fillGaps(expense, docs, vatTotal) {
  const patch = {};
  const total = Number(expense.amountWithVat ?? expense.amount ?? 0);
  if (!expense.invoiceDate) patch.invoiceDate = docs[0].date;
  if (!expense.invoiceNumber) patch.invoiceNumber = docs.map((d) => d.number).join(', ');
  if (!expense.description) patch.description = docs.flatMap((d) => goodsLines(d.goods)).join('\n');
  if (!Number(expense.vat) && vatTotal > 0 && vatTotal < total) {
    patch.vat = round2(vatTotal);
    patch.amountNoVat = round2(total - vatTotal);
  }
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v));
}

/** ჟურნალის ჩანაწერი. `detail` — ყველაფერი, რაც დადასტურებისას ხარჯის შესაქმნელად დაგვჭირდება. */
export const ledgerOf = (d, state, extra, now) => ({
  kind: d.kind, number: d.number, sellerTin: d.sellerTin, sellerName: d.sellerName,
  amount: d.amount, date: d.date, rsStatus: d.status, state, updatedAt: now,
  detail: JSON.stringify({ goods: d.goods, extra: d.extra || [], vat: d.vat, vatPayer: !!d.vatPayer }),
  ...extra,
});

/** ჟურნალის ჩანაწერიდან დოკუმენტის აღდგენა (buildRecords/documentOf-ისთვის). */
export const fromLedger = (row) => ({
  key: row.id, kind: row.kind || 'waybill', number: row.number, sellerTin: row.sellerTin, sellerName: row.sellerName,
  amount: row.amount, date: row.date, status: row.rsStatus, goods: [], extra: [], vat: 0, vatPayer: false,
  ...JSON.parse(row.detail || '{}'),
});

export const documentIdOf = (key, expenseId) => `rs-${key}-${expenseId}`.slice(0, 200);

/** დროის დაყოფა ფანჯრებად (RS.GE ზედნადებებზე მაქს. 72 საათს უშვებს). */
export function windows(from, to, hours = 72) {
  const step = hours * 3600_000 - 60_000;
  const out = [];
  for (let t = from.getTime(); t < to.getTime(); t += step) out.push([new Date(t), new Date(Math.min(t + step, to.getTime()))]);
  return out;
}
