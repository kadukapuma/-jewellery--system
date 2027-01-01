import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, LinearProgress, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import api, { errorMessage } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import CancelDialog from '../../components/CancelDialog';
import { formatDateTime, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS } from '../../utils/payments';
import { methodWithAccount } from '../../utils/bankAccounts';
import { ForceLight } from '../../ColorMode';

const PRINT_CSS = `
  @media print {
    @page { size: A5 portrait; margin: 8mm; }
    body * { visibility: hidden !important; }
    #credit-note, #credit-note * { visibility: visible !important; }
    #credit-note { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; border: none !important; padding: 0 !important; }
    .no-print { display: none !important; }
  }
`;

// A sales return as a printable credit note.
export default function SalesReturnDetailPage() {
  const { id } = useParams();
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [ret, setRet] = useState(null);
  const [shop, setShop] = useState({});
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, sh] = await Promise.all([api.get(`/sales-returns/${id}`), api.get('/settings/shop')]);
      setRet(r.data);
      setShop(sh.data);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!ret) return <LinearProgress />;
  const cancelled = ret.status === 'cancelled';
  const pieces = ret.lines.reduce((s, l) => s + l.qty, 0);
  const weight = ret.lines.reduce((s, l) => s + Number(l.net_weight_g), 0);
  const offBalance = Math.round((Number(ret.total) - Number(ret.refund_amount) - Number(ret.credited_amount)) * 100) / 100;

  return (
    <>
      <style>{PRINT_CSS}</style>
      <Box className="no-print" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2, alignItems: 'center' }}>
        <Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/sales-returns')}>All returns</Button>
        <Box sx={{ flexGrow: 1 }} />
        <Button startIcon={<ReceiptIcon />} onClick={() => navigate(`/sales/${ret.sale_id}`)}>Bill {ret.invoice_no}</Button>
        {!cancelled && !user?.use_reporting_db && can('sales_returns.cancel') && (
          <Button color="error" startIcon={<CancelIcon />} onClick={() => setCancelling(true)}>Cancel return</Button>
        )}
        <Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()}>Print</Button>
      </Box>

      {location.state?.justCreated && (
        <Alert severity="success" className="no-print" sx={{ mb: 2 }}>
          Return saved. The items are back in stock.
          {Number(ret.refund_amount) > 0 ? ` Give back ${formatMoney(ret.refund_amount)} (${PAYMENT_METHODS[ret.refund_method]}).` : ''}
        </Alert>
      )}
      {cancelled && <Alert severity="warning" className="no-print" sx={{ mb: 2 }}>This return was cancelled{ret.cancel_reason ? `: ${ret.cancel_reason}` : ''}.</Alert>}

      <ForceLight id="credit-note" sx={{ maxWidth: 820, mx: 'auto', bgcolor: '#fff', border: '1px solid', borderColor: '#e5e5e5', borderRadius: '20px', p: { xs: 2, md: 4 }, color: '#000' }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2 }}>
          <Box>
            <Typography sx={{ fontSize: 22, fontWeight: 700 }}>{shop.shop_name}</Typography>
            {shop.shop_address && <Typography variant="body2">{shop.shop_address}</Typography>}
            {shop.shop_phone && <Typography variant="body2">Tel: {shop.shop_phone}</Typography>}
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography sx={{ fontSize: 18, fontWeight: 700 }}>{cancelled ? 'CANCELLED RETURN' : 'SALES RETURN'}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{ret.return_no}</Typography>
            <Typography variant="body2">{formatDateTime(ret.return_date)}</Typography>
          </Box>
        </Box>

        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2, py: 1.5, borderTop: '1px solid #ddd', borderBottom: '1px solid #ddd' }}>
          <Box>
            <Typography variant="caption" color="text.secondary">Customer</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{ret.customer_name || 'Walk-in customer'}</Typography>
            {ret.customer_phone && <Typography variant="body2">{ret.customer_phone}</Typography>}
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography variant="caption" color="text.secondary">Original bill</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{ret.invoice_no}</Typography>
            <Typography variant="body2">{formatDateTime(ret.sale_date)}</Typography>
          </Box>
        </Box>

        <Table size="small" sx={{ '& td, & th': { px: 0.75, borderColor: '#e5e5e5' } }}>
          <TableHead>
            <TableRow>
              <TableCell>Item</TableCell>
              <TableCell align="right">Qty</TableCell>
              <TableCell align="right">Net wt</TableCell>
              <TableCell align="right">Amount</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {ret.lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.item_name}</Typography>
                  <Typography variant="caption">{l.item_code} · {l.karat_name}</Typography>
                </TableCell>
                <TableCell align="right">{l.qty}{l.sold_qty > 1 ? ` of ${l.sold_qty}` : ''}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatWeight(l.net_weight_g)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>{formatMoney(l.amount)}</TableCell>
              </TableRow>
            ))}
            <TableRow>
              <TableCell sx={{ fontWeight: 600 }}>Total</TableCell>
              <TableCell align="right" sx={{ fontWeight: 600 }}>{pieces}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{formatWeight(weight)}</TableCell>
              <TableCell />
            </TableRow>
          </TableBody>
        </Table>

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
          <Box sx={{ width: { xs: '100%', sm: 320 } }}>
            {[
              ['Value of the items', formatMoney(ret.gross_amount)],
              ...(Number(ret.deduction) ? [['Deduction', `− ${formatMoney(ret.deduction)}`]] : []),
            ].map(([label, v]) => (
              <Box key={label} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
                <Typography variant="body2">{label}</Typography><Typography variant="body2">{v}</Typography>
              </Box>
            ))}
            <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.75, borderTop: '2px solid #000', mt: 0.5 }}>
              <Typography sx={{ fontWeight: 700 }}>Return value</Typography>
              <Typography sx={{ fontWeight: 700, fontSize: 18 }}>{formatMoney(ret.total)}</Typography>
            </Box>
            {offBalance > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
                <Typography variant="body2">Taken off the bill balance</Typography><Typography variant="body2">{formatMoney(offBalance)}</Typography>
              </Box>
            )}
            {Number(ret.refund_amount) > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>Refunded · {methodWithAccount(PAYMENT_METHODS[ret.refund_method], ret)}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{formatMoney(ret.refund_amount)}</Typography>
              </Box>
            )}
            {Number(ret.credited_amount) > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>Kept as advance</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{formatMoney(ret.credited_amount)}</Typography>
              </Box>
            )}
          </Box>
        </Box>

        <Box sx={{ mt: 2 }}>
          <Typography variant="caption" color="text.secondary">Reason</Typography>
          <Typography variant="body2">{ret.reason}</Typography>
          {ret.notes && <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>Notes: {ret.notes}</Typography>}
        </Box>
        <Box sx={{ mt: 3, pt: 1.5, borderTop: '1px solid #ddd', display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
          <Typography variant="caption">Customer signature: ____________________</Typography>
          <Typography variant="caption">Taken back by {ret.created_by_name}</Typography>
        </Box>
        <Box className="no-print" sx={{ mt: 1 }}>
          <Chip size="small" variant="outlined" label={cancelled ? 'Cancelled' : 'Active'} color={cancelled ? 'default' : 'success'} />
        </Box>
      </ForceLight>

      {cancelling && (
        <CancelDialog
          title={`Cancel ${ret.return_no}`}
          url={`/sales-returns/${ret.id}/cancel`}
          intro="The items leave stock again and go back to the customer, and the bill is as it was before this return."
          reasonRequired
          keepText="Keep return"
          confirmText="Cancel return"
          onClose={() => setCancelling(false)}
          onDone={() => { setCancelling(false); load(); }}
        />
      )}
    </>
  );
}
