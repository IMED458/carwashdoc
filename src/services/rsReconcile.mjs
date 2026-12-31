/**
 * RS.GE-დან შემოსულ ხარჯს თავიდანვე აქვს „დასაზუსტებელი" გადახდა. რეალური გადახდის ჩაწერისას
 * ის უნდა შემცირდეს ან გაქრეს, თორემ მოგვიანებით დადასტურებით თანხა ორჯერ დაითვლება.
 *
 * @param {{ total: number, payments: { id: string, amount: number, status: string }[], paidNow: number, paymentId?: string }} input
 *   payments — ამ ხარჯის გადახდები ცვლილებამდე; paidNow — ახლა დადასტურებული თანხა;
 *   paymentId — თუ არსებული დასაზუსტებელი გადახდა დადასტურდა.
 * @returns {{ left: number, remove?: string, resize?: string, addPending: boolean, settled: boolean }}
 */
export function planReconcile({ total, payments, paidNow, paymentId }) {
  const others = payments.filter((p) => p.id !== paymentId);
  const paid = paidNow + others.filter((p) => p.status === 'approved').reduce((s, p) => s + p.amount, 0);
  const left = Math.max(0, Math.round((total - paid) * 100) / 100);
  const pending = others.find((p) => p.status === 'pending');
  return {
    left,
    remove: left === 0 ? pending?.id : undefined,
    resize: left > 0 ? pending?.id : undefined,
    addPending: left > 0 && !pending && !!paymentId,
    settled: left === 0,
  };
}
