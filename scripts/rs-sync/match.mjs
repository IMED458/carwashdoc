/**
 * RS.GE-ს დოკუმენტის შედარება უკვე შეყვანილ ხარჯებთან, რომ ერთი შესყიდვა ორჯერ არ დარეგისტრირდეს.
 * ხელით შეყვანილი ხარჯი ხშირად რამდენიმე ზედნადებს ფარავს (მაგ. ბეტონის რამდენიმე რეისი), ხოლო
 * ერთი ფაქტურა — რამდენიმე ხარჯს. ქსელის გარეშე.
 */
const DAY = 86_400_000;
const cents = (n) => Math.round(Number(n || 0) * 100);
export const digits = (v) => String(v || '').replace(/\D/g, '');
const bareNumber = (v) => digits(v).replace(/^0+/, '');

/** „შპს „ბეტონი"" ~ „ბეტონი" — სამართლებრივი ფორმისა და ბრჭყალების გარეშე. */
export const nameKey = (v) =>
  String(v || '')
    .toLowerCase()
    .replace(/["'„“”«»`.,\-–()]/g, ' ')
    .replace(/(^|\s)(შპს|სს|სსიპ|ააიპ|კს|სპს|ი\/მ|იმ|ფ\/პ|მც\/მ|მცირე|ინდივიდუალური მეწარმე)(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function findSupplier(suppliers, tin, name) {
  const byTin = digits(tin) && suppliers.find((s) => digits(s.taxId) === digits(tin));
  if (byTin) return byTin;
  // სახელით მხოლოდ მაშინ, როცა ბარათზე კოდი საერთოდ არ წერია.
  const key = nameKey(name);
  return key ? suppliers.find((s) => !digits(s.taxId) && nameKey(s.name) === key) : undefined;
}

/**
 * ხარჯის შესადარებელი სახე: ყველა შესაძლო თანხა (ზოგ ხარჯში საკომისიოც ჩათვლილია) და თარიღი.
 * linked — უკვე მიბმული ზედნადებების ჯამი: ვადარებთ მხოლოდ დარჩენილს.
 */
export function toCandidate(expense, payments, linked = 0) {
  const own = payments.filter((p) => p.expenseId === expense.id);
  const paid = own.filter((p) => (p.status || 'approved') === 'approved').reduce((s, p) => s + Number(p.amount || 0), 0);
  const total = Number(expense.amountWithVat ?? expense.amount ?? 0);
  const dates = own.map((p) => p.paymentDate || p.date).filter(Boolean).sort();
  return {
    expense,
    amounts: [...new Set([cents(total), cents(paid)])].map((n) => n - cents(linked)).filter((n) => n > 0),
    date: expense.invoiceDate || dates[0] || '',
  };
}

const near = (a, b, days) => !a || !b || Math.abs(Date.parse(a) - Date.parse(b)) <= days * DAY;

/** ერთადერთი ქვესიმრავლე, რომლის ჯამიც targets-დან ერთ-ერთია; null თუ არ არის ან რამდენიმეა. */
export function uniqueSubset(items, targets, valueOf) {
  if (items.length > 14) return null; // 2^14-ზე მეტს არ ვამოწმებთ — ასეთს ადამიანი გადაწყვეტს
  const want = new Set(targets);
  let found = null;
  for (let mask = 1; mask < 1 << items.length; mask++) {
    let sum = 0;
    for (let i = 0; i < items.length; i++) if (mask & (1 << i)) sum += valueOf(items[i]);
    if (!want.has(sum)) continue;
    if (found) return null;
    found = mask;
  }
  return found === null ? null : items.filter((_, i) => found & (1 << i));
}

/**
 * ზედნადებები ↔ ხელით შეყვანილი ხარჯები (ერთი გამყიდველი).
 * @returns Map<docId, { action:'link'|'review'|'import', expenseId? }>
 */
export function matchWaybills(docs, candidates) {
  const out = new Map();
  let left = [...docs];
  const open = new Set(candidates);
  const take = (picked, c) => {
    for (const d of picked) out.set(d.id, { action: 'link', expenseId: c.expense.id });
    left = left.filter((d) => !picked.includes(d));
    open.delete(c);
  };
  for (const c of candidates) {
    const hit = left.filter((d) => bareNumber(d.number) && bareNumber(d.number) === bareNumber(c.expense.invoiceNumber));
    if (!hit.length) continue;
    take(hit, c);
    // ნომერი ხშირად მხოლოდ ერთი რეისისაა ჩაწერილი — დანარჩენი თანხა კვლავ ეძებს თავის ზედნადებებს.
    const covered = hit.reduce((s, d) => s + cents(d.amount), 0);
    c.amounts = c.amounts.map((n) => n - covered).filter((n) => n > 0);
    if (c.amounts.length) open.add(c);
  }
  for (const c of [...open]) {
    const same = left.filter((d) => c.amounts.includes(cents(d.amount)) && near(d.date, c.date, 15));
    if (same.length === 1) take(same, c);
  }
  for (const c of [...open]) {
    const set = uniqueSubset(left.filter((d) => near(d.date, c.date, 20)), c.amounts, (d) => cents(d.amount));
    if (set) take(set, c);
  }
  for (const d of left) {
    // იგივე მიმწოდებელს აქვს ახლო თარიღის ხარჯი, რომელიც ვერაფერს დავამთხვიეთ → შესაძლოა ეს ის არის.
    const c = [...open].find((x) => near(d.date, x.date, 30));
    out.set(d.id, c ? { action: 'review', expenseId: c.expense.id } : { action: 'import' });
  }
  return out;
}

/** ერთი ფაქტურა ↔ იმავე გამყიდველის ხარჯები, რომლებსაც ფაქტურა ჯერ არ აქვს. */
export function matchInvoice(inv, candidates) {
  const byNumber = candidates.filter((c) => inv.waybillNumbers.some((n) => bareNumber(n) && bareNumber(n) === bareNumber(c.expense.invoiceNumber)));
  if (byNumber.length) return { action: 'link', expenseIds: byNumber.map((c) => c.expense.id) };
  const close = candidates.filter((c) => near(inv.date, c.date, 35));
  const same = close.filter((c) => c.amounts.includes(cents(inv.amount)));
  if (same.length === 1) return { action: 'link', expenseIds: [same[0].expense.id] };
  const set = uniqueSubset(close, [cents(inv.amount)], (c) => c.amounts[0] || 0);
  if (set) return { action: 'link', expenseIds: set.map((c) => c.expense.id) };
  return close.length ? { action: 'review', expenseIds: [close[0].expense.id] } : { action: 'import', expenseIds: [] };
}
