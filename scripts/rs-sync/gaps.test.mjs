import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findGaps } from '../../src/services/gaps.mjs';
const s = { id: 's', name: 'შპს ა', taxId: '205123456' };
const e = (o) => ({ id: 'e', title: 't', supplierId: 's', amountWithVat: 100, invoiceDate: '2026-01-01', status: 'Completed', ...o });
const p = (o) => ({ expenseId: 'e', amount: 100, status: 'approved', ...o });
const d = (o) => ({ expenseId: 'e', docType: 'receipt', status: 'active', fileUrl: 'u', fileName: 'f', ...o });
const kinds = (i) => findGaps({ suppliers: [s], docLabels: {}, expenses: [e()], payments: [p()], documents: [d()], ...i }).expenses.flatMap((x) => x.issues.map((y) => y.kind));

test('სრული ხარჯი სიაში არ ხვდება', () => assert.deepEqual(kinds({}), []));
test('საკომისიოიანი თანხა შეცდომა არ არის', () => assert.deepEqual(kinds({ expenses: [e({ amountWithVat: 101 })], payments: [p({ fee: 1 })] }), []));
test('ზედმეტი, ნაკლები და საერთოდ არარსებული გადახდა', () => {
  assert.deepEqual(kinds({ payments: [p({ amount: 125.5 })] }), ['payment']);
  assert.deepEqual(kinds({ payments: [p({ amount: 40 })] }), ['payment']);
  assert.deepEqual(kinds({ payments: [] }), ['payment']);
});
test('დოკუმენტები: ნაკლული, უფაილო, გაორებული; ხელმოწერილი ვერსია ფაილად ითვლება', () => {
  assert.deepEqual(kinds({ documents: [] }), ['docs']);
  assert.deepEqual(kinds({ expenses: [e({ requiredDocumentTypes: ['contract'] })] }), ['docs']);
  assert.deepEqual(kinds({ documents: [d({ fileUrl: '' })] }), ['file']);
  assert.deepEqual(kinds({ documents: [d({ fileUrl: '', signedUrl: 'x' })] }), []);
  assert.deepEqual(kinds({ documents: [d(), d()] }), ['duplicate']);
});
test('მიმწოდებლის კოდი და თარიღი', () => assert.deepEqual(kinds({ suppliers: [{ ...s, taxId: ' ' }], expenses: [e({ invoiceDate: '' })] }), ['date', 'supplier']));
