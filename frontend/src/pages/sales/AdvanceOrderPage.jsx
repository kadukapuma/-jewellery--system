import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, Chip, IconButton, LinearProgress, Tooltip, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import HandOverIcon from '@mui/icons-material/StorefrontOutlined';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import api, { errorMessage } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { formatDate, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { METHOD_LABELS } from '../../utils/payments';
import { ForceLight } from '../../ColorMode';
import { ADVANCE_STATUS } from './AdvanceOrdersPage';
import { AdvancePaymentDialog, CancelOrderDialog, ReleaseOrderDialog } from './AdvanceOrderDialogs';

// Only the slip is printed: everything else on the page is hidden while printing.
const PRINT_CSS = `
  @media print {
    @page { size: A5 portrait; margin: 8mm; }
    body * { visibility: hidden !important; }
    #advance-slip, #advance-slip * { visibility: visible !important; }
    #advance-slip { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; border: none !important; padding: 0 !important; }
    .no-print { display: none !important; }
  }
`;

function Line({ label, value, strong }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, py: 0.4 }}>
      <Typography variant="body2" sx={{ color: '#555' }}>{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: strong ? 700 : 600, textAlign: 'right' }}>{value}</Typography>
    </Box>
  );
}

// Advance order slip: given to the customer when the items are kept, shown again with each payment.
export default function AdvanceOrderPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { can, user } = useAuth();
  const onReportingDb = !!user?.use_reporting_db;
  const [order, setOrder] = useState(null);
  const [shop, setShop] = useState({});
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null);

  const load = useCallback(async () => {
    try {
      const [o, sh] = await Promise.all([api.get(`/advance-orders/${id}`), api.get('/settings/shop')]);
      setOrder(o.data);
      setShop(sh.data);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!order) return <LinearProgress />;

  const active = order.status === 'active';
  const payments = order.payments.filter((p) => p.status === 'active');
  const done = () => { setDialog(null); load(); };

  return (
    <>
      <style>{PRINT_CSS}</style>
      <Box className="no-print" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2, alignItems: 'center' }}>
        <Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/advance-orders')}>All advance orders</Button>
        <Box sx={{ flexGrow: 1 }} />
        <Chip variant="outlined" label={ADVANCE_STATUS[order.status].label} color={ADVANCE_STATUS[order.status].color} />
        {active && !onReportingDb && can('advance_orders.payment') && !order.fully_paid_now && (
          <Button variant="outlined" startIcon={<PaymentsIcon />} onClick={() => setDialog('pay')}>Receive payment</Button>
        )}
        {active && !onReportingDb && can('advance_orders.release') && (
          <Button variant="contained" startIcon={<HandOverIcon />} onClick={() => setDialog('release')} disabled={order.missing_price}>Hand over</Button>
        )}
        {active && !onReportingDb && can('advance_orders.cancel') && (
          <Button color="error" startIcon={<CancelIcon />} onClick={() => setDialog('cancel')}>Cancel</Button>
        )}
        <Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()}>Print</Button>
      </Box>
      {location.state?.justCreated && (
        <Alert severity="success" className="no-print" sx={{ mb: 2 }}
          action={payments.length > 0 && (
            <Button color="inherit" size="small" startIcon={<ReceiptIcon />} onClick={() => navigate(`/advance-orders/${order.id}/receipts/${payments[0].id}`)}>
              Advance receipt
            </Button>
          )}>
          Items kept. Print the slip and give it to the customer{payments.length > 0 ? ', with the receipt for the advance' : ''}.
        </Alert>
      )}
      {active && order.missing_price && <Alert severity="warning" className="no-print" sx={{ mb: 2 }}>Today's gold price is missing for one of the karats. Update gold prices to see the price and hand over.</Alert>}
      {order.status === 'released' && (
        <Alert severity="success" className="no-print" sx={{ mb: 2 }}>
          Handed over on {formatDate(order.released_date)} with bill <RouterLink to={`/sales/${order.sale_id}`}>{order.invoice_no}</RouterLink>.
        </Alert>
      )}

      <ForceLight id="advance-slip" sx={{ maxWidth: 600, mx: 'auto', bgcolor: '#fff', border: '1px solid', borderColor: '#e5e5e5', borderRadius: '20px', p: { xs: 2, md: 4 }, color: '#000' }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2 }}>
          <Box>
            <Typography sx={{ fontSize: 20, fontWeight: 700 }}>{shop.shop_name}</Typography>
            {shop.shop_address && <Typography variant="body2">{shop.shop_address}</Typography>}
            {shop.shop_phone && <Typography variant="body2">Tel: {shop.shop_phone}</Typography>}
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography sx={{ fontSize: 16, fontWeight: 700 }}>{order.status === 'cancelled' ? 'CANCELLED ADVANCE ORDER' : 'ADVANCE ORDER'}</Typography>
            <Typography sx={{ fontSize: 18, fontWeight: 700 }}>{order.order_no}</Typography>
            <Typography variant="body2">{formatDate(order.order_date)}</Typography>
          </Box>
        </Box>

        <Box sx={{ py: 1.5, borderTop: '1px solid #ddd', borderBottom: '1px solid #ddd', mb: 1.5 }}>
          <Typography variant="caption" sx={{ color: '#555' }}>Customer</Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{order.customer_name}</Typography>
          {order.customer_phone && <Typography variant="body2">{order.customer_phone}</Typography>}
        </Box>

        <Typography variant="caption" sx={{ color: '#555' }}>Items kept</Typography>
        {order.lines.map((l) => (
          <Box key={l.id} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, py: 0.6, borderBottom: '1px dashed #eee' }}>
            <Box>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.item_code} · {l.item_name}{l.qty > 1 ? ` × ${l.qty}` : ''}</Typography>
              <Typography variant="caption" sx={{ color: '#555' }}>{l.karat_name} · {formatWeight(l.net_weight_g)}{l.qty > 1 ? ' each' : ''}</Typography>
            </Box>
            {active && (
              <Box sx={{ textAlign: 'right' }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.price_max_now !== null ? formatMoney(l.price_max_now * l.qty) : '—'}</Typography>
                {l.qty > 1 && l.price_max_now !== null && <Typography variant="caption" sx={{ color: '#555' }}>{formatMoney(l.price_max_now)} each</Typography>}
              </Box>
            )}
          </Box>
        ))}

        <Box sx={{ mt: 1.5 }}>
          {active && order.value_now !== null && <Line label="Price at today's gold rate" value={formatMoney(order.value_now)} strong />}
          {order.status === 'released' && <Line label={`Bill ${order.invoice_no}`} value={formatMoney(order.sale_total)} strong />}
          {payments.map((p) => (
            <Box key={p.id} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <Box sx={{ flex: 1 }}>
                <Line label={`Paid ${formatDate(p.payment_date)} · ${METHOD_LABELS[p.method] || p.method} · ${p.receipt_no}`} value={formatMoney(p.amount)} />
              </Box>
              <Tooltip title={`Print receipt ${p.receipt_no}`}>
                <IconButton className="no-print" size="small" onClick={() => navigate(`/advance-orders/${order.id}/receipts/${p.id}`)}>
                  <ReceiptIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
          ))}
          <Line label="Total paid" value={formatMoney(order.paid_amount)} strong />
          {active && order.balance_now !== null && <Line label="Left to pay today" value={formatMoney(order.balance_now)} strong />}
          {active && order.extra_now > 0 && <Line label="Paid beyond today's price" value={formatMoney(order.extra_now)} />}
          <Line label="Pay in full by" value={active && order.promised_date ? formatDate(order.promised_date) : null} />
          {order.status === 'cancelled' && (
            <>
              <Line label="Cancelled on" value={formatDate(order.cancel_date)} />
              {order.deduction > 0 && <Line label="Kept by the shop" value={formatMoney(order.deduction)} />}
              {order.refund_amount > 0 && <Line label={`Refunded (${METHOD_LABELS[order.refund_method] || order.refund_method})`} value={formatMoney(order.refund_amount)} strong />}
              {order.credited_amount > 0 && <Line label="Kept as customer's advance" value={formatMoney(order.credited_amount)} strong />}
              <Line label="Reason" value={order.cancel_reason} />
            </>
          )}
          <Line label="Note" value={order.notes} />
        </Box>

        {active && (
          <Typography variant="caption" sx={{ display: 'block', mt: 3, color: '#555' }}>
            These items are kept for you. The price follows the day's gold rate and is fixed on the day you pay in full and collect.
            Please bring this slip with each payment.
          </Typography>
        )}
        <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 5, gap: 4 }}>
          <Box sx={{ flex: 1, borderTop: '1px solid #999', pt: 0.5 }}><Typography variant="caption">Customer signature</Typography></Box>
          <Box sx={{ flex: 1, borderTop: '1px solid #999', pt: 0.5, textAlign: 'right' }}><Typography variant="caption">For {shop.shop_name}</Typography></Box>
        </Box>
      </ForceLight>

      {dialog === 'pay' && <AdvancePaymentDialog order={order} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog === 'release' && <ReleaseOrderDialog order={order} onClose={() => setDialog(null)} onSaved={(o) => navigate(`/sales/${o.sale_id}`)} />}
      {dialog === 'cancel' && <CancelOrderDialog order={order} onClose={() => setDialog(null)} onDone={done} />}
    </>
  );
}
