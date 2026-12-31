/**
 * რა აკლია პროგრამაში უკვე შეყვანილ მონაცემებს. მხოლოდ კითხულობს — არაფერს ცვლის.
 * @typedef {{ kind: string, text: string }} Issue
 * @typedef {{ id: string, title: string, amount: number, issues: Issue[] }} ExpenseGaps
 * @param {{ expenses: any[], payments: any[], suppliers: any[], documents: any[], docLabels: Record<string, string> }} input
 * @returns {{ expenses: ExpenseGaps[], suppliers: { id: string, name: string, used: boolean }[] }}
 */
export function findGaps({ expenses, payments, suppliers, documents, docLabels }) {
  const money = (n) => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })} ₾`;
  const supplierOf = (e) => suppliers.find((s) => s.id === e.supplierId) || suppliers.find((s) => s.name && (s.name === e.supplier || s.name === e.supplierId));
  const hasCode = (s) => /\d/.test(s?.taxId || '');
  const used = new Set();
  const out = [];

  for (const e of expenses) {
    if (e.status === 'Rejected' || e.status === 'Cancelled') continue;
    const issues = [];
    const add = (kind, text) => issues.push({ kind, text });
    const docs = documents.filter((d) => d.expenseId === e.id && d.status === 'active');
    const own = payments.filter((p) => p.expenseId === e.id);
    const approved = own.filter((p) => p.status === 'approved');
    const s = supplierOf(e);
    if (s) used.add(s.id);

    const missing = (e.requiredDocumentTypes || []).filter((t) => !docs.some((d) => d.docType === t));
    if (missing.length) add('docs', `აკლია: ${missing.map((t) => docLabels[t] || t).join(', ')}`);
    else if (!docs.length) add('docs', 'არცერთი დოკუმენტი არ აქვს');
    // RS.GE-ს ფაქტურას ფაილი განზრახ არ აქვს — ის პორტალზე ინახება.
    const noFile = docs.filter((d) => !d.fileUrl && !d.signedUrl && d.uploadedBy !== 'RS.GE');
    if (noFile.length) add('file', `ფაილი არ აქვს: ${noFile.map((d) => d.fileName).join(', ')}`);
    const seen = new Set();
    const twice = docs.filter((d) => {
      const key = d.signatureRequestId || d.fileUrl;
      if (!key) return false;
      if (seen.has(key)) return true;
      seen.add(key);
      return false;
    });
    if (twice.length) add('duplicate', `ორჯერ მიბმული დოკუმენტი: ${twice.map((d) => d.fileName).join(', ')}`);

    const pending = own.filter((p) => p.status === 'pending').reduce((a, p) => a + p.amount, 0);
    if (pending > 0) add('payment', `ბანკში გადახდა დასაზუსტებელია: ${money(pending)}`);
    const paid = approved.reduce((a, p) => a + p.amount, 0);
    const fees = approved.reduce((a, p) => a + (p.fee || 0), 0);
    // ზოგ ხარჯში საკომისიო თანხაშივე ჩათვლილია — ეს სხვაობა შეცდომა არ არის.
    const diff = Math.round((paid - e.amountWithVat) * 100) / 100;
    const inclFee = Math.abs(paid + fees - e.amountWithVat) <= 0.01;
    if (!approved.length && !pending) add('payment', 'გადახდა არ არის ჩაწერილი');
    else if (approved.length && diff > 0) add('payment', `გადახდილია ${money(diff)}-ით მეტი, ვიდრე ხარჯის თანხაა`);
    else if (approved.length && diff < 0 && !inclFee && !pending) add('payment', `გადასახდელია კიდევ ${money(-diff)}`);

    if (!e.invoiceDate) add('date', 'დოკუმენტის თარიღი არ წერია');
    if (!s) add('supplier', 'მიმწოდებელი სიაში არ არის');
    else if (!hasCode(s)) add('supplier', `მიმწოდებელს (${s.name}) საიდენტიფიკაციო კოდი არ აქვს`);
    if (issues.length) out.push({ id: e.id, title: e.title, amount: e.amountWithVat, issues });
  }
  return {
    expenses: out.sort((a, b) => b.amount - a.amount),
    suppliers: suppliers.filter((s) => !hasCode(s)).map((s) => ({ id: s.id, name: s.name, used: used.has(s.id) })),
  };
}
