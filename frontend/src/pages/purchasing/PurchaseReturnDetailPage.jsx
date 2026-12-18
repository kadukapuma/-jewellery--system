import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, LinearProgress, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import ShoppingBagIcon from '@mui/icons-material/ShoppingBagOutlined';
import api, { errorMessage } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import CancelDialog from '../../components/CancelDialog';
import { formatDate, formatDateTime, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS } from '../../utils/payments';
import { methodWithAccount } from '../../utils/bankAccounts';
import { SETTLEMENTS } from '../../utils/returns';
import { ForceLight } from '../../ColorMode';

const PRINT_CSS = `
  @media print {
    @page { size: A5 portrait; margin: 8mm; }
    body * { visibility: hidden !important; }
    #debit-note, #debit-note * { visibility: visible !important; }
    #debit-note { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; border: none !important; padding: 0 !important; }
    .no-print { display: none !important; }
  }
`;

// A purchase return as a printable note to hand to the supplier with the goods.
export default function PurchaseReturnDetailPage() {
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
      const [r, sh] = await Promise.all([api.get(`/purchase-returns/${id}`), api.get('/settings/shop')]);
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
  const offBalance = Math.round((Number(ret.total_amount) - Number(ret.received_amount) - Number(ret.credited_amount)) * 100) / 100;

  return (
    <>
      <style>{PRINT_CSS}</style>
      <Box className="no-print" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2, alignItems: 'center' }}>
        <Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/purchase-returns')}>All returns</Button>
        <Box sx={{ flexGrow: 1 }} />
        {can('purchases.view') && <Button startIcon={<ShoppingBagIcon />} onClick={() => navigate(`/purchases/${ret.purchase_id}`)}>Purchase {ret.purchase_no}</Button>}
        {!cancelled && !user?.use_reporting_db && can('purchase_returns.cancel') && (
          <Button color="error" startIcon={<CancelIcon />} onClick={() => setCancelling(true)}>Cancel return</Button>
        )}
        <Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()}>Print</Button>
      </Box>

      {location.state?.justCreated && (
        <Alert severity="success" className="no-print" sx={{ mb: 2 }}>
          Return saved. The items are out of stock.
          {Number(ret.received_amount) > 0 ? ` Collect ${formatMoney(ret.received_amount)} from the supplier (${PAYMENT_METHODS[ret.method]}).` : ''}
        </Alert>
      )}
      {cancelled && <Alert severity="warning" className="no-print" sx={{ mb: 2 }}>This return was cancelled{ret.cancel_reason ? `: ${ret.cancel_reason}` : ''}.</Alert>}

      <ForceLight id="debit-note" sx={{ maxWidth: 820, mx: 'auto', bgcolor: '#fff', border: '1px solid', borderColor: '#e5e5e5', borderRadius: '20px', p: { xs: 2, md: 4 }, color: '#000' }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2 }}>
          <Box>
            <Typography sx={{ fontSize: 22, fontWeight: 700 }}>{shop.shop_name}</Typography>
            {shop.shop_address && <Typography variant="body2">{shop.shop_address}</Typography>}
            {shop.shop_phone && <Typography variant="body2">Tel: {shop.shop_phone}</Typography>}
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography sx={{ fontSize: 18, fontWeight: 700 }}>{cancelled ? 'CANCELLED RETURN' : 'PURCHASE RETURN'}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{ret.return_no}</Typography>
            <Typography variant="body2">{formatDate(ret.return_date)}</Typography>
          </Box>
        </Box>

        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2, py: 1.5, borderTop: '1px solid #ddd', borderBottom: '1px solid #ddd' }}>
          <Box>
            <Typography variant="caption" color="text.secondary">Supplier</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{ret.supplier_name}</Typography>
            {ret.supplier_phone && <Typography variant="body2">{ret.supplier_phone}</Typography>}
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography variant="caption" color="text.secondary">Purchase</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{ret.purchase_no}{ret.supplier_invoice_no ? ` · Invoice ${ret.supplier_invoice_no}` : ''}</Typography>
            <Typography variant="body2">{formatDate(ret.purchase_date)}</Typography>
          </Box>
        </Box>

        <Table size="small" sx={{ '& td, & th': { px: 0.75, borderColor: '#e5e5e5' } }}>
          <TableHead>
            <TableRow>
              <TableCell>Item</TableCell>
              <TableCell align="right">Qty</TableCell>
              <TableCell align="right">Weight</TableCell>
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
                <TableCell align="right">{l.qty}{l.bought_qty > 1 ? ` of ${l.bought_qty}` : ''}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatWeight(l.weight_g)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>{formatMoney(l.amount)}</TableCell>
              </TableRow>
            ))}
            <TableRow>
              <TableCell sx={{ fontWeight: 600 }}>Total</TableCell>
              <TableCell align="right" sx={{ fontWeight: 600 }}>{pieces}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{formatWeight(ret.total_weight_g)}</TableCell>
              <TableCell align="right" sx={{ fontWeight: 700 }}>{formatMoney(ret.total_amount)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
          <Box sx={{ width: { xs: '100%', sm: 340 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
              <Typography variant="body2">Settled by</Typography><Typography variant="body2">{SETTLEMENTS[ret.settlement]?.label}</Typography>
            </Box>
            {offBalance > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
                <Typography variant="body2">Taken off the amount owed</Typography><Typography variant="body2">{formatMoney(offBalance)}</Typography>
              </Box>
            )}
            {Number(ret.received_amount) > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>Money back · {methodWithAccount(PAYMENT_METHODS[ret.method], ret)}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{formatMoney(ret.received_amount)}</Typography>
              </Box>
            )}
            {Number(ret.credited_amount) > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>Advance with the supplier</Typography>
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
          <Typography variant="caption">Received by supplier: ____________________</Typography>
          <Typography variant="caption">Entered by {ret.created_by_name} · {formatDateTime(ret.created_at)}</Typography>
        </Box>
        <Box className="no-print" sx={{ mt: 1 }}>
          <Chip size="small" variant="outlined" label={cancelled ? 'Cancelled' : 'Active'} color={cancelled ? 'default' : 'success'} />
        </Box>
      </ForceLight>

      {cancelling && (
        <CancelDialog
          title={`Cancel ${ret.return_no}`}
          url={`/purchase-returns/${ret.id}/cancel`}
          intro="The items come back into stock and the purchase is as it was before this return."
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
