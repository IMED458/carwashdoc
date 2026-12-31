import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planReconcile } from '../../src/services/rsReconcile.mjs';
const pend = { id: 'rs-1', amount: 1000, status: 'pending' };
const pick = (r) => [r.left, r.remove, r.resize, r.addPending, r.settled];

test('დასაზუსტებელი სრულად დადასტურდა', () =>
  assert.deepEqual(pick(planReconcile({ total: 1000, payments: [pend], paidNow: 1000, paymentId: 'rs-1' })), [0, undefined, undefined, false, true]));
test('ნაწილობრივ დადასტურდა — დარჩენილი ისევ დასაზუსტებელია', () =>
  assert.deepEqual(pick(planReconcile({ total: 1000, payments: [pend], paidNow: 400, paymentId: 'rs-1' })), [600, undefined, undefined, true, false]));
test('ხელით ჩაწერილი სრული გადახდა შლის დასაზუსტებელს', () =>
  assert.deepEqual(pick(planReconcile({ total: 1000, payments: [pend], paidNow: 1000 })), [0, 'rs-1', undefined, false, true]));
test('ხელით ჩაწერილი ნაწილი ამცირებს დასაზუსტებელს', () =>
  assert.deepEqual(pick(planReconcile({ total: 1000, payments: [pend, { id: 'x', amount: 300, status: 'approved' }], paidNow: 200.1 })), [499.9, undefined, 'rs-1', false, false]));
