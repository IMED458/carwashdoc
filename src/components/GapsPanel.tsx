import React, { useMemo, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Document, Expense, Payment, Supplier } from '../types';
import { DOCUMENT_TYPE_LABELS } from '../data/defaults';
import { findGaps } from '../services/gaps.mjs';

interface Props {
  expenses: Expense[];
  payments: Payment[];
  suppliers: Supplier[];
  documents: Document[];
  onOpenExpense: (id: string) => void;
  onOpenSuppliers: () => void;
}

const KINDS: { id: string; name: string }[] = [
  { id: 'docs', name: 'დოკუმენტები აკლია' },
  { id: 'payment', name: 'გადახდა' },
  { id: 'file', name: 'ფაილი აკლია' },
  { id: 'duplicate', name: 'გაორებული' },
  { id: 'date', name: 'თარიღი' },
  { id: 'supplier', name: 'მიმწოდებელი' },
];

export default function GapsPanel({ expenses, payments, suppliers, documents, onOpenExpense, onOpenSuppliers }: Props) {
  const [kind, setKind] = useState('all');
  const gaps = useMemo(
    () => findGaps({ expenses, payments, suppliers, documents, docLabels: DOCUMENT_TYPE_LABELS }),
    [expenses, payments, suppliers, documents],
  );
  const countOf = (id: string) => gaps.expenses.filter((e) => e.issues.some((i) => i.kind === id)).length;
  const rows = gaps.expenses
    .map((e) => ({ ...e, issues: kind === 'all' ? e.issues : e.issues.filter((i) => i.kind === kind) }))
    .filter((e) => e.issues.length > 0);
  const chip = (id: string, name: string, count: number) => (
    <button
      key={id}
      type="button"
      onClick={() => setKind(id)}
      className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${kind === id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
    >
      {name}: {count}
    </button>
  );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-800">რა აკლია</h2>
        <p className="text-xs text-slate-500 mt-1">ხარჯები, რომლებსაც რაიმე შესავსები ან გადასამოწმებელი აქვს. შევსების შემდეგ სიიდან თავისით ქრება.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {chip('all', 'ყველა', gaps.expenses.length)}
        {KINDS.filter((k) => countOf(k.id) > 0).map((k) => chip(k.id, k.name, countOf(k.id)))}
      </div>

      {rows.length === 0 ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" /> აქ ყველაფერი შევსებულია.
        </div>
      ) : (
        <ul className="bg-white rounded-2xl border border-slate-100 shadow-sm divide-y divide-slate-100">
          {rows.map((e) => (
            <li key={e.id} className="p-4 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <span className="text-sm font-bold text-slate-900">{e.title}</span>
                <span className="text-xs text-slate-500 ml-2 whitespace-nowrap">{e.amount.toLocaleString()} ₾</span>
                <ul className="mt-1.5 space-y-1 text-xs text-slate-600 list-disc pl-4">
                  {e.issues.map((i) => <li key={i.kind + i.text}>{i.text}</li>)}
                </ul>
              </div>
              <button type="button" onClick={() => onOpenExpense(e.id)} className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg shrink-0">
                გახსნა
              </button>
            </li>
          ))}
        </ul>
      )}

      {gaps.suppliers.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 flex items-start justify-between gap-4">
          <div className="text-xs text-slate-600">
            <span className="text-sm font-bold text-slate-900 block mb-1">მიმწოდებლები საიდენტიფიკაციო კოდის გარეშე</span>
            {gaps.suppliers.map((s) => s.name).join(', ')}
          </div>
          <button type="button" onClick={onOpenSuppliers} className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg shrink-0">
            მიმწოდებლები
          </button>
        </div>
      )}
    </div>
  );
}
