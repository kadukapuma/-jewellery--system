// Today's transactions, module by module. Every module returns rows in the same shape:
// { id, ref_no, time, party, method, amount, status, note, cancelled }
// Cancelled rows are listed (greyed out on screen) but left out of the count and total.

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

// DATETIME columns that fall on the day.
const ON_DAY = (col) => `${col} >= ? AND ${col} < DATE_ADD(?, INTERVAL 1 DAY)`;

export const MODULES = [
  {
    key: 'sales',
    table: 'sales',
    label: 'Sales',
    perm: 'sales.view',
    sql: `SELECT s.id, s.invoice_no AS ref_no, s.sale_date AS time, COALESCE(c.name, 'Walk-in') AS party,
                 s.payment_status AS method, s.total AS amount, s.status, s.notes AS note
          FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
          WHERE ${ON_DAY('s.sale_date')} ORDER BY s.sale_date DESC, s.id DESC`,
    params: (d) => [d, d],
  },
  {
    key: 'sales_returns',
    table: 'sales_returns',
    label: 'Sales Returns',
    perm: 'sales_returns.view',
    // A return goes to the reporting database with its bill (posting one posts the other).
    sql: `SELECT r.id, r.return_no AS ref_no, r.return_date AS time, COALESCE(c.name, 'Walk-in') AS party,
                 r.refund_mode AS method, r.total AS amount, r.status,
                 CONCAT('Bill ', s.invoice_no, IFNULL(CONCAT(' · ', r.reason), '')) AS note
          FROM sales_returns r JOIN sales s ON s.id = r.sale_id LEFT JOIN customers c ON c.id = r.customer_id
          WHERE ${ON_DAY('r.return_date')} ORDER BY r.return_date DESC, r.id DESC`,
    params: (d) => [d, d],
  },
  {
    key: 'receipts',
    table: 'customer_payments',
    label: 'Customer Receipts',
    perm: 'customer_payments.view',
    // 'old_gold' receipts are gold taken in, not money; they show under Old Gold.
    sql: `SELECT p.id, p.receipt_no AS ref_no, p.payment_date AS time, COALESCE(c.name, 'Walk-in') AS party,
                 p.method, p.amount, p.status,
                 COALESCE(CONCAT('Bill ', s.invoice_no), CONCAT('Repair ', r.repair_no), CONCAT('Advance order ', ao.order_no), p.notes) AS note
          FROM customer_payments p
          LEFT JOIN customers c ON c.id = p.customer_id
          LEFT JOIN sales s ON s.id = p.sale_id
          LEFT JOIN repair_orders r ON r.id = p.repair_id
          LEFT JOIN advance_orders ao ON ao.id = p.advance_order_id
          WHERE p.method <> 'old_gold' AND ${ON_DAY('p.payment_date')} ORDER BY p.payment_date DESC, p.id DESC`,
    params: (d) => [d, d],
  },
  {
    key: 'old_gold',
    table: 'old_gold_receipts',
    label: 'Old Gold',
    perm: 'old_gold.view',
    sql: `SELECT o.id, o.receipt_no AS ref_no, o.created_at AS time, COALESCE(c.name, 'Walk-in') AS party,
                 o.mode AS method, o.total_value AS amount, o.status,
                 CONCAT(FORMAT(o.total_net_weight_g, 3), ' g') AS note
          FROM old_gold_receipts o LEFT JOIN customers c ON c.id = o.customer_id
          WHERE o.receipt_date = ? ORDER BY o.id DESC`,
    params: (d) => [d],
  },
  {
    key: 'purchases',
    table: 'purchases',
    label: 'Purchases',
    perm: 'purchases.view',
    sql: `SELECT pu.id, pu.purchase_no AS ref_no, pu.created_at AS time, sp.name AS party,
                 pu.payment_status AS method, pu.total_amount AS amount, 'active' AS status,
                 CONCAT(FORMAT(pu.total_weight_g, 3), ' g', IFNULL(CONCAT(' · Inv ', pu.supplier_invoice_no), '')) AS note
          FROM purchases pu JOIN suppliers sp ON sp.id = pu.supplier_id
          WHERE pu.purchase_date = ? ORDER BY pu.id DESC`,
    params: (d) => [d],
  },
  {
    key: 'purchase_returns',
    table: 'purchase_returns',
    label: 'Purchase Returns',
    perm: 'purchase_returns.view',
    sql: `SELECT r.id, r.return_no AS ref_no, r.created_at AS time, sp.name AS party,
                 r.settlement AS method, r.total_amount AS amount, r.status,
                 CONCAT(pu.purchase_no, ' · ', FORMAT(r.total_weight_g, 3), ' g', IFNULL(CONCAT(' · ', r.reason), '')) AS note
          FROM purchase_returns r JOIN purchases pu ON pu.id = r.purchase_id JOIN suppliers sp ON sp.id = r.supplier_id
          WHERE r.return_date = ? ORDER BY r.id DESC`,
    params: (d) => [d],
  },
  {
    key: 'supplier_payments',
    table: 'supplier_payments',
    label: 'Supplier Payments',
    perm: 'supplier_payments.view',
    sql: `SELECT p.id, p.payment_no AS ref_no, p.created_at AS time, s.name AS party,
                 p.method, p.amount, p.status, p.notes AS note
          FROM supplier_payments p JOIN suppliers s ON s.id = p.supplier_id
          WHERE p.payment_date = ? ORDER BY p.id DESC`,
    params: (d) => [d],
  },
  {
    key: 'craftsman_payments',
    table: 'craftsman_payments',
    label: 'Craftsman Payments',
    perm: 'craftsman_account.view',
    sql: `SELECT p.id, p.payment_no AS ref_no, p.created_at AS time, cm.name AS party,
                 p.method, p.amount, p.status, COALESCE(CONCAT('Job ', j.job_no), p.notes) AS note
          FROM craftsman_payments p
          JOIN craftsmen cm ON cm.id = p.craftsman_id
          LEFT JOIN craft_jobs j ON j.id = p.craft_job_id
          WHERE p.payment_date = ? ORDER BY p.id DESC`,
    params: (d) => [d],
  },
  {
    key: 'repairs',
    table: 'repair_orders',
    label: 'Repairs',
    perm: 'repairs.view',
    // Taken in or handed back today.
    sql: `SELECT r.id, r.repair_no AS ref_no, r.updated_at AS time, c.name AS party,
                 CASE WHEN r.delivered_date = ? THEN 'delivered' ELSE 'received' END AS method,
                 CASE WHEN r.status = 'delivered' THEN r.total_charge ELSE r.estimated_charge END AS amount,
                 r.status, r.item_description AS note
          FROM repair_orders r JOIN customers c ON c.id = r.customer_id
          WHERE r.received_date = ? OR r.delivered_date = ? ORDER BY r.id DESC`,
    params: (d) => [d, d, d],
  },
  {
    key: 'advance_orders',
    table: 'advance_orders',
    label: 'Advance Orders',
    perm: 'advance_orders.view',
    // Opened, handed over or cancelled today. Amount: money paid on the order.
    sql: `SELECT o.id, o.order_no AS ref_no, o.updated_at AS time, c.name AS party,
                 CASE WHEN o.cancel_date = ? THEN 'cancelled' WHEN o.released_date = ? THEN 'released' ELSE 'opened' END AS method,
                 COALESCE((SELECT SUM(p.amount) FROM customer_payments p WHERE p.advance_order_id = o.id AND p.status = 'active'), 0) AS amount,
                 o.status,
                 (SELECT GROUP_CONCAT(i.item_code ORDER BY l.id SEPARATOR ', ') FROM advance_order_lines l JOIN items i ON i.id = l.item_id WHERE l.order_id = o.id) AS note
          FROM advance_orders o JOIN customers c ON c.id = o.customer_id
          WHERE o.order_date = ? OR o.released_date = ? OR o.cancel_date = ? ORDER BY o.id DESC`,
    params: (d) => [d, d, d, d, d],
  },
  {
    key: 'craft_jobs',
    table: 'craft_jobs',
    label: 'Craft Jobs',
    perm: 'craft_jobs.view',
    // Issued or completed today.
    sql: `SELECT j.id, j.job_no AS ref_no, j.updated_at AS time, cm.name AS party,
                 CASE WHEN j.completed_date = ? THEN 'completed' ELSE 'issued' END AS method,
                 j.making_charge AS amount, j.status,
                 CONCAT(FORMAT(j.issued_weight_g, 3), ' g', IFNULL(CONCAT(' · ', j.description), '')) AS note
          FROM craft_jobs j JOIN craftsmen cm ON cm.id = j.craftsman_id
          WHERE j.issue_date = ? OR j.completed_date = ? ORDER BY j.id DESC`,
    params: (d) => [d, d, d],
  },
  {
    key: 'expenses',
    table: 'expenses',
    label: 'Expenses',
    perm: 'expenses.view',
    sql: `SELECT e.id, e.expense_no AS ref_no, e.created_at AS time, COALESCE(e.paid_to, ec.name) AS party,
                 e.method, e.amount, e.status, CONCAT(ec.name, IFNULL(CONCAT(' · ', e.notes), '')) AS note
          FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id
          WHERE e.expense_date = ? ORDER BY e.id DESC`,
    params: (d) => [d],
  },
  {
    key: 'cash_entries',
    table: 'cash_entries',
    label: 'Cash & Bank Entries',
    perm: 'finance.view',
    sql: `SELECT ce.id, ce.entry_no AS ref_no, ce.created_at AS time, ce.entry_type AS party,
                 ce.account AS method, ce.amount, ce.status,
                 TRIM(BOTH ' · ' FROM CONCAT_WS(' · ', CONCAT_WS(' → ', b.account_name, tb.account_name), ce.notes)) AS note
          FROM cash_entries ce
          LEFT JOIN bank_accounts b ON b.id = ce.bank_account_id
          LEFT JOIN bank_accounts tb ON tb.id = ce.to_bank_account_id
          WHERE ce.entry_date = ? ORDER BY ce.id DESC`,
    params: (d) => [d],
  },
];

export const findModule = (key) => MODULES.find((m) => m.key === key);
export const findModuleByTable = (table) => MODULES.find((m) => m.table === table);

// Ids (of `ids`) of this module's table that are posted to the reporting database. `db`: the live pool.
export async function postedIds(db, mod, ids) {
  if (!ids.length) return new Set();
  const [rows] = await db.query('SELECT row_id FROM report_posts WHERE table_name = ? AND row_id IN (?)', [mod.table, ids]);
  return new Set(rows.map((r) => r.row_id));
}

export async function moduleRows(db, mod, date) {
  const [rows] = await db.query(mod.sql, mod.params(date));
  return rows.map((r) => ({ ...r, amount: round2(r.amount), cancelled: r.status === 'cancelled' }));
}

export function summarize(mod, rows) {
  const live = rows.filter((r) => !r.cancelled);
  return {
    key: mod.key,
    label: mod.label,
    count: live.length,
    total: round2(live.reduce((s, r) => s + r.amount, 0)),
    cancelled: rows.length - live.length,
  };
}
