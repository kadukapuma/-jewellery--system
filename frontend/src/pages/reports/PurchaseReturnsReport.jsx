import { metalSubtotals } from '../../utils/metal';
import { Link as RouterLink } from 'react-router-dom';
import { Link, Typography } from '@mui/material';
import ReportMetric from './ReportMetric';
import { formatAmount, formatDate, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS } from '../../utils/payments';
import { SETTLEMENTS } from '../../utils/returns';
import { downloadCsv } from '../../utils/csv';
import { DailyTable, ReportTable } from './ReportParts';

const settledLabel = (r) => (r.settlement === 'cash' && r.method ? `Money back · ${PAYMENT_METHODS[r.method]}` : SETTLEMENTS[r.settlement]?.label);

export default function PurchaseReturnsReport({ data, group }) {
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
      onCsv={() => downloadCsv(file(`purchase_returns_by_${key.toLowerCase()}`), [
        ...(rows === data.by_karat ? [{ label: 'Metal', value: (r) => r.metal }] : []),
        { label: key, value: (r) => r.label }, { label: 'Pieces', value: (r) => r.pieces },
        { label: 'Weight (g)', value: (r) => r.weight_g }, { label: 'Amount', value: (r) => r.amount },
      ], rows)}
    />
  );

  return (
    <>
      <div className="report-metrics">
        <ReportMetric tone="gold" label="Sent back" note={`${t.returns} return(s) on ${t.purchases} purchase(s)${t.cancelled ? ` · ${t.cancelled} cancelled` : ''}`} value={formatAmount(Math.round(t.total))} />
        <ReportMetric tone="light" label="Metal sent back" note={`${t.pieces} pcs`} value={formatAmount(t.weight_g)} unit="g" />
        <ReportMetric tone="light" label="Money back" note={`Off balances ${formatMoney(t.off_balance)} · advances ${formatMoney(t.credited)}`} value={formatAmount(Math.round(t.received))} />
        <ReportMetric tone="gray" label="Return rate" note={`Of ${formatMoney(t.bought)} bought in the period`}
            value={t.return_rate_percent === null ? '—' : t.return_rate_percent} unit={t.return_rate_percent === null ? undefined : '%'} />
      </div>

      {group === 'day' && <DailyTable data={data} filename={file('purchase_returns_by_day')} />}
      {group === 'grade' && breakdown('By metal and grade', data.by_karat, 'Grade')}
      {group === 'category' && breakdown('By category', data.by_category, 'Category')}
      {group === 'supplier' && <ReportTable
        title="By supplier"
        rows={data.by_supplier}
        columns={[
          { label: 'Supplier', render: (r) => r.label },
          { label: 'Returns', align: 'right', render: (r) => r.returns },
          { label: 'Weight', align: 'right', nowrap: true, render: (r) => formatWeight(r.weight_g) },
          { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
          { label: 'Money back', align: 'right', render: (r) => (r.received ? formatMoney(r.received) : '—') },
        ]}
        footer={['Total', t.returns, formatWeight(t.weight_g), formatMoney(t.total), formatMoney(t.received)]}
        onCsv={() => downloadCsv(file('purchase_returns_by_supplier'), [
          { label: 'Supplier', value: (r) => r.label }, { label: 'Returns', value: (r) => r.returns }, { label: 'Weight (g)', value: (r) => r.weight_g },
          { label: 'Amount', value: (r) => r.amount }, { label: 'Money back', value: (r) => r.received }, { label: 'Advance', value: (r) => r.credited },
        ], data.by_supplier)}
      />}
      {group === 'reason' && <ReportTable
        title="By reason"
        rows={data.by_reason}
        columns={[
          { label: 'Reason', render: (r) => r.label },
          { label: 'Returns', align: 'right', render: (r) => r.returns },
          { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
        ]}
        onCsv={() => downloadCsv(file('purchase_returns_by_reason'), [
          { label: 'Reason', value: (r) => r.label }, { label: 'Returns', value: (r) => r.returns }, { label: 'Amount', value: (r) => r.amount },
        ], data.by_reason)}
      />}

      {group === 'items' && <ReportTable
        title="Every item sent back"
        maxHeight={520}
        rows={data.lines}
        columns={[
          { label: 'Date', nowrap: true, render: (r) => formatDate(r.return_date) },
          { label: 'Return', nowrap: true, render: (r) => <Link component={RouterLink} to={`/purchase-returns/${r.return_id}`} underline="hover">{r.return_no}</Link> },
          { label: 'Purchase', nowrap: true, render: (r) => r.purchase_no },
          { label: 'Supplier', render: (r) => r.supplier },
          { label: 'Item', render: (r) => `${r.item_code} · ${r.item_name}${r.qty > 1 ? ` × ${r.qty}` : ''}` },
          { label: 'Weight', align: 'right', nowrap: true, render: (r) => formatWeight(r.weight_g) },
          { label: 'Amount', align: 'right', render: (r) => formatMoney(r.amount) },
          { label: 'Settled by', render: settledLabel },
          { label: 'Reason', render: (r) => r.reason },
        ]}
        footer={['Total', '', '', '', `${t.pieces} pcs`, formatWeight(t.weight_g), formatMoney(t.total), '', '']}
        onCsv={() => downloadCsv(file('purchase_returns_items'), [
          { label: 'Date', value: (r) => r.return_date }, { label: 'Return', value: (r) => r.return_no }, { label: 'Purchase', value: (r) => r.purchase_no },
          { label: 'Supplier invoice', value: (r) => r.supplier_invoice_no }, { label: 'Supplier', value: (r) => r.supplier },
          { label: 'Item code', value: (r) => r.item_code }, { label: 'Item', value: (r) => r.item_name }, { label: 'Metal', value: (r) => r.metal }, { label: 'Category', value: (r) => r.category },
          { label: 'Karat', value: (r) => r.karat }, { label: 'Qty', value: (r) => r.qty }, { label: 'Weight (g)', value: (r) => r.weight_g },
          { label: 'Amount', value: (r) => r.amount }, { label: 'Settled by', value: settledLabel }, { label: 'Reason', value: (r) => r.reason },
          { label: 'Entered by', value: (r) => r.entered_by },
        ], data.lines)}
      />}
      <Typography variant="caption" color="text.secondary">
        {formatDate(data.from)} – {formatDate(data.to)}. Returns are counted on their return date. Cancelled returns are left out.
      </Typography>
    </>
  );
}
