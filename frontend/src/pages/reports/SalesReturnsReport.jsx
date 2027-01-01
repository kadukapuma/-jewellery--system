import { metalSubtotals } from '../../utils/metal';
import { Link as RouterLink } from 'react-router-dom';
import { Link, Typography } from '@mui/material';
import ReportMetric from './ReportMetric';
import { formatAmount, formatDate, formatDateTime, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS } from '../../utils/payments';
import { REFUND_MODES } from '../../utils/returns';
import { downloadCsv } from '../../utils/csv';
import { DailyTable, ReportTable } from './ReportParts';

const refundLabel = (r) => (r.refund_mode === 'cash' && r.refund_method ? `Refund · ${PAYMENT_METHODS[r.refund_method]}` : REFUND_MODES[r.refund_mode]?.label);

export default function SalesReturnsReport({ data, group }) {
  const t = data.totals;
  const file = (name) => `${name}_${data.from}_${data.to}.csv`;
  const breakdown = (title, rows, key) => (
    <ReportTable
      title={title}
      rows={rows === data.by_karat ? metalSubtotals(rows) : rows}
      columns={[
        { label: key, render: (r) => r.label },
        { label: 'Pieces', align: 'right', render: (r) => r.pieces },
        { label: 'Weight', align: 'right', nowrap: true, render: (r) => formatWeight(r.weight_g) },
        { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
      ]}
      onCsv={() => downloadCsv(file(`sales_returns_by_${key.toLowerCase()}`), [
        ...(rows === data.by_karat ? [{ label: 'Metal', value: (r) => r.metal }] : []),
        { label: key, value: (r) => r.label }, { label: 'Pieces', value: (r) => r.pieces },
        { label: 'Weight (g)', value: (r) => r.weight_g }, { label: 'Amount', value: (r) => r.amount },
      ], rows)}
    />
  );

  return (
    <>
      <div className="report-metrics">
        <ReportMetric tone="gold" label="Returned" note={`${t.returns} return(s) from ${t.bills} bill(s)${t.cancelled ? ` · ${t.cancelled} cancelled` : ''}`} value={formatAmount(Math.round(t.total))} />
        <ReportMetric tone="light" label="Metal back in stock" note={`${t.pieces} pcs`} value={formatAmount(t.net_g)} unit="g" />
        <ReportMetric tone="light" label="Refunded" note={`Kept as advance ${formatMoney(t.credited)} · off balances ${formatMoney(t.off_balance)}`} value={formatAmount(Math.round(t.refunded))} />
        <ReportMetric tone="gray" label="Return rate" note={`Of ${formatMoney(t.sales)} sales in the period${t.deductions ? ` · deductions ${formatMoney(t.deductions)}` : ''}`}
            value={t.return_rate_percent === null ? '—' : t.return_rate_percent} unit={t.return_rate_percent === null ? undefined : '%'} />
      </div>

      {group === 'day' && <DailyTable data={data} filename={file('sales_returns_by_day')} />}
      {group === 'grade' && breakdown('By metal and grade', data.by_karat, 'Grade')}
      {group === 'category' && breakdown('By category', data.by_category, 'Category')}
      {group === 'reason' && <ReportTable
        title="By reason"
        rows={data.by_reason}
        columns={[
          { label: 'Reason', render: (r) => r.label },
          { label: 'Returns', align: 'right', render: (r) => r.returns },
          { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
        ]}
        footer={['Total', t.returns, formatMoney(t.total)]}
        onCsv={() => downloadCsv(file('sales_returns_by_reason'), [
          { label: 'Reason', value: (r) => r.label }, { label: 'Returns', value: (r) => r.returns }, { label: 'Amount', value: (r) => r.amount },
        ], data.by_reason)}
      />}
      {group === 'customer' && <ReportTable
        title="By customer"
        rows={data.by_customer}
        columns={[
          { label: 'Customer', render: (r) => r.label },
          { label: 'Returns', align: 'right', render: (r) => r.returns },
          { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
          { label: 'Refunded', align: 'right', render: (r) => (r.refunded ? formatMoney(r.refunded) : '—') },
          { label: 'To advance', align: 'right', render: (r) => (r.credited ? formatMoney(r.credited) : '—') },
        ]}
        onCsv={() => downloadCsv(file('sales_returns_by_customer'), [
          { label: 'Customer', value: (r) => r.label }, { label: 'Returns', value: (r) => r.returns }, { label: 'Amount', value: (r) => r.amount },
          { label: 'Refunded', value: (r) => r.refunded }, { label: 'To advance', value: (r) => r.credited },
        ], data.by_customer)}
      />}

      {group === 'items' && <ReportTable
        title="Every item returned"
        maxHeight={520}
        rows={data.lines}
        columns={[
          { label: 'Date', nowrap: true, render: (r) => formatDateTime(r.return_date) },
          { label: 'Return', nowrap: true, render: (r) => <Link component={RouterLink} to={`/sales-returns/${r.return_id}`} underline="hover">{r.return_no}</Link> },
          { label: 'Bill', nowrap: true, render: (r) => <Link component={RouterLink} to={`/sales/${r.sale_id}`} underline="hover">{r.invoice_no}</Link> },
          { label: 'Customer', render: (r) => r.customer },
          { label: 'Item', render: (r) => `${r.item_code} · ${r.item_name}${r.qty > 1 ? ` × ${r.qty}` : ''}` },
          { label: 'Weight', align: 'right', nowrap: true, render: (r) => formatWeight(r.net_weight_g) },
          { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
          { label: 'Money', render: refundLabel },
          { label: 'Reason', render: (r) => r.reason },
        ]}
        footer={['Total', '', '', '', `${t.pieces} pcs`, formatWeight(t.net_g), formatMoney(t.gross), '', '']}
        onCsv={() => downloadCsv(file('sales_returns_items'), [
          { label: 'Date', value: (r) => r.return_date }, { label: 'Return', value: (r) => r.return_no }, { label: 'Bill', value: (r) => r.invoice_no },
          { label: 'Bill date', value: (r) => r.sale_date }, { label: 'Customer', value: (r) => r.customer }, { label: 'Item code', value: (r) => r.item_code },
          { label: 'Item', value: (r) => r.item_name }, { label: 'Metal', value: (r) => r.metal }, { label: 'Category', value: (r) => r.category }, { label: 'Karat', value: (r) => r.karat },
          { label: 'Qty', value: (r) => r.qty }, { label: 'Net weight (g)', value: (r) => r.net_weight_g }, { label: 'Amount', value: (r) => r.amount },
          { label: 'Money', value: refundLabel }, { label: 'Reason', value: (r) => r.reason }, { label: 'Taken back by', value: (r) => r.taken_by },
        ], data.lines)}
      />}
      <Typography variant="caption" color="text.secondary">
        {formatDate(data.from)} – {formatDate(data.to)}. Returns are counted on the day the items came back. Item amounts are before any deduction kept by the shop
        ({formatMoney(t.deductions)} in this period). Cancelled returns are left out.
      </Typography>
    </>
  );
}
