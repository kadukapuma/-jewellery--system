// Money rules for advance orders (pieces kept for a customer who pays over time). Pure functions: no database.

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

// Where an order stands at today's prices.
//   total: today's price of the pieces; paid: money received on the order.
// balance: still to pay (0 when paid up); extra: paid beyond today's price (the gold rate fell).
export function orderStanding(total, paid) {
  const t = round2(total);
  const p = round2(paid);
  return { total: t, paid: p, balance: round2(Math.max(0, t - p)), extra: round2(Math.max(0, p - t)), fully_paid: p >= t - 0.005 };
}

// Cancelling an order: the shop keeps `deduction`, the rest of what was paid is either given back
// (mode 'cash': money out) or kept as the customer's advance (mode 'credit').
export function splitCancel({ paid, deduction = 0, mode }) {
  const p = round2(paid);
  const d = round2(deduction);
  if (d < 0) throw new Error('The deduction cannot be negative');
  if (d > p + 0.005) throw new Error(`The deduction cannot be more than the ${p.toFixed(2)} paid`);
  const rest = round2(Math.max(0, p - d));
  return mode === 'cash' ? { deduction: d, refund: rest, credit: 0 } : { deduction: d, refund: 0, credit: rest };
}

// The part of the order's receipts that is no longer the customer's (refunded or kept): spread over the
// receipts newest first, never more than what is free on each one. Returns [{ id, lock }] for receipts that get some.
export function lockReceipts(receipts, amount) {
  let left = round2(amount);
  const out = [];
  for (const r of [...receipts].sort((a, b) => b.id - a.id)) {
    if (left <= 0) break;
    const free = round2(Number(r.amount) - Number(r.allocated || 0) - Number(r.locked_amount || 0));
    if (free <= 0) continue;
    const lock = round2(Math.min(free, left));
    out.push({ id: r.id, lock });
    left = round2(left - lock);
  }
  if (left > 0.005) throw new Error(`Only ${round2(amount - left).toFixed(2)} of the receipts is free to settle`);
  return out;
}
