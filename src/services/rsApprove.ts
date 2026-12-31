/**
 * RS.GE-ს რიგიდან გადაწყვეტილებები: სამრეცხაოს ხარჯად დარეგისტრირება ან არსებულზე მიბმა.
 * ჩანაწერებს იგივე წესები აწყობს, რაც სინქრონიზაციას (scripts/rs-sync/logic.mjs). PDF-ს შემდეგი გაშვება ამატებს.
 */
import { addItem, setItem, updateItem } from './firestore';
import { buildRecords, documentIdOf, documentOf, fillGaps, fromLedger, label } from '../../scripts/rs-sync/logic.mjs';
import { toCandidate } from '../../scripts/rs-sync/match.mjs';
import { Category, Expense, Payment, RsWaybill, Supplier } from '../types';

export interface RsContext {
  suppliers: Supplier[];
  expenses: Expense[];
  payments: Payment[];
  categories: Category[];
  userName: string;
}

const now = () => new Date().toISOString();

/** ახალი ხარჯი + „დასაზუსტებელი" გადახდა. category — მომხმარებლის არჩეული; ცარიელი = მიმწოდებლის წინა ხარჯიდან. */
export async function approveAsExpense(row: RsWaybill, ctx: RsContext, category?: Category): Promise<void> {
  const d = fromLedger(row);
  const rec = buildRecords(d, { ...ctx, sellerPaysVat: d.vatPayer, now: now() });
  if (rec.supplier) await setItem('suppliers', rec.supplier.id, rec.supplier.data);
  await setItem('expenses', rec.expense.id, {
    ...rec.expense.data,
    ...(category ? { categoryId: category.id, category: category.name, internalComment: '' } : {}),
    createdByName: ctx.userName,
  });
  await setItem('payments', rec.payment.id, rec.payment.data);
  await setItem('documents', documentIdOf(d.key, rec.expense.id), documentOf(d, rec.expense.id, null, now()));
  // ჟურნალი ბოლოს: თუ რამე შუაში გაწყდა, დოკუმენტი რიგში რჩება და ხელახლა დადასტურდება (ID-ები ფიქსირებულია).
  await updateItem('rsWaybills', row.id, { state: 'imported', expenseId: rec.expense.id, expenseIds: rec.expense.id, needsPdf: d.kind === 'waybill', updatedAt: now() });
}

/** ეს შესყიდვა რეესტრში უკვე არის: დოკუმენტი მიება და მხოლოდ ცარიელი ველები შეივსება. */
export async function linkToExpense(row: RsWaybill, expense: Expense, ctx: RsContext): Promise<void> {
  const d = fromLedger(row);
  const covers = toCandidate(expense, ctx.payments).amounts.includes(Math.round(d.amount * 100));
  const patch = expense.source === 'rs' ? {} : fillGaps(expense, [d], covers ? d.vat : 0);
  await setItem('documents', documentIdOf(d.key, expense.id), documentOf(d, expense.id, null, now()));
  if (Object.keys(patch).length) await updateItem('expenses', expense.id, { ...patch, updatedAt: now() });
  await addItem('comments', { expenseId: expense.id, userName: ctx.userName, userRole: 'admin', text: `RS.GE-დან მიება: ${label(d)}`, createdAt: now() });
  await updateItem('rsWaybills', row.id, { state: 'linked', expenseId: expense.id, expenseIds: expense.id, needsPdf: d.kind === 'waybill', updatedAt: now() });
}
