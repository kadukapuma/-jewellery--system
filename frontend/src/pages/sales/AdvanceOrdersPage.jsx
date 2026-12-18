import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, Card, Chip, IconButton, InputAdornment, LinearProgress, Tab, Table, TableBody, TableCell, TableContainer,
  TableHead, TablePagination, TableRow, Tabs, Tooltip, Typography,
} from '@mui/material';
import TextField from '../../components/TextField';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import HandOverIcon from '@mui/icons-material/StorefrontOutlined';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import OpenIcon from '@mui/icons-material/OpenInNew';
import api, { errorMessage } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useNotify } from '../../components/Notify';
import PageHeader from '../../components/PageHeader';
import { ReportingActions } from '../../components/RecordActions';
import { formatDate, formatMoney } from '../../utils/format';
import { todayYmd } from '../../utils/payments';
import { AdvancePaymentDialog, CancelOrderDialog, NewAdvanceOrderDialog, ReleaseOrderDialog } from './AdvanceOrderDialogs';

export const ADVANCE_STATUS = {
  active: { label: 'Kept for customer', color: 'info' },
  released: { label: 'Handed over', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'default' },
};

const TABS = [['active', 'Open'], ['released', 'Handed over'], ['cancelled', 'Cancelled'], ['all', 'All']];

// Money still to pay on an open order, at today's gold rate.
export function OrderMoney({ order }) {
  if (order.status === 'released') {
    return <>{formatMoney(order.sale_total)}<Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>bill {order.invoice_no}</Typography></>;
  }
  if (order.status === 'cancelled') {
    return (
      <>
        {order.refund_amount > 0 ? `refunded ${formatMoney(order.refund_amount)}` : order.credited_amount > 0 ? `advance ${formatMoney(order.credited_amount)}` : '—'}
        {order.deduction > 0 && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>kept {formatMoney(order.deduction)}</Typography>}
      </>
    );
  }
  if (order.missing_price) return <Typography variant="body2" color="warning.main">No gold price today</Typography>;
  return (
    <>
      {formatMoney(order.value_now)}
      {order.balance_now > 0
        ? <Typography variant="caption" color="error.main" sx={{ display: 'block' }}>{formatMoney(order.balance_now)} to pay</Typography>
        : <Typography variant="caption" color="success.main" sx={{ display: 'block' }}>Paid in full</Typography>}
    </>
  );
}

