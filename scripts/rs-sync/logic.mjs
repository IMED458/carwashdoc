/** წესები: რომელი ზედნადები იქცევა ხარჯად და რა ჩანაწერებით. ქსელის გარეშე — ადვილად იტესტება. */

export const STATUS_CLARIFY = 'Payment To Clarify';
export const STATUS_CORRECTION = 'Needs Correction';

const round2 = (n) => Math.round(n * 100) / 100;
const digits = (v) => String(v || '').replace(/\D/g, '');
const norm = (v) => String(v || '').trim().toLowerCase();
const DAY = 86_400_000;

/** 2 ტრანსპორტირებით, 3 ტრანსპორტირების გარეშე, 6 ქვე-ზედნადები. შიდა გადაზიდვა (1), დისტრიბუციის მშობელი (4) და დაბრუნება (5) შესყიდვა არ არის. */
const PURCHASE_TYPES = new Set([2, 3, 6]);

/** 'import' | 'wait' (ჯერ არ გააქტიურებულა) | 'skip' (შესყიდვა არ არის) | 'void' (გაუქმებული/უარყოფილი) */
export function classify(w) {
  if (!PURCHASE_TYPES.has(w.type)) return 'skip';
  if (w.status < 0 || w.confirmed === -1) return 'void';
  return w.status === 1 || w.status === 2 ? 'import' : 'wait';
}

export const findSupplier = (suppliers, tin) => suppliers.find((s) => digits(s.taxId) && digits(s.taxId) === digits(tin));

/** უკვე ხელით შეყვანილი ხარჯი: exact = იგივე ზედნადების ნომერი; similar = იგივე მიმწოდებელი+თანხა, ახლო თარიღით. */
export function findExisting(w, expenses, supplier) {
  const n = digits(w.number).replace(/^0+/, '');
  const exact = n && expenses.find((e) => digits(e.invoiceNumber).replace(/^0+/, '') === n);
  if (exact) return { kind: 'exact', expense: exact };
  const names = new Set([norm(w.sellerName), norm(supplier?.name)].filter(Boolean));
  const similar = expenses.find((e) => {
    const sameSupplier = (supplier && e.supplierId === supplier.id) || names.has(norm(e.supplier)) || names.has(norm(e.supplierId));
    if (!sameSupplier) return false;
    if (Math.abs(Number(e.amountWithVat ?? e.amount ?? 0) - w.amount) > 0.01) return false;
    // სხვა ზედნადებიდან შემოსული ხარჯი დუბლი არ არის — ეს ცალკე შესყიდვაა.
    if (e.source === 'rs') return false;
    const d = e.invoiceDate || e.date;
    return !d || !w.date || Math.abs(Date.parse(d) - Date.parse(w.date)) <= 10 * DAY;
  });
  return similar ? { kind: 'similar', expense: similar } : null;
}

export function vatOf(w, sellerPaysVat) {
  if (!sellerPaysVat) return 0;
  const taxable = w.goods.filter((g) => g.vatType === 0).reduce((s, g) => s + g.amount, 0);
  return round2((Math.min(taxable, w.amount) * 18) / 118);
}

/** კატეგორია: იგივე მიმწოდებლის ბოლო ხარჯიდან, თუ არა — „სხვა". */
function pickCategory(supplierId, supplierName, expenses, categories) {
  const last = expenses
    .filter((e) => (e.supplierId === supplierId || norm(e.supplier) === norm(supplierName)) && (e.categoryId || e.category))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
  if (last) return { categoryId: last.categoryId || last.category, category: last.category || last.categoryId, guessed: true };
  if (!categories.length) return { categoryId: 'cat-other', category: 'სხვა', guessed: false };
  const other = categories.find((c) => c.name === 'სხვა');
  return { categoryId: other?.id || 'სხვა', category: 'სხვა', guessed: false };
}

