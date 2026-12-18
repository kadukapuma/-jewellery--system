import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockReceipts, orderStanding, splitCancel } from '../src/services/advanceOrders.js';

test('balance follows today\'s price', () => {
  assert.deepEqual(orderStanding(250000, 100000), { total: 250000, paid: 100000, balance: 150000, extra: 0, fully_paid: false });
  // gold went up: more to pay
  assert.equal(orderStanding(262500, 100000).balance, 162500);
});

test('paid in full, and paid beyond the price when the gold rate fell', () => {
  assert.deepEqual(orderStanding(240000, 240000), { total: 240000, paid: 240000, balance: 0, extra: 0, fully_paid: true });
  assert.deepEqual(orderStanding(235000, 240000), { total: 235000, paid: 240000, balance: 0, extra: 5000, fully_paid: true });
});

test('cancel with a cash refund: the shop keeps the deduction, the rest goes back', () => {
  assert.deepEqual(splitCancel({ paid: 50000, deduction: 2000, mode: 'cash' }), { deduction: 2000, refund: 48000, credit: 0 });
});

test('cancel kept as credit: nothing is paid out', () => {
  assert.deepEqual(splitCancel({ paid: 50000, deduction: 0, mode: 'credit' }), { deduction: 0, refund: 0, credit: 50000 });
  assert.deepEqual(splitCancel({ paid: 50000, deduction: 50000, mode: 'cash' }), { deduction: 50000, refund: 0, credit: 0 });
});

test('the deduction cannot be more than was paid, or negative', () => {
  assert.throws(() => splitCancel({ paid: 1000, deduction: 1500, mode: 'cash' }), /cannot be more/);
  assert.throws(() => splitCancel({ paid: 1000, deduction: -1, mode: 'cash' }), /negative/);
});

test('the settled amount is locked on the receipts, newest first', () => {
  const receipts = [
    { id: 1, amount: 20000 },
    { id: 2, amount: 10000 },
    { id: 3, amount: 5000 },
  ];
  assert.deepEqual(lockReceipts(receipts, 12000), [{ id: 3, lock: 5000 }, { id: 2, lock: 7000 }]);
  assert.deepEqual(lockReceipts(receipts, 0), []);
  assert.deepEqual(lockReceipts(receipts, 35000), [{ id: 3, lock: 5000 }, { id: 2, lock: 10000 }, { id: 1, lock: 20000 }]);
});

test('only the free part of a receipt can be locked', () => {
  const receipts = [{ id: 1, amount: 10000, allocated: 4000 }, { id: 2, amount: 5000, locked_amount: 5000 }];
  assert.deepEqual(lockReceipts(receipts, 6000), [{ id: 1, lock: 6000 }]);
  assert.throws(() => lockReceipts(receipts, 6001), /free to settle/);
});
