import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, Chip, InputAdornment, LinearProgress, MenuItem, Table, TableBody, TableCell, TableContainer,
  TableHead, TablePagination, TableRow,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import TextField from '../../components/TextField';
import api, { errorMessage } from '../../api/client';
import { useNotify } from '../../components/Notify';
import PageHeader from '../../components/PageHeader';
import { formatDate, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { SETTLEMENTS } from '../../utils/returns';

// Every purchase return. A return is made from its purchase ("Return to supplier" on the purchase).
export default function PurchaseReturnsPage() {
  const notify = useNotify();
  const navigate = useNavigate();
  const [suppliers, setSuppliers] = useState([]);
  const [filters, setFilters] = useState({ search: '', supplier_id: '', status: 'active', settlement: 'all', from: '', to: '' });
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ total: 0, sums: null, returns: [] });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/suppliers').then((res) => setSuppliers(res.data)).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { ...filters, page, page_size: pageSize };
      Object.keys(params).forEach((k) => params[k] === '' && delete params[k]);
      const res = await api.get('/purchase-returns', { params });
      setData(res.data);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [filters, page, pageSize, notify]);

  useEffect(() => { load(); }, [load]);

  const setFilter = (key) => (e) => { setPage(0); setFilters((f) => ({ ...f, [key]: e.target.value })); };

  return (
    <>
      <PageHeader title="Purchase Returns" subtitle='Items sent back to suppliers. To send items back, open the purchase and choose "Return to supplier".' />
      <Card>
        <Box sx={{ display: 'flex', gap: 1.5, p: 2, flexWrap: 'wrap' }}>
          <TextField placeholder="Return no., purchase no., invoice or supplier" value={searchText} onChange={(e) => setSearchText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setPage(0); setFilters((f) => ({ ...f, search: searchText.trim() })); } }}
            onBlur={() => setFilters((f) => ({ ...f, search: searchText.trim() }))}
            sx={{ flex: '1 1 240px', maxWidth: 320 }}
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> } }} />
          <TextField select label="Supplier" value={filters.supplier_id} onChange={setFilter('supplier_id')} sx={{ width: 180 }}>
            <MenuItem value="">All suppliers</MenuItem>
            {suppliers.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>
          <TextField select label="Settled by" value={filters.settlement} onChange={setFilter('settlement')} sx={{ width: 190 }}>
            <MenuItem value="all">All</MenuItem>
            {Object.entries(SETTLEMENTS).map(([v, m]) => <MenuItem key={v} value={v}>{m.label}</MenuItem>)}
          </TextField>
          <TextField select label="Status" value={filters.status} onChange={setFilter('status')} sx={{ width: 140 }}>
            <MenuItem value="active">Active</MenuItem>
            <MenuItem value="cancelled">Cancelled</MenuItem>
            <MenuItem value="all">All</MenuItem>
          </TextField>
          <TextField label="From" type="date" value={filters.from} onChange={setFilter('from')} sx={{ width: 160 }} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField label="To" type="date" value={filters.to} onChange={setFilter('to')} sx={{ width: 160 }} slotProps={{ inputLabel: { shrink: true } }} />
        </Box>
        {loading && <LinearProgress />}
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ width: 48, color: 'text.secondary' }}>#</TableCell>
                <TableCell>Date</TableCell>
                <TableCell>Return</TableCell>
                <TableCell>Purchase</TableCell>
                <TableCell>Supplier</TableCell>
                <TableCell>Reason</TableCell>
                <TableCell align="right">Pieces</TableCell>
                <TableCell align="right">Weight</TableCell>
                <TableCell align="right">Return value</TableCell>
                <TableCell align="right">Money back</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.returns.map((r, i) => (
                <TableRow key={r.id} hover onClick={() => navigate(`/purchase-returns/${r.id}`)} sx={{ cursor: 'pointer', opacity: r.status === 'cancelled' ? 0.55 : 1 }}>
                  <TableCell sx={{ color: 'text.secondary' }}>{page * pageSize + i + 1}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.return_date)}</TableCell>
                  <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                    {r.return_no}
                    {r.status === 'cancelled' && <Chip size="small" label="Cancelled" sx={{ ml: 0.5 }} />}
                  </TableCell>
                  <TableCell>{r.purchase_no}</TableCell>
                  <TableCell>{r.supplier_name}</TableCell>
                  <TableCell sx={{ maxWidth: 220 }}>{r.reason}</TableCell>
                  <TableCell align="right">{r.pieces}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatWeight(r.total_weight_g)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>{formatMoney(r.total_amount)}</TableCell>
                  <TableCell align="right">{Number(r.received_amount) ? formatMoney(r.received_amount) : '—'}</TableCell>
                </TableRow>
              ))}
              {!loading && !data.returns.length && (
                <TableRow><TableCell colSpan={10} align="center" sx={{ py: 5, color: 'text.secondary' }}>No purchase returns found</TableCell></TableRow>
              )}
              {data.sums && data.returns.length > 0 && (
                <TableRow sx={{ '& td': { fontWeight: 600 } }}>
                  <TableCell colSpan={7}>Total ({data.total})</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatWeight(data.sums.weight_g)}</TableCell>
                  <TableCell align="right">{formatMoney(data.sums.amount)}</TableCell>
                  <TableCell align="right">{formatMoney(data.sums.received)}</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination component="div" count={data.total} page={page} rowsPerPage={pageSize} rowsPerPageOptions={[25, 50, 100]}
          onPageChange={(e, p) => setPage(p)} onRowsPerPageChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }} />
      </Card>
    </>
  );
}
