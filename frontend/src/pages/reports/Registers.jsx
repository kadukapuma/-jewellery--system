import { formatDate, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { downloadCsv } from '../../utils/csv';
import { ReportTable } from './ReportParts';

const count = n => Number(n).toLocaleString();
const grade = ['category', 'metal', 'karat'];
const labels = {
  sale_date: 'Sold', invoice_no: 'Invoice', customer: 'Customer', cashier: 'Cashier',
  discount: 'Discount', total: 'Total', balance: 'Balance', settlement: 'Settlement',
  item_code: 'Code', name: 'Item', category: 'Category', metal: 'Metal', karat: 'Grade',
  qty: 'Pieces', billed_weight_g: 'Billed weight', line_total: 'Line total',
  payment_date: 'Received', receipt_no: 'Receipt', method: 'Method', amount: 'Amount',
  status: 'Status', tag: 'Tag', days: 'Days in stock', stock_qty: 'Pieces', net_g: 'Net weight',
  job_no: 'Job', issue_date: 'Issued', completed_date: 'Completed', craftsman: 'Craftsman',
  issued_weight_g: 'Issued weight',
};

export const registers = [
  {
    key: 'invoices', label: 'Sales invoices', description: 'Completed bills, discounts and outstanding balances',
    perms: ['reports.sales'], extra: 'sales.view', fields: ['cashier', 'settlement', 'customer'],
    columns: ['sale_date', 'invoice_no', 'customer', 'cashier', 'settlement', 'discount', 'total', 'balance'],
    sums: { discount: formatMoney, total: formatMoney, balance: formatMoney },
  },
  {
    key: 'sold-items', label: 'Items sold', description: 'Sale lines before bill discounts and returns',
    perms: ['reports.sales'], fields: grade,
    columns: ['sale_date', 'invoice_no', 'item_code', 'name', ...grade, 'qty', 'billed_weight_g', 'line_total'],
    sums: { qty: count, billed_weight_g: formatWeight, line_total: formatMoney },
  },
  {
    key: 'receipts', label: 'Customer receipts', description: 'Active receipts by payment date and method',
    perms: ['reports.sales'], extra: 'customer_payments.view', fields: ['method', 'customer'],
    columns: ['payment_date', 'receipt_no', 'customer', 'invoice_no', 'method', 'amount'],
    sums: { amount: formatMoney },
  },
  {
    key: 'inventory', label: 'Stock register', description: 'Available and reserved items, age and tag status',
    perms: ['reports.stock'], snapshot: true, fields: [...grade, 'status', 'tag'],
    columns: ['item_code', 'name', ...grade, 'status', 'tag', 'days', 'stock_qty', 'net_g'],
    sums: { stock_qty: count, net_g: formatWeight },
  },
  {
    key: 'jobs', label: 'Workshop jobs', description: 'Jobs by issue date, craftsman and current status',
    perms: ['reports.wastage'], fields: ['craftsman', 'status', ...grade],
    columns: ['issue_date', 'job_no', 'craftsman', ...grade, 'status', 'completed_date', 'issued_weight_g'],
    sums: { issued_weight_g: formatWeight },
  },
];

function displayText(key, value) {
  if (value == null) return '—';
  if (['method', 'status', 'metal'].includes(key)) {
    return value.replaceAll('_', ' ').replace(/^./, first => first.toUpperCase());
  }
  return value;
}

export function registerFilters(report, rows) {
  return report.fields.map(key => ({
    key, label: labels[key], options: [...new Set(rows.map(r => r[key]))].filter(Boolean).sort()
      .map(value => ({ value, label: displayText(key, value) })),
  }));
}

export function Register({ report, data }) {
  const { rows } = data;
  const columns = report.columns.map(key => {
    const format = report.sums[key] || (key.endsWith('_date') ? formatDate : v => displayText(key, v));
    return {
      label: labels[key], align: report.sums[key] ? 'right' : 'left',
      render: row => format(row[key]), value: row => row[key],
    };
  });
  const footer = report.columns.map((key, i) => {
    if (!i) return 'Total';
    const format = report.sums[key];
    return format && format(rows.reduce((sum, row) => sum + Number(row[key]), 0));
  });
  return <ReportTable title={`${report.label} (${rows.length})`} columns={columns} rows={rows}
    footer={footer} empty="No matching records"
    onCsv={() => downloadCsv(`${report.key}${data.from ? '_' + data.from + '_' + data.to : ''}.csv`, columns, rows)} />;
}
