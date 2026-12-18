// Money rules shared by sales returns and purchase returns. Pure functions: no database.
//
// A return's value first comes off what is still owed on the bill / purchase. Only money already paid
// beyond the new (smaller) total can go back: refunded in cash / bank, or kept as an advance.

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const round3 = (n) => Math.round(Number(n || 0) * 1000) / 1000;

// Value of `qty` pieces of a line.
//   lineValue:     what the whole line is worth (sale: line_total with the bill discount shared out;
//                  purchase: purchase_price)
//   lineQty:       pieces on the line
//   returnedQty / returnedValue: already returned from this line (active returns)
// Returning the last pieces gives exactly what is left, so the line never ends up a cent off.
export function lineReturnValue({ lineValue, lineQty, qty, returnedQty = 0, returnedValue = 0 }) {
  if (qty + returnedQty >= lineQty) return round2(lineValue - returnedValue);
  return round2((Number(lineValue) * qty) / lineQty);
}

// Same for a weight.
export function lineReturnWeight({ lineWeight, lineQty, qty, returnedQty = 0, returnedWeight = 0 }) {
  if (qty + returnedQty >= lineQty) return round3(lineWeight - returnedWeight);
  return round3((Number(lineWeight) * qty) / lineQty);
}

// A sale line's worth after the whole-bill discount: line_total × bill total / sum of line totals.
// (line_total already carries the line's own discount.) Same rule as the profit report.
export function saleLineValue(lineTotal, billTotal, sumLineTotals) {
  if (!(Number(sumLineTotals) > 0)) return round2(lineTotal);
  return round2((Number(lineTotal) * Number(billTotal)) / Number(sumLineTotals));
}

// How a return of `value` settles on a document.
//   total:      the document's total (sale total / purchase total_amount)
//   returned:   value of earlier active returns
//   paid:       money allocated to it (paid_amount)
//   refunded:   money already given back on earlier returns
//   value:      this return's value (after any deduction)
// Returns { owedBefore, owedAfter, offBalance, excess }:
//   offBalance: how much of the return just lowers what is still owed
//   excess:     money already paid beyond the new total: to refund or keep as an advance
export function settleReturn({ total, returned = 0, paid = 0, refunded = 0, value }) {
  const netBefore = round2(total - returned);
  const paidNet = round2(paid - refunded);
  const owedBefore = round2(Math.max(0, netBefore - paidNet));
  const netAfter = round2(netBefore - value);
  const excess = round2(Math.max(0, paidNet - netAfter));
  const offBalance = round2(value - excess);
  return { owedBefore, owedAfter: round2(Math.max(0, netAfter - paidNet)), offBalance, excess };
}

// Splits the excess into money given back now and the part kept as an advance.
//   mode 'cash' (sales) / 'cash' (purchases): refund = the amount asked for (default: all of it), at most the excess
//   mode 'credit' / 'balance': nothing is paid out, all of it stays as an advance
// hasParty: false for a walk-in bill, which can only be refunded in full (there is no account to keep an advance in).
export function splitExcess({ excess, mode, amount = null, hasParty = true }) {
  if (excess <= 0) return { refund: 0, credit: 0 };
  if (mode !== 'cash') {
    if (!hasParty) throw new Error('A walk-in bill can only be refunded in cash');
    return { refund: 0, credit: round2(excess) };
  }
  const refund = round2(amount === null || amount === undefined ? excess : amount);
  if (refund < 0) throw new Error('The refund cannot be negative');
  if (refund > excess + 0.005) throw new Error(`At most ${excess.toFixed(2)} can be given back`);
  if (!hasParty && Math.abs(refund - excess) > 0.005) throw new Error(`A walk-in customer must be given back all of ${excess.toFixed(2)}`);
  return { refund: Math.min(refund, round2(excess)), credit: round2(Math.max(0, excess - refund)) };
}
