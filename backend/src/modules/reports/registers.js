import { Router } from 'express';
import { requirePermission } from '../../middleware/auth.js';
import { pool } from '../../config/db.js';

export function registers(rangeSchema) {
  const router = Router();
  function register(path, permissions, sql, dated = true) {
    router.get(path, ...permissions.map(p => requirePermission(p)), async (req, res) => {
      const range = dated ? rangeSchema.parse(req.query) : {};
      const [rows] = await pool.query(sql, dated ? [range.from, range.to] : []);
      res.json({ ...range, rows });
    });
  }

  register('/invoices', ['reports.sales', 'sales.view'], `
    SELECT s.id, s.sale_date, s.invoice_no, COALESCE(c.name, 'Walk-in') AS customer,
           u.name AS cashier, s.discount, s.total, s.balance,
           IF(s.balance > 0, 'Outstanding', 'Settled') AS settlement
    FROM sales s LEFT JOIN customers c ON c.id = s.customer_id JOIN users u ON u.id = s.created_by
    WHERE s.status = 'completed' AND s.sale_date >= ? AND s.sale_date < DATE_ADD(?, INTERVAL 1 DAY)
    ORDER BY s.sale_date DESC, s.id DESC`);

  register('/sold-items', ['reports.sales'], `
    SELECT l.id, s.sale_date, s.invoice_no, i.item_code, i.name, c.name AS category,
           k.metal, k.name AS karat, l.qty, l.billed_weight_g, l.line_total
    FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN items i ON i.id = l.item_id
    JOIN categories c ON c.id = i.category_id JOIN karats k ON k.id = l.karat_id
    WHERE s.status = 'completed' AND s.sale_date >= ? AND s.sale_date < DATE_ADD(?, INTERVAL 1 DAY)
    ORDER BY s.sale_date DESC, l.id DESC`);

  register('/receipts', ['reports.sales', 'customer_payments.view'], `
    SELECT p.id, p.payment_date, p.receipt_no, COALESCE(c.name, 'Walk-in') AS customer,
           s.invoice_no, p.method, p.amount
    FROM customer_payments p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN sales s ON s.id = p.sale_id
    WHERE p.status = 'active' AND p.payment_date >= ? AND p.payment_date < DATE_ADD(?, INTERVAL 1 DAY)
    ORDER BY p.payment_date DESC, p.id DESC`);

  register('/inventory', ['reports.stock'], `
    SELECT i.id, i.item_code, i.name, c.name AS category, k.metal, k.name AS karat, i.status,
           i.stock_qty, i.stock_qty * i.net_weight_g AS net_g, DATEDIFF(CURDATE(), DATE(i.created_at)) AS days,
           IF(i.tag_print_count > 0, 'Printed', 'Unprinted') AS tag
    FROM items i JOIN categories c ON c.id = i.category_id JOIN karats k ON k.id = i.karat_id
    WHERE i.status IN ('in_stock', 'reserved') AND i.stock_qty > 0 ORDER BY i.created_at, i.id`, false);

  register('/jobs', ['reports.wastage'], `
    SELECT j.id, j.job_no, j.issue_date, j.completed_date, j.status, c.name AS craftsman,
           cat.name AS category, k.metal, k.name AS karat, j.issued_weight_g
    FROM craft_jobs j JOIN craftsmen c ON c.id = j.craftsman_id
    JOIN categories cat ON cat.id = j.category_id JOIN karats k ON k.id = j.karat_id
    WHERE j.issue_date BETWEEN ? AND ? ORDER BY j.issue_date DESC, j.id DESC`);
  return router;
}
