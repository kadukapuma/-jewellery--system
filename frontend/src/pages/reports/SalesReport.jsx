import { metalSubtotals } from '../../utils/metal';
import { Typography } from '@mui/material';
import ReportMetric from './ReportMetric';
import { formatAmount, formatDate, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { METHOD_LABELS } from '../../utils/payments';
import { downloadCsv } from '../../utils/csv';
import { ReportTable, DailyTable } from './ReportParts';

export default function SalesReport({ data, group }) {
  const t = data.totals;
  const file = (name) => `${name}_${data.from}_${data.to}.csv`;
  const breakdown = (title, rows, key) => (
    <ReportTable
      title={title}
      rows={rows === data.by_karat ? metalSubtotals(rows) : rows}
      columns={[
        { label: key, render: (r) => r.label },
        { label: 'Pieces', align: 'right', render: (r) => r.pieces },
        { label: 'Billed weight', align: 'right', nowrap: true, render: (r) => formatWeight(r.weight_g) },
        { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
      ]}
      onCsv={() => downloadCsv(file(`sales_by_${key.toLowerCase()}`), [
        ...(rows === data.by_karat ? [{ label: 'Metal', value: (r) => r.metal }] : []),
        { label: key, value: (r) => r.label }, { label: 'Pieces', value: (r) => r.pieces },
        { label: 'Billed weight (g)', value: (r) => r.weight_g }, { label: 'Amount', value: (r) => r.amount },
      ], rows)}
    />
  );

  return (
    <>
      <div className="report-metrics">
        <ReportMetric tone="gold" label="Sales" note={`${t.bills} bill(s)${t.cancelled ? ` · ${t.cancelled} cancelled` : ''}`} value={formatAmount(Math.round(t.total))} />
        <ReportMetric tone="light" label="Metal sold" note={`${t.pieces} pcs · ${formatWeight(t.wastage_g)} wastage`} value={formatAmount(t.billed_g)} unit="g" />
        <ReportMetric tone="light" label="Making charges" note={`Discounts ${formatMoney(t.discount)}`} value={formatAmount(Math.round(t.making))} />
        <ReportMetric tone="gray" label="Still on credit" note="From these bills" value={formatAmount(Math.round(t.on_credit))} />
        {t.returns > 0 && (
          <>
            <ReportMetric tone="light" label="Returns" note={`${t.returns} return(s) · refunded ${formatMoney(t.refunded)}`} value={formatAmount(Math.round(t.returns_amount))} to="/reports?r=sales-returns" />
            <ReportMetric tone="gold" label="Net sales" note="Sales less returns in the period" value={formatAmount(Math.round(t.net_sales))} />
          </>
        )}
      </div>

      {group === 'day' && <DailyTable data={data} sales filename={file('sales_by_day')} />}
      {group === 'grade' && breakdown('By metal and grade', data.by_karat, 'Grade')}
      {group === 'category' && breakdown('By category', data.by_category, 'Category')}
      {group === 'method' && <ReportTable
        title="Money received, by payment method"
        rows={data.by_method}
        columns={[
          { label: 'Method', render: (r) => METHOD_LABELS[r.label] },
          { label: 'Receipts', align: 'right', render: (r) => r.receipts },
          { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
        ]}
        footer={['Total', data.by_method.reduce((s, r) => s + r.receipts, 0), formatMoney(data.by_method.reduce((s, r) => s + r.amount, 0))]}
        onCsv={() => downloadCsv(file('money_received'), [
          { label: 'Method', value: (r) => METHOD_LABELS[r.label] }, { label: 'Receipts', value: (r) => r.receipts }, { label: 'Amount', value: (r) => r.amount },
        ], data.by_method)}
      />}
      {group === 'cashier' && <ReportTable
        title="By cashier"
        rows={data.by_cashier}
        columns={[
          { label: 'Cashier', render: (r) => r.label },
          { label: 'Bills', align: 'right', render: (r) => r.bills },
          { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
        ]}
        onCsv={() => downloadCsv(file('sales_by_cashier'), [
          { label: 'Cashier', value: r => r.label }, { label: 'Bills', value: r => r.bills }, { label: 'Amount', value: r => r.amount },
        ], data.by_cashier)}
      />}
      <Typography variant="caption" color="text.secondary">
        {formatDate(data.from)} – {formatDate(data.to)}. Sales count bills made in the period; returns count items brought back in the period (whenever they were sold); money received counts every receipt in the period, including payments for older bills.
      </Typography>
    </>
  );
}
