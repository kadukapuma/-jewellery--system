import { registerFilters } from './Registers';

const grade = ['category', 'metal', 'karat'];
const returns = { items: 'Returned items', reason: 'Reason', grade: 'Metal and grade', category: 'Category', day: 'Day' };
const groups = {
  sales: { day: 'Day', grade: 'Metal and grade', category: 'Category', method: 'Payment method', cashier: 'Cashier' },
  'sales-returns': { ...returns, customer: 'Customer' },
  'purchase-returns': { ...returns, supplier: 'Supplier' },
  profit: { items: 'Individual items', category: 'Category' },
  stock: { category: 'Category and karat', attention: 'Slow-moving or untagged items' },
  wastage: { jobs: 'Individual jobs', craftsman: 'Craftsman' },
};

const parties = { customers: 'Customers', suppliers: 'Suppliers', craftsmen: 'Craftsmen' };

export function groupOptions(report, data) {
  if (report.key === 'balances') return Object.entries(parties).filter(([key]) => data?.[key]);
  return Object.entries(groups[report.key] || {});
}

export function filterFields(report, data) {
  if (!data) return [];
  if (report.columns) return registerFilters(report, data.rows);
  switch (report.key) {
    case 'sales': return [{ key: 'customer_type', label: 'Customer type', options: ['Registered', 'Walk-in'] }];
    case 'stock': return registerFilters({ fields: grade }, data.groups);
    case 'profit': return [{ key: 'category', label: 'Category', options: data.by_category.map(r => r.label) }];
    case 'wastage': return [{ key: 'craftsman_id', label: 'Craftsman', options: data.by_craftsman.map(r => ({ value: r.id, label: r.name })) }];
    case 'sales-returns': return [{ key: 'customer_id', label: 'Customer', options: data.by_customer.filter(r => r.id).map(r => ({ value: r.id, label: r.label })) }];
    case 'purchase-returns': return [{ key: 'supplier_id', label: 'Supplier', options: data.by_supplier.map(r => ({ value: r.id, label: r.label })) }];
    default: return [];
  }
}

export function localPreview(report, data, filters, group) {
  if (!data) return null;
  const search = filters.search?.trim().toLowerCase().replaceAll('_', ' ');
  const matches = (row, fields) => fields.every(k => !filters[k] || row[k] === filters[k]);
  const contains = values => !search || values.some(v => String(v ?? '').toLowerCase().replaceAll('_', ' ').includes(search));
  if (report.columns) {
    return { ...data, rows: data.rows.filter(row => matches(row, report.fields)
      && contains(report.columns.map(k => row[k]))) };
  }
  if (report.key === 'balances') {
    return { [group]: data[group].filter(r => contains([r.name, r.phone])) };
  }
  if (report.key === 'stock' && grade.some(k => filters[k])) {
    const groups = data.groups.filter(row => matches(row, grade));
    const totals = {};
    for (const key of ['pieces', 'net_g', 'value_now', 'cost']) {
      if (data.totals[key] !== undefined) totals[key] = groups.reduce((sum, r) => sum + r[key], 0);
    }
    return { groups, totals, slow_or_untagged: data.slow_or_untagged.filter(row => matches(row, grade)) };
  }
  return data;
}
