import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineReturnValue, lineReturnWeight, saleLineValue, settleReturn, splitExcess } from '../src/services/returns.js';

test('a line is returned pro rata, and the last pieces take exactly what is left', () => {
  assert.equal(lineReturnValue({ lineValue: 100, lineQty: 3, qty: 1 }), 33.33);
  assert.equal(lineReturnValue({ lineValue: 100, lineQty: 3, qty: 1, returnedQty: 1, returnedValue: 33.33 }), 33.33);
  assert.equal(lineReturnValue({ lineValue: 100, lineQty: 3, qty: 1, returnedQty: 2, returnedValue: 66.66 }), 33.34);
  assert.equal(lineReturnValue({ lineValue: 250000, lineQty: 1, qty: 1 }), 250000);
});

test('weights follow the same rule with 3 decimals', () => {
  assert.equal(lineReturnWeight({ lineWeight: 10, lineQty: 3, qty: 2 }), 6.667);
  assert.equal(lineReturnWeight({ lineWeight: 10, lineQty: 3, qty: 1, returnedQty: 2, returnedWeight: 6.667 }), 3.333);
});

test('a whole-bill discount is shared over the lines', () => {
  // lines 60 000 + 40 000, Admin took 10 000 off the bill: total 90 000
  assert.equal(saleLineValue(60000, 90000, 100000), 54000);
  assert.equal(saleLineValue(40000, 90000, 100000), 36000);
  assert.equal(saleLineValue(500, 500, 0), 500);
});

test('fully paid bill: the whole return can be given back', () => {
  const s = settleReturn({ total: 100000, paid: 100000, value: 40000 });
  assert.deepEqual(s, { owedBefore: 0, owedAfter: 0, offBalance: 0, excess: 40000 });
});

test('unpaid credit bill: the return only lowers what is owed', () => {
  const s = settleReturn({ total: 100000, paid: 30000, value: 40000 });
  assert.deepEqual(s, { owedBefore: 70000, owedAfter: 30000, offBalance: 40000, excess: 0 });
});

test('part paid bill: first off the balance, the rest is excess', () => {
  const s = settleReturn({ total: 100000, paid: 80000, value: 40000 });
  assert.deepEqual(s, { owedBefore: 20000, owedAfter: 0, offBalance: 20000, excess: 20000 });
});

test('earlier returns and refunds are counted', () => {
  // 100 000 bill fully paid; 30 000 returned and refunded earlier; now another 20 000 comes back
  const s = settleReturn({ total: 100000, returned: 30000, paid: 100000, refunded: 30000, value: 20000 });
  assert.deepEqual(s, { owedBefore: 0, owedAfter: 0, offBalance: 0, excess: 20000 });
  // 30 000 returned earlier as credit (allocation released, so paid is 70 000 now)
  const c = settleReturn({ total: 100000, returned: 30000, paid: 70000, value: 20000 });
  assert.equal(c.excess, 20000);
});

test('cash refunds all of the excess unless told less', () => {
  assert.deepEqual(splitExcess({ excess: 500, mode: 'cash' }), { refund: 500, credit: 0 });
  assert.deepEqual(splitExcess({ excess: 500, mode: 'cash', amount: 200 }), { refund: 200, credit: 300 });
  assert.throws(() => splitExcess({ excess: 500, mode: 'cash', amount: 600 }), /At most 500.00/);
});

test('credit keeps all of the excess as an advance', () => {
  assert.deepEqual(splitExcess({ excess: 500, mode: 'credit' }), { refund: 0, credit: 500 });
  assert.deepEqual(splitExcess({ excess: 0, mode: 'credit', hasParty: false }), { refund: 0, credit: 0 });
});

test('a walk-in must get all of the excess back in cash', () => {
  assert.throws(() => splitExcess({ excess: 500, mode: 'credit', hasParty: false }), /walk-in/);
  assert.throws(() => splitExcess({ excess: 500, mode: 'cash', amount: 100, hasParty: false }), /walk-in/);
  assert.deepEqual(splitExcess({ excess: 500, mode: 'cash', hasParty: false }), { refund: 500, credit: 0 });
});

test('supplier settlement "balance" behaves like credit', () => {
  assert.deepEqual(splitExcess({ excess: 1200, mode: 'balance' }), { refund: 0, credit: 1200 });
});
