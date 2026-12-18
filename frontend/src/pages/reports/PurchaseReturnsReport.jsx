import { metalSubtotals } from '../../utils/metal';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Grid, Link, Typography } from '@mui/material';
import StatCard from '../../components/StatCard';
import BarChart from '../../components/BarChart';
import { formatAmount, formatDate, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS } from '../../utils/payments';
import { SETTLEMENTS } from '../../utils/returns';
import { downloadCsv } from '../../utils/csv';
import { CsvButton, ReportTable } from './ReportParts';
import { fillReturnDays } from './SalesReturnsReport';

const settledLabel = (r) => (r.settlement === 'cash' && r.method ? `Money back · ${PAYMENT_METHODS[r.method]}` : SETTLEMENTS[r.settlement]?.label);

export default function PurchaseReturnsReport({ data }) {
  const t = data.totals;
  const days = fillReturnDays(data.from, data.to, data.by_day);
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
      <Grid container spacing={2.5} sx={{ mb: 3 }}>
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard tone="gold" label="Sent back" note={`${t.returns} return(s) on ${t.purchases} purchase(s)${t.cancelled ? ` · ${t.cancelled} cancelled` : ''}`} value={formatAmount(Math.round(t.total))} />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard tone="light" label="Metal sent back" note={`${t.pieces} pcs`} value={formatAmount(t.weight_g)} unit="g" />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard tone="light" label="Money back" note={`Off balances ${formatMoney(t.off_balance)} · advances ${formatMoney(t.credited)}`} value={formatAmount(Math.round(t.received))} />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard tone="gray" label="Return rate" note={`Of ${formatMoney(t.bought)} bought in the period`}
            value={t.return_rate_percent === null ? '—' : t.return_rate_percent} unit={t.return_rate_percent === null ? undefined : '%'} />
        </Grid>
      </Grid>

      <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '28px', p: 2.5, mb: 2.5, breakInside: 'avoid' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
          <Typography sx={{ fontWeight: 600, flexGrow: 1 }}>Returns per day</Typography>
          <CsvButton onClick={() => downloadCsv(file('purchase_returns_by_day'), [
            { label: 'Date', value: (r) => r.key }, { label: 'Sent back', value: (r) => r.value }, { label: 'Returns', value: (r) => r.detail },
          ], days)} />
        </Box>
        <BarChart data={days} format={(v) => formatMoney(v)} />
      </Box>

      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, lg: 6 }}>
          <ReportTable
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
          />
        </Grid>
        <Grid size={{ xs: 12, lg: 6 }}>
          <ReportTable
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
          />
        </Grid>
        <Grid size={{ xs: 12, lg: 6 }}>{breakdown('By metal and grade', data.by_karat, 'Grade')}</Grid>
        <Grid size={{ xs: 12, lg: 6 }}>{breakdown('By category', data.by_category, 'Category')}</Grid>
      </Grid>

      <ReportTable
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
      />
      <Typography variant="caption" color="text.secondary">
        {formatDate(data.from)} – {formatDate(data.to)}. Returns are counted on their return date. Cancelled returns are left out.
      </Typography>
    </>
  );
}