export default function AdvanceOrdersPage() {
  const { can, user } = useAuth();
  const onReportingDb = !!user?.use_reporting_db;
  const notify = useNotify();
  const navigate = useNavigate();
  const [filters, setFilters] = useState({ status: 'active', search: '' });
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ total: 0, counts: {}, orders: [] });
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null); // { type, order }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { ...filters, page, page_size: pageSize };
      if (!params.search) delete params.search;
      const res = await api.get('/advance-orders', { params });
      setData(res.data);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [filters, page, pageSize, notify]);

  useEffect(() => { load(); }, [load]);

  const setFilter = (key, value) => { setPage(0); setFilters((f) => ({ ...f, [key]: value })); };
  const close = () => setDialog(null);
  const done = () => { setDialog(null); load(); };
  const open = (type, order) => setDialog({ type, order });
  const today = todayYmd();

  return (
    <>
      <PageHeader
        title="Advance orders"
        subtitle="Items kept for a customer who pays over time. Priced at the gold rate on the day they collect."
        actions={can('advance_orders.create') && <Button variant="contained" startIcon={<AddIcon />} onClick={() => open('new')}>Keep items for customer</Button>}
      />
      <Card>
        <Box sx={{ display: 'flex', gap: 1.5, p: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <Tabs value={filters.status} onChange={(e, v) => setFilter('status', v)} variant="scrollable">
            {TABS.map(([v, l]) => <Tab key={v} value={v} label={v === 'active' && data.counts.active ? `${l} (${data.counts.active})` : l} />)}
          </Tabs>
          <Box sx={{ flexGrow: 1 }} />
          <TextField placeholder="Order no., customer, phone or item" value={searchText} onChange={(e) => setSearchText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setFilter('search', searchText.trim()); } }} onBlur={() => setFilter('search', searchText.trim())}
            sx={{ width: 280 }} slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> } }} />
        </Box>
        {loading && <LinearProgress />}
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ width: 48, color: 'text.secondary' }}>#</TableCell>
                <TableCell>Order</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Items</TableCell>
                <TableCell align="right">Paid</TableCell>
                <TableCell align="right">Price today</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.orders.map((o, i) => {
                const late = o.status === 'active' && o.promised_date && String(o.promised_date).slice(0, 10) < today;
                return (
                  <TableRow key={o.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/advance-orders/${o.id}`)}>
                    <TableCell sx={{ color: 'text.secondary' }}>{page * pageSize + i + 1}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>{o.order_no}</Typography>
                      <Typography variant="caption" color="text.secondary">{formatDate(o.order_date)}</Typography>
                    </TableCell>
                    <TableCell>
                      {o.customer_name}
                      {o.customer_phone && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{o.customer_phone}</Typography>}
                    </TableCell>
                    <TableCell sx={{ minWidth: 160 }}>
                      {o.lines.map((l) => `${l.item_code}${l.qty > 1 ? ` × ${l.qty}` : ''}`).join(', ')}
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{o.lines.map((l) => l.item_name).join(', ')}</Typography>
                    </TableCell>
                    <TableCell align="right">{formatMoney(o.paid_amount)}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><OrderMoney order={o} /></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Chip size="small" variant="outlined" label={ADVANCE_STATUS[o.status].label} color={ADVANCE_STATUS[o.status].color} />
                      {o.status === 'active' && o.promised_date && (
                        <Typography variant="caption" color={late ? 'error.main' : 'text.secondary'} sx={{ display: 'block' }}>
                          {late ? 'Late · ' : ''}pay by {formatDate(o.promised_date)}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      {o.status === 'active' && !onReportingDb && (
                        <>
                          {o.fully_paid_now && can('advance_orders.release') ? (
                            <Button size="small" variant="contained" startIcon={<HandOverIcon />} onClick={() => open('release', o)}>Hand over</Button>
                          ) : can('advance_orders.payment') && (
                            <Button size="small" variant="outlined" startIcon={<PaymentsIcon />} onClick={() => open('pay', o)}>Receive</Button>
                          )}
                          {can('advance_orders.cancel') && (
                            <Tooltip title="Cancel order"><IconButton size="small" onClick={() => open('cancel', o)}><CancelIcon fontSize="small" /></IconButton></Tooltip>
                          )}
                        </>
                      )}
                      <Tooltip title="Open"><IconButton size="small" onClick={() => navigate(`/advance-orders/${o.id}`)}><OpenIcon fontSize="small" /></IconButton></Tooltip>
                      {onReportingDb && <ReportingActions record={o} label={o.order_no} type="advance_order" onDone={load} />}
                    </TableCell>
                  </TableRow>
                );
              })}
              {!loading && !data.orders.length && (
                <TableRow><TableCell colSpan={8} align="center" sx={{ py: 5, color: 'text.secondary' }}>No advance orders here</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination component="div" count={data.total} page={page} rowsPerPage={pageSize} rowsPerPageOptions={[25, 50, 100]}
          onPageChange={(e, p) => setPage(p)} onRowsPerPageChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }} />
      </Card>

      {dialog?.type === 'new' && (
        <NewAdvanceOrderDialog onClose={close} onSaved={(o) => { setDialog(null); navigate(`/advance-orders/${o.id}`, { state: { justCreated: true } }); }} />
      )}
      {dialog?.type === 'pay' && <AdvancePaymentDialog order={dialog.order} onClose={close} onSaved={done} />}
      {dialog?.type === 'release' && (
        <ReleaseOrderDialog order={dialog.order} onClose={close} onSaved={(o) => { setDialog(null); navigate(`/sales/${o.sale_id}`); }} />
      )}
      {dialog?.type === 'cancel' && <CancelOrderDialog order={dialog.order} onClose={close} onDone={done} />}
    </>
  );
}
