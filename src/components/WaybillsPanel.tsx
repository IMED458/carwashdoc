import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Search } from 'lucide-react';
import { Expense, RsSyncState, RsWaybill } from '../types';

interface Props {
  waybills: RsWaybill[];
  expenses: Expense[];
  sync: RsSyncState;
  canEdit: boolean;
  onUpdate: (id: string, patch: Partial<RsWaybill>) => void;
  onSetStartDate: (date: string) => void;
}

const ACTIONS_URL = 'https://github.com/IMED458/carwashdoc/actions/workflows/rs-sync.yml';
/** განრიგი 30-წუთიანია; ამდენი ხნის დუმილი ნიშნავს, რომ სინქრონიზაცია გაჩერდა. */
const STALE_MS = 6 * 3600_000;

const STATE: Record<RsWaybill['state'], { label: string; style: string }> = {
  imported: { label: 'შემოტანილია', style: 'bg-emerald-50 text-emerald-700' },
  linked: { label: 'მიბმულია არსებულზე', style: 'bg-indigo-50 text-indigo-700' },
  review: { label: 'განსახილველია', style: 'bg-amber-100 text-amber-800' },
  ignored: { label: 'გამოტოვებულია', style: 'bg-slate-100 text-slate-500' },
  cancelled: { label: 'გაუქმდა RS.GE-ზე', style: 'bg-rose-50 text-rose-700' },
};

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('ka-GE', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const btn = 'px-2.5 py-1.5 text-[11px] font-bold rounded-lg whitespace-nowrap';

export default function WaybillsPanel({ waybills, expenses, sync, canEdit, onUpdate, onSetStartDate }: Props) {
  const [term, setTerm] = useState('');
  const [stateFilter, setStateFilter] = useState<RsWaybill['state'] | 'all'>('all');
  const [startDate, setStartDate] = useState<string | null>(null);
  const [linkTo, setLinkTo] = useState<Record<string, string>>({});

  const expenseOf = (id?: string) => expenses.find((e) => e.id === id);
  const q = term.trim().toLowerCase();
  const rows = waybills
    .filter((w) => stateFilter === 'all' || w.state === stateFilter)
    .filter((w) => !q || [w.number, w.sellerName, w.sellerTin].some((v) => (v || '').toLowerCase().includes(q)))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const stale = !!sync.lastRunAt && Date.now() - Date.parse(sync.lastRunAt) > STALE_MS;
  const problem = sync.lastError || (stale ? `სინქრონიზაცია ${when(sync.lastRunAt)}-ის შემდეგ აღარ გაშვებულა.` : '');
  const start = startDate ?? sync.startDate ?? '';

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-800">RS.GE დოკუმენტები</h2>
        <p className="text-xs text-slate-500 mt-1">
          თქვენს სახელზე გამოწერილი ზედნადებები და ანგარიშ-ფაქტურები ავტომატურად შემოდის დაახლოებით ყოველ 30 წუთში. ახალი შესყიდვის გადახდა რჩება დასაზუსტებელი, სანამ გადახდების ჟურნალში არ დაადასტურებთ.
        </p>
      </div>

      {!sync.lastRunAt ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900">
          RS.GE ჯერ არ არის დაკავშირებული. საჭიროა სერვის-მომხმარებლის დამატება GitHub-ის Secrets-ში.
        </div>
      ) : problem ? (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-sm text-rose-800 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{problem} ბოლო წარმატებული: {when(sync.lastSuccessAt)}</span>
        </div>
      ) : (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-sm text-emerald-800 flex items-start gap-2">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
          <span>ბოლო სინქრონიზაცია: {when(sync.lastSuccessAt)}. ახალი ხარჯი: {sync.lastImported ?? 0}, არსებულზე მიბმული: {sync.lastLinked ?? 0}</span>
        </div>
      )}

      <div className="bg-white p-4 rounded-xl border border-slate-100 shadow-sm flex flex-wrap items-end gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="ნომერი, მიმწოდებელი ან ს/კ"
            className="w-full pl-9 pr-3 py-2 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-700"
          />
        </div>
        <select
          aria-label="მდგომარეობა"
          value={stateFilter}
          onChange={(e) => setStateFilter(e.target.value as RsWaybill['state'] | 'all')}
          className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-700"
        >
          <option value="all">ყველა მდგომარეობა</option>
          {Object.entries(STATE).map(([id, s]) => <option key={id} value={id}>{s.label}</option>)}
        </select>
        {canEdit && (
          <label className="text-[11px] font-bold text-slate-500 flex flex-col gap-1">
            შემოტანა ამ თარიღიდან
            <span className="flex gap-1.5">
              <input
                type="date"
                value={start}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-700"
              />
              {startDate && startDate !== sync.startDate && (
                <button type="button" onClick={() => { onSetStartDate(startDate); setStartDate(null); }} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>
                  შენახვა
                </button>
              )}
            </span>
          </label>
        )}
        <a href={ACTIONS_URL} target="_blank" rel="noreferrer" className="px-3 py-2 text-xs font-bold text-indigo-700 border border-indigo-200 rounded-xl hover:bg-indigo-50 inline-flex items-center gap-1.5">
          ახლავე გაშვება <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50 text-slate-500 font-semibold">
              <th className="p-4">დოკუმენტი</th>
              <th className="p-4">მიმწოდებელი</th>
              <th className="p-4 text-right">თანხა</th>
              <th className="p-4">მდგომარეობა</th>
              <th className="p-4">ხარჯი</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-700">
            {rows.map((w) => {
              const expense = expenseOf(w.expenseId);
              const candidate = expenseOf(w.candidateExpenseId);
              const queued = w.state === 'review' && !!w.decision;
              const target = linkTo[w.id] ?? candidate?.id ?? '';
              const lost = w.state === 'imported' && !expense;
              return (
                <tr key={w.id} className="align-top">
                  <td className="p-4">
                    <span className="font-bold text-slate-900 block font-mono">{w.number}</span>
                    <span className="text-slate-500">{w.kind === 'invoice' ? 'ფაქტურა' : 'ზედნადები'}, {w.date}</span>
                  </td>
                  <td className="p-4">
                    <span className="font-semibold block">{w.sellerName}</span>
                    <span className="text-slate-500 font-mono">ს/კ: {w.sellerTin}</span>
                  </td>
                  <td className="p-4 text-right font-bold whitespace-nowrap">{(w.amount || 0).toLocaleString()} ₾</td>
                  <td className="p-4">
                    <span className={`px-2 py-1 rounded font-bold whitespace-nowrap ${STATE[w.state]?.style || ''}`}>
                      {queued ? 'რიგშია' : STATE[w.state]?.label || w.state}
                    </span>
                  </td>
                  <td className="p-4 space-y-2 min-w-[220px]">
                    {expense && !queued && <span className="font-semibold text-indigo-700 block">{expense.title}</span>}
                    {lost && <span className="text-slate-500 block">ხარჯი წაშლილია</span>}
                    {queued && <span className="text-slate-500 block">{w.decision === 'link' ? 'მიებმება' : 'შემოვა'} შემდეგ სინქრონიზაციაზე</span>}
                    {w.state === 'review' && !queued && (
                      <span className="block text-slate-600">
                        {w.reason === 'correction'
                          ? 'კორექტირებული ფაქტურაა: მიაბით იმ ხარჯს, რომელსაც ეხება'
                          : w.reason === 'zero'
                            ? 'დოკუმენტში თანხა 0-ია'
                            : 'ამ მიმწოდებლის ახლო თარიღის ხარჯი უკვე გაქვთ, მაგრამ თანხა არ ემთხვევა'}
                      </span>
                    )}
                    {canEdit && !queued && (w.state === 'review' || lost || w.state === 'ignored') && (
                      <span className="flex flex-wrap gap-1.5">
                        {w.state === 'review' && (
                          <span className="flex gap-1.5 w-full">
                            <select
                              aria-label="ხარჯი, რომელსაც მიება"
                              value={target}
                              onChange={(e) => setLinkTo({ ...linkTo, [w.id]: e.target.value })}
                              className="px-2 py-1.5 bg-slate-50 rounded-lg border border-slate-200 text-[11px] text-slate-700 max-w-[260px]"
                            >
                              <option value="">აირჩიეთ ხარჯი</option>
                              {expenses.map((e) => (
                                <option key={e.id} value={e.id}>{e.title} ({(e.amountWithVat || 0).toLocaleString()} ₾)</option>
                              ))}
                            </select>
                            <button
                              disabled={!target}
                              onClick={() => onUpdate(w.id, { decision: 'link', expenseId: target })}
                              className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40`}
                            >
                              მიბმა
                            </button>
                          </span>
                        )}
                        <button onClick={() => onUpdate(w.id, { state: 'review', decision: 'import' })} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}>
                          {lost ? 'ხელახლა შემოტანა' : 'ახალ ხარჯად შემოტანა'}
                        </button>
                        {w.state === 'review' && (
                          <button onClick={() => onUpdate(w.id, { state: 'ignored', decision: '' })} className={`${btn} bg-slate-100 text-slate-600 hover:bg-slate-200`}>
                            გამოტოვება
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={5} className="p-10 text-center text-slate-500">დოკუმენტები ჯერ არ არის.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
