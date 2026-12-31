import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Search } from 'lucide-react';
import { Category, Expense, RsSyncState, RsWaybill } from '../types';
import { fromLedger } from '../../scripts/rs-sync/logic.mjs';

interface Props {
  waybills: RsWaybill[];
  expenses: Expense[];
  categories: Category[];
  sync: RsSyncState;
  canEdit: boolean;
  onApprove: (rows: RsWaybill[], category?: Category) => Promise<void>;
  onLink: (row: RsWaybill, expense: Expense) => Promise<void>;
  onSetState: (ids: string[], state: 'review' | 'ignored') => Promise<void>;
  onIgnoreSupplier: (tin: string, ignore: boolean) => Promise<void>;
}

const ACTIONS_URL = 'https://github.com/IMED458/carwashdoc/actions/workflows/rs-sync.yml';
/** განრიგი 30-წუთიანია; ამდენი ხნის დუმილი ნიშნავს, რომ სინქრონიზაცია გაჩერდა. */
const STALE_MS = 6 * 3600_000;

type Tab = 'review' | 'done' | 'ignored';
const TAB_OF: Record<RsWaybill['state'], Tab> = { review: 'review', imported: 'done', linked: 'done', cancelled: 'done', ignored: 'ignored' };
const STATE_LABEL: Record<RsWaybill['state'], string> = {
  review: '', imported: 'რეესტრშია', linked: 'მიბმულია არსებულ ხარჯზე', cancelled: 'გაუქმდა RS.GE-ზე', ignored: 'პირადი',
};

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('ka-GE', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const money = (n: number) => `${(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} ₾`;
const btn = 'px-3 py-1.5 text-xs font-bold rounded-lg whitespace-nowrap disabled:opacity-40';
const green = `${btn} bg-emerald-600 text-white hover:bg-emerald-700`;
const gray = `${btn} bg-slate-100 text-slate-700 hover:bg-slate-200`;
const field = 'px-2 py-1.5 bg-slate-50 rounded-lg border border-slate-200 text-xs text-slate-700';

export default function WaybillsPanel({ waybills, expenses, categories, sync, canEdit, onApprove, onLink, onSetState, onIgnoreSupplier }: Props) {
  const [tab, setTab] = useState<Tab>('review');
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState<Record<string, string>>({});
  const [linkTo, setLinkTo] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const ignoredTins = new Set((sync.ignoredTins || '').split(',').filter(Boolean));
  const q = term.trim().toLowerCase();
  const rows = useMemo(
    () => waybills.map((w) => ({ ...w, goods: fromLedger(w).goods as { name: string; quantity: number; unit: string; amount: number }[] })),
    [waybills],
  );
  const inTab = (t: Tab) => rows.filter((w) => TAB_OF[w.state] === t);
  const shown = inTab(tab)
    .filter((w) => !q || [w.number, w.sellerName, w.sellerTin, ...w.goods.map((g) => g.name)].some((v) => (v || '').toLowerCase().includes(q)))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const selected = shown.filter((w) => picked.has(w.id));

  const stale = !!sync.lastRunAt && Date.now() - Date.parse(sync.lastRunAt) > STALE_MS;
  const problem = sync.lastError || (stale ? `სინქრონიზაცია ${when(sync.lastRunAt)}-ის შემდეგ აღარ გაშვებულა.` : '');

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      setPicked(new Set());
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id: string) => setPicked((p) => {
    const n = new Set(p);
    if (!n.delete(id)) n.add(id);
    return n;
  });
  const switchTab = (t: Tab) => { setTab(t); setPicked(new Set()); };
  const allPicked = shown.length > 0 && selected.length === shown.length;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-slate-800">RS.GE დოკუმენტები</h2>
        <p className="text-xs text-slate-500 mt-1">
          მიღებული ზედნადებები და ფაქტურები. ხარჯების რეესტრში მხოლოდ ის ჩაიწერება, რასაც აქ დაადასტურებთ.
        </p>
      </div>

      {!sync.lastRunAt ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm text-amber-900">RS.GE ჯერ არ არის დაკავშირებული.</div>
      ) : problem ? (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-sm text-rose-800 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{problem} ბოლო წარმატებული: {when(sync.lastSuccessAt)}</span>
        </div>
      ) : (
        <p className="text-xs text-slate-500 flex items-center gap-1.5">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" /> ბოლო სინქრონიზაცია: {when(sync.lastSuccessAt)}
          <a href={ACTIONS_URL} target="_blank" rel="noreferrer" className="ml-2 font-bold text-indigo-700 hover:underline inline-flex items-center gap-1">
            ახლავე გაშვება <ExternalLink className="h-3 w-3" />
          </a>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {([['review', 'დასადასტურებელი'], ['done', 'რეესტრშია'], ['ignored', 'პირადი']] as [Tab, string][]).map(([id, name]) => (
          <button
            key={id}
            type="button"
            onClick={() => switchTab(id)}
            className={`px-3 py-2 rounded-xl text-xs font-bold border ${tab === id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
          >
            {name}: {inTab(id).length}
          </button>
        ))}
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="ნივთი, მიმწოდებელი, ნომერი"
            className="w-full pl-9 pr-3 py-2 bg-white rounded-xl border border-slate-200 text-xs text-slate-700"
          />
        </div>
      </div>

      {canEdit && tab !== 'done' && shown.length > 0 && (
        <div className="sticky top-16 z-20 bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3 shadow-sm">
          <label className="text-xs font-bold text-slate-600 flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(shown.map((w) => w.id)))} className="h-4 w-4 rounded border-slate-300" />
            ყველა
          </label>
          <span className="text-xs text-slate-500">მონიშნულია {selected.length}, ჯამი {money(selected.reduce((s, w) => s + (w.amount || 0), 0))}</span>
          <span className="ml-auto flex items-center gap-2">
            {busy && <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />}
            {tab === 'review' && (
              <button disabled={busy || !selected.length} onClick={() => act(() => onApprove(selected))} className={green}>სამრეცხაოსია</button>
            )}
            <button
              disabled={busy || !selected.length}
              onClick={() => act(() => onSetState(selected.map((w) => w.id), tab === 'review' ? 'ignored' : 'review'))}
              className={gray}
            >
              {tab === 'review' ? 'პირადია' : 'რიგში დაბრუნება'}
            </button>
          </span>
        </div>
      )}

      <ul className="bg-white rounded-2xl border border-slate-100 shadow-sm divide-y divide-slate-100">
        {shown.map((w) => {
          const expense = expenses.find((e) => e.id === w.expenseId);
          const lost = w.state === 'imported' && !expense;
          const target = linkTo[w.id] ?? (w.reason === 'similar' || w.reason === 'correction' ? w.candidateExpenseId : '') ?? '';
          const targetExpense = expenses.find((e) => e.id === target);
          const ignoredSupplier = ignoredTins.has((w.sellerTin || '').replace(/\D/g, ''));
          return (
            <li key={w.id} className="p-4 flex gap-3">
              {canEdit && tab !== 'done' && (
                <input type="checkbox" aria-label={`მონიშვნა: ${w.sellerName}`} checked={picked.has(w.id)} onChange={() => toggle(w.id)} className="h-4 w-4 mt-0.5 rounded border-slate-300 shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-bold text-slate-900">{w.sellerName}</span>
                  <span className="text-sm font-black text-slate-900 whitespace-nowrap">{money(w.amount)}</span>
                </div>
                <span className="text-[11px] text-slate-500">{w.date}, {w.kind === 'invoice' ? 'ფაქტურა' : 'ზედნადები'} {w.number}</span>
                <ul className="mt-1.5 text-xs text-slate-700 space-y-0.5">
                  {w.goods.map((g, i) => <li key={i} className="break-words">{g.name} <span className="text-slate-500">{g.quantity} {g.unit} = {money(g.amount)}</span></li>)}
                </ul>

                {tab === 'review' && w.reason && w.reason !== 'new' && (
                  <p className="mt-2 text-xs text-amber-800 bg-amber-50 rounded-lg px-2 py-1.5">
                    {w.reason === 'correction' ? 'კორექტირებული ფაქტურაა: მიაბით იმ ხარჯს, რომელსაც ეხება.' : 'ამ მიმწოდებლის ახლო თარიღის ხარჯი უკვე გაქვთ. თუ ეს იგივე შესყიდვაა, მიაბით და არა დაამატოთ.'}
                  </p>
                )}
                {tab === 'done' && (
                  <p className="mt-2 text-xs text-slate-600">
                    {STATE_LABEL[w.state]}{expense && <>: <b className="text-indigo-700">{expense.title}</b></>}{lost && ' — ხარჯი წაშლილია'}
                    {lost && canEdit && <button disabled={busy} onClick={() => act(() => onSetState([w.id], 'review'))} className={`${gray} ml-2`}>რიგში დაბრუნება</button>}
                  </p>
                )}

                {canEdit && tab === 'review' && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <select aria-label="კატეგორია" value={category[w.id] || ''} onChange={(e) => setCategory({ ...category, [w.id]: e.target.value })} className={`${field} max-w-[190px]`}>
                      <option value="">კატეგორია: ავტომატურად</option>
                      {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <button disabled={busy} onClick={() => act(() => onApprove([w], categories.find((c) => c.id === category[w.id])))} className={green}>სამრეცხაოსია</button>
                    <button disabled={busy} onClick={() => act(() => onSetState([w.id], 'ignored'))} className={gray}>პირადია</button>
                    <span className="flex items-center gap-1.5">
                      <select aria-label="უკვე არსებული ხარჯი" value={target} onChange={(e) => setLinkTo({ ...linkTo, [w.id]: e.target.value })} className={`${field} max-w-[210px]`}>
                        <option value="">უკვე მაქვს: აირჩიეთ ხარჯი</option>
                        {expenses.map((e) => <option key={e.id} value={e.id}>{e.title} ({money(e.amountWithVat)})</option>)}
                      </select>
                      {targetExpense && <button disabled={busy} onClick={() => act(() => onLink(w, targetExpense))} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>მიბმა</button>}
                    </span>
                  </div>
                )}
                {canEdit && tab !== 'done' && (
                  <button disabled={busy} onClick={() => act(() => onIgnoreSupplier(w.sellerTin, !ignoredSupplier))} className="mt-2 text-[11px] text-slate-500 underline hover:text-slate-800">
                    {ignoredSupplier ? 'ამ მიმწოდებლის ახალი დოკუმენტები ისევ მაჩვენე' : 'ამ მიმწოდებლისგან ყველაფერი პირადია'}
                  </button>
                )}
              </div>
            </li>
          );
        })}
        {shown.length === 0 && (
          <li className="p-10 text-center text-sm text-slate-500">{q ? 'ვერაფერი მოიძებნა.' : tab === 'review' ? 'დასადასტურებელი არაფერია.' : 'სია ცარიელია.'}</li>
        )}
      </ul>
    </div>
  );
}
