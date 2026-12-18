import { metalSubtotals } from '../../utils/metal';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Grid, Link, Typography } from '@mui/material';
import StatCard from '../../components/StatCard';
import BarChart from '../../components/BarChart';
import { formatAmount, formatDate, formatDateTime, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS } from '../../utils/payments';
import { REFUND_MODES } from '../../utils/returns';
import { downloadCsv } from '../../utils/csv';
import { CsvButton, ReportTable } from './ReportParts';

const shortDay = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

// Every day in the range, so days without returns show as empty bars.
export function fillReturnDays(from, to, rows) {
  const byDay = new Map(rows.map((r) => [String(r.day).slice(0, 10), r]));
  const out = [];
  const [y, m, d] = from.split('-').map(Number);
  for (let dt = new Date(y, m - 1, d); ; dt.setDate(dt.getDate() + 1)) {
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    if (key > to || out.length > 400) break;
    const r = byDay.get(key);
    out.push({ key, label: shortDay(key), value: r ? Number(r.total) : 0, detail: r ? `${r.returns} return(s)` : 'No returns' });
  }
  return out;
}

const refundLabel = (r) => (r.refund_mode === 'cash' && r.refund_method ? `Refund · ${PAYMENT_METHODS[r.refund_method]}` : REFUND_MODES[r.refund_mode]?.label);

export default function SalesReturnsReport({ data }) {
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
      onCsv={() => downloadCsv(file(`sales_returns_by_${key.toLowerCase()}`), [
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
          <StatCard tone="gold" label="Returned" note={`${t.returns} return(s) from ${t.bills} bill(s)${t.cancelled ? ` · ${t.cancelled} cancelled` : ''}`} value={formatAmount(Math.round(t.total))} />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard tone="light" label="Metal back in stock" note={`${t.pieces} pcs`} value={formatAmount(t.net_g)} unit="g" />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard tone="light" label="Refunded" note={`Kept as advance ${formatMoney(t.credited)} · off balances ${formatMoney(t.off_balance)}`} value={formatAmount(Math.round(t.refunded))} />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard tone="gray" label="Return rate" note={`Of ${formatMoney(t.sales)} sales in the period${t.deductions ? ` · deductions ${formatMoney(t.deductions)}` : ''}`}
            value={t.return_rate_percent === null ? '—' : t.return_rate_percent} unit={t.return_rate_percent === null ? undefined : '%'} />
        </Grid>
      </Grid>

      <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '28px', p: 2.5, mb: 2.5, breakInside: 'avoid' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
          <Typography sx={{ fontWeight: 600, flexGrow: 1 }}>Returns per day</Typography>
          <CsvButton onClick={() => downloadCsv(file('sales_returns_by_day'), [
            { label: 'Date', value: (r) => r.key }, { label: 'Returned', value: (r) => r.value }, { label: 'Returns', value: (r) => r.detail },
          ], days)} />
        </Box>
        <BarChart data={days} format={(v) => formatMoney(v)} />
      </Box>

      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, lg: 6 }}>
          <ReportTable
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
          />
        </Grid>
        <Grid size={{ xs: 12, lg: 6 }}>
          <ReportTable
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
          />
        </Grid>
        <Grid size={{ xs: 12, lg: 6 }}>{breakdown('By category', data.by_category, 'Category')}</Grid>
        <Grid size={{ xs: 12, lg: 6 }}>{breakdown('By metal and grade', data.by_karat, 'Grade')}</Grid>
      </Grid>

      <ReportTable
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
      />
      <Typography variant="caption" color="text.secondary">
        {formatDate(data.from)} – {formatDate(data.to)}. Returns are counted on the day the items came back. Item amounts are before any deduction kept by the shop
        ({formatMoney(t.deductions)} in this period). Cancelled returns are left out.
      </Typography>
    </>
  );
}
