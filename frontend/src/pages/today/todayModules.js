import { METHOD_LABELS } from '../../utils/payments';
import { ACCOUNTS, CASH_ENTRY_TYPES } from '../../utils/finance';

// How each module's transactions are shown, and which page a row opens.
export const MODULE_UI = {
  sales: { partyLabel: 'Customer', methodLabel: 'Payment', link: (r) => `/sales/${r.id}` },
  sales_returns: { partyLabel: 'Customer', methodLabel: 'Money', link: (r) => `/sales-returns/${r.id}` },
  receipts: { partyLabel: 'Customer', methodLabel: 'Method' },
  old_gold: { partyLabel: 'Customer', methodLabel: 'Mode', link: (r) => `/old-gold/${r.id}` },
  purchases: { partyLabel: 'Supplier', methodLabel: 'Payment', link: (r) => `/purchases/${r.id}` },
  purchase_returns: { partyLabel: 'Supplier', methodLabel: 'Settled by', link: (r) => `/purchase-returns/${r.id}` },
  supplier_payments: { partyLabel: 'Supplier', methodLabel: 'Method' },
  craftsman_payments: { partyLabel: 'Craftsman', methodLabel: 'Method' },
  repairs: { partyLabel: 'Customer', methodLabel: 'Today', link: (r) => `/repairs/${r.id}` },
  advance_orders: { partyLabel: 'Customer', methodLabel: 'Today', link: (r) => `/advance-orders/${r.id}` },
  craft_jobs: { partyLabel: 'Craftsman', methodLabel: 'Today' },
  expenses: { partyLabel: 'Paid to', methodLabel: 'Method' },
  cash_entries: { partyLabel: 'Entry type', methodLabel: 'Account' },
};

// Everyone who can see at least one module can open the page.
export const TODAY_PERMS = [
  'sales.view', 'sales_returns.view', 'purchase_returns.view', 'customer_payments.view', 'old_gold.view', 'purchases.view', 'supplier_payments.view',
  'craftsman_account.view', 'repairs.view', 'advance_orders.view', 'craft_jobs.view', 'expenses.view', 'finance.view',
];

const VALUE_LABELS = {
  ...METHOD_LABELS,
  ...ACCOUNTS,
  unpaid: 'Unpaid', partial: 'Part paid', paid: 'Paid',
  credit: 'Credit', exchange: 'Exchange', balance: 'Off balance',
  received: 'Received', delivered: 'Delivered', issued: 'Issued', completed: 'Completed', opened: 'Opened', released: 'Handed over',
  active: 'Active', cancelled: 'Cancelled', ready: 'Ready', with_craftsman: 'With craftsman',
};
export const valueLabel = (v) => VALUE_LABELS[v] || CASH_ENTRY_TYPES[v]?.label || v || '—';

export const STATUS_COLORS = { cancelled: 'error', delivered: 'success', completed: 'success', released: 'success', ready: 'info', with_craftsman: 'warning' };
