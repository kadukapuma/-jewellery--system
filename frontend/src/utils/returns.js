// Same money rules as backend/src/services/returns.js, for the live summary on the return forms.
// The server works the figures out again when saving; these only show what will happen.

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const round3 = (n) => Math.round(Number(n || 0) * 1000) / 1000;

// Value of `qty` pieces of a line; the last pieces take exactly what is left of it.
export function lineReturnValue({ lineValue, lineQty, qty, returnedQty = 0, returnedValue = 0 }) {
  if (!qty) return 0;
  if (qty + returnedQty >= lineQty) return round2(lineValue - returnedValue);
  return round2((Number(lineValue) * qty) / lineQty);
}

export function lineReturnWeight({ lineWeight, lineQty, qty, returnedQty = 0, returnedWeight = 0 }) {
  if (!qty) return 0;
  if (qty + returnedQty >= lineQty) return round3(lineWeight - returnedWeight);
  return round3((Number(lineWeight) * qty) / lineQty);
}

// { offBalance, excess }: how much of the return lowers what is owed, and how much was already paid beyond the new total.
export function settleReturn({ total, returned = 0, paid = 0, refunded = 0, value }) {
  const netBefore = round2(total - returned);
  const paidNet = round2(paid - refunded);
  const netAfter = round2(netBefore - value);
  const excess = round2(Math.max(0, paidNet - netAfter));
  return { owedBefore: round2(Math.max(0, netBefore - paidNet)), offBalance: round2(value - excess), excess };
}

export const REFUND_MODES = {
  cash: { label: 'Give money back', hint: 'Cash or bank refund now: money out of the shop' },
  credit: { label: 'Keep as advance', hint: 'Stays with the shop as the customer\'s advance and pays their other bills' },
};

export const SETTLEMENTS = {
  balance: { label: 'Reduce what we owe', hint: 'Comes off the supplier\'s balance; anything already paid stays with them as an advance' },
  cash: { label: 'Money back from supplier', hint: 'The supplier pays the money back now: money into the shop' },
};

export const RETURN_STATUS = {
  active: { label: 'Active', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'default' },
};
