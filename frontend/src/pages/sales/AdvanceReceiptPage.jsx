import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, LinearProgress, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import api, { errorMessage } from '../../api/client';
import { formatDate, formatMoney } from '../../utils/format';
import { METHOD_LABELS, todayYmd } from '../../utils/payments';
import { ForceLight } from '../../ColorMode';

// Only the receipt is printed: everything else on the page is hidden while printing.
const PRINT_CSS = `
  @media print {
    @page { size: A5 portrait; margin: 8mm; }
    body * { visibility: hidden !important; }
    #advance-receipt, #advance-receipt * { visibility: visible !important; }
    #advance-receipt { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; border: none !important; padding: 0 !important; }
    .no-print { display: none !important; }
  }
`;

const ymd = (d) => String(d ?? '').slice(0, 10);

function Line({ label, value, strong, big }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, py: 0.4 }}>
      <Typography variant="body2" sx={{ color: '#555' }}>{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: strong ? 700 : 600, textAlign: 'right', fontSize: big ? 18 : undefined }}>{value}</Typography>
    </Box>
  );
}

// Receipt for one payment towards an advance order: given to the customer every time they pay.
export default function AdvanceReceiptPage() {
  const { id, paymentId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [order, setOrder] = useState(null);
  const [shop, setShop] = useState({});
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.get(`/advance-orders/${id}`), api.get('/settings/shop')])
      .then(([o, sh]) => { setOrder(o.data); setShop(sh.data); })
      .catch((err) => setError(errorMessage(err)));
  }, [id]);

  // Print straight away when opened right after taking the payment.
  useEffect(() => {
    if (order && location.state?.autoPrint) {
      const t = setTimeout(() => window.print(), 300);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [order, location.state]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!order) return <LinearProgress />;

  const receipt = order.payments.find((p) => String(p.id) === String(paymentId));
  if (!receipt) return <Alert severity="error">This receipt is not part of {order.order_no}</Alert>;

  // Payments up to and including this one (in the order they were taken).
  const active = order.payments.filter((p) => p.status === 'active');
  const upTo = active.filter((p) => ymd(p.payment_date) < ymd(receipt.payment_date) || (ymd(p.payment_date) === ymd(receipt.payment_date) && p.id <= receipt.id));
  const paidBefore = upTo.filter((p) => p.id !== receipt.id).reduce((s, p) => s + p.amount, 0);
  const paidToDate = upTo.reduce((s, p) => s + p.amount, 0);
  const number = active.findIndex((p) => p.id === receipt.id) + 1;
  // Balance depends on the gold rate, so it is shown only on a receipt for today's payment of an open order.
  const showBalance = order.status === 'active' && receipt.status === 'active' && ymd(receipt.payment_date) === todayYmd() && order.value_now !== null;
  const cancelled = receipt.status === 'cancelled';
  const pieces = order.lines.reduce((s, l) => s + l.qty, 0);

  return (
    <>
      <style>{PRINT_CSS}</style>
      <Box className="no-print" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2, alignItems: 'center' }}>
        <Button startIcon={<ArrowBackIcon />} onClick={() => navigate(`/advance-orders/${order.id}`)}>Back to {order.order_no}</Button>
        <Box sx={{ flexGrow: 1 }} />
        <Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()}>Print receipt</Button>
      </Box>
      {location.state?.autoPrint && <Alert severity="success" className="no-print" sx={{ mb: 2 }}>Payment saved. Give this receipt to the customer.</Alert>}

      <ForceLight id="advance-receipt" sx={{ maxWidth: 520, mx: 'auto', bgcolor: '#fff', border: '1px solid', borderColor: '#e5e5e5', borderRadius: '20px', p: { xs: 2, md: 4 }, color: '#000' }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2 }}>
          <Box>
            <Typography sx={{ fontSize: 20, fontWeight: 700 }}>{shop.shop_name}</Typography>
            {shop.shop_address && <Typography variant="body2">{shop.shop_address}</Typography>}
            {shop.shop_phone && <Typography variant="body2">Tel: {shop.shop_phone}</Typography>}
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography sx={{ fontSize: 16, fontWeight: 700 }}>{cancelled ? 'CANCELLED RECEIPT' : 'PAYMENT RECEIPT'}</Typography>
            <Typography sx={{ fontSize: 18, fontWeight: 700 }}>{receipt.receipt_no}</Typography>
            <Typography variant="body2">{formatDate(receipt.payment_date)}</Typography>
          </Box>
        </Box>

        <Box sx={{ py: 1.5, borderTop: '1px solid #ddd', borderBottom: '1px solid #ddd', mb: 1.5 }}>
          <Line label="Received from" value={order.customer_name} />
          <Line label="Phone" value={order.customer_phone} />
          <Line label="For advance order" value={`${order.order_no} (${formatDate(order.order_date)})`} />
          <Line label="Items kept" value={`${pieces} piece(s): ${order.lines.map((l) => `${l.item_code}${l.qty > 1 ? ` × ${l.qty}` : ''}`).join(', ')}`} />
          {number > 0 && <Line label="Payment no." value={`${number} of ${active.length}`} />}
        </Box>

        <Box sx={{ bgcolor: '#f6f6f6', borderRadius: '12px', px: 2, py: 1, mb: 1.5 }}>
          <Line label="Amount received" value={formatMoney(receipt.amount)} strong big />
          <Line label="Paid by" value={`${METHOD_LABELS[receipt.method] || receipt.method}${receipt.bank_account_label ? ` · ${receipt.bank_account_label}` : ''}`} />
          <Line label={receipt.method === 'cheque' ? 'Cheque no.' : 'Reference no.'} value={receipt.reference_no} />
        </Box>

        {!cancelled && (
          <>
            <Line label="Paid before this" value={formatMoney(paidBefore)} />
            <Line label="Total paid to date" value={formatMoney(paidToDate)} strong />
            {showBalance && (
              <>
                <Line label={`Price at today's gold rate (${formatDate(todayYmd())})`} value={formatMoney(order.value_now)} />
                <Line label="Left to pay at today's rate" value={formatMoney(Math.max(0, order.value_now - paidToDate))} strong />
              </>
            )}
            {order.status === 'active' && order.promised_date && <Line label="Pay in full by" value={formatDate(order.promised_date)} />}
          </>
        )}
        {cancelled && <Alert severity="warning" sx={{ mt: 1 }}>This receipt was cancelled and is not counted as paid.</Alert>}

        <Typography variant="caption" sx={{ display: 'block', mt: 3, color: '#555' }}>
          The items stay kept for you until you pay in full. The final price follows the gold rate on the day you pay in full and collect.
          Please keep this receipt and bring your order slip with each payment.
        </Typography>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 5, gap: 4 }}>
          <Box sx={{ flex: 1, borderTop: '1px solid #999', pt: 0.5 }}><Typography variant="caption">Customer signature</Typography></Box>
          <Box sx={{ flex: 1, borderTop: '1px solid #999', pt: 0.5, textAlign: 'right' }}><Typography variant="caption">Received for {shop.shop_name}</Typography></Box>
        </Box>
      </ForceLight>
    </>
  );
}