export function buildRecords(w, { suppliers, expenses, categories, sellerPaysVat, units, now }) {
  const existing = findSupplier(suppliers, w.sellerTin);
  const supplierId = existing?.id || `rs-${digits(w.sellerTin)}`;
  const supplierName = existing?.name || w.sellerName || w.sellerTin;
  const cat = pickCategory(supplierId, supplierName, expenses, categories);
  const vat = vatOf(w, sellerPaysVat);
  const names = w.goods.map((g) => g.name).filter(Boolean);
  const title = names.length
    ? names.slice(0, 2).join(', ') + (names.length > 2 ? ` და კიდევ ${names.length - 2}` : '')
    : `ზედნადები №${w.number}`;
  const lines = w.goods.map((g) => {
    const unit = g.unitTxt || units.get(g.unitId) || '';
    return `${g.name} — ${g.quantity} ${unit} × ${g.price} = ${g.amount} ₾`.replace(/\s+/g, ' ');
  });
  const route = [w.startAddress, w.endAddress].filter(Boolean).join(' → ');
  const description = [...lines, route && `მარშრუტი: ${route}`, w.carNumber && `ავტომობილი: ${w.carNumber}`].filter(Boolean).join('\n');
  const id = `rs-${w.id}`;

  return {
    supplier: existing
      ? null
      : {
          id: supplierId,
          data: {
            name: supplierName,
            // 9 ციფრი — იურიდიული პირი; 11 — ფიზ. პირი/ი.მ. (ზედნადებს, წესით, ი.მ. წერს).
            type: digits(w.sellerTin).length === 9 ? 'company' : 'entrepreneur',
            taxId: w.sellerTin,
            phone: '', email: '', iban: '',
            paysVat: sellerPaysVat, paysIncomeTax: false, paysPension: false,
            source: 'rs', createdAt: now,
          },
        },
    expense: {
      id,
      data: {
        title, description,
        categoryId: cat.categoryId, category: cat.category,
        supplierId, supplier: supplierName,
        invoiceNumber: w.number, invoiceDate: w.date, date: w.date,
        amountNoVat: round2(w.amount - vat), vat, amountWithVat: w.amount, amount: w.amount,
        responsiblePerson: '', projectStage: '',
        internalComment: cat.guessed ? '' : 'RS.GE-დან ავტომატურად — კატეგორია დასაზუსტებელია',
        status: STATUS_CLARIFY,
        source: 'rs', rsWaybillId: w.id,
        createdAt: now, createdBy: 'rs-sync', createdByName: 'RS.GE', updatedAt: now, updatedBy: 'rs-sync',
      },
    },
    payment: {
      id,
      data: {
        expenseId: id, amount: w.amount, fee: 0,
        paymentDate: '', date: '', waybillDate: w.date,
        paymentMethod: 'bank', method: 'bank', payerAccount: '',
        recipientName: supplierName, purpose: `ზედნადები №${w.number}`,
        status: 'pending', source: 'rs', createdAt: now,
      },
    },
    document: {
      id,
      data: {
        expenseId: id, docType: 'waybill', docNumber: w.number, docDate: w.date,
        fileName: `ზედნადები_${w.number}.pdf`, fileUrl: '', fileSize: '', fileType: 'application/pdf',
        uploadDate: now, uploadedBy: 'RS.GE', status: 'active', amount: w.amount, checksum: '', version: 1,
      },
    },
  };
}

export const ledgerOf = (w, state, extra, now) => ({
  number: w.number, sellerTin: w.sellerTin, sellerName: w.sellerName,
  amount: w.amount, date: w.date, type: w.type, rsStatus: w.status,
  state, updatedAt: now, ...extra,
});

/** დროის დაყოფა ≤72-საათიან ფანჯრებად. */
export function windows(from, to) {
  const step = 72 * 3600_000 - 60_000;
  const out = [];
  for (let t = from.getTime(); t < to.getTime(); t += step) out.push([new Date(t), new Date(Math.min(t + step, to.getTime()))]);
  return out;
}
