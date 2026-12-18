import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Card, FormControlLabel, Grid, LinearProgress, MenuItem, Radio, RadioGroup, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AssignmentReturnIcon from '@mui/icons-material/AssignmentReturnOutlined';
import api, { errorMessage, fieldErrors } from '../../api/client';
import PageHeader from '../../components/PageHeader';
import TextField from '../../components/TextField';
import FormSection from '../../components/FormSection';
import BankAccountPicker from '../../components/BankAccountPicker';
import useDiscardGuard from '../../components/useDiscardGuard';
import { formatDateTime, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS } from '../../utils/payments';
import { needsBankAccount, refreshBankAccounts } from '../../utils/bankAccounts';
import { REFUND_MODES, lineReturnValue, lineReturnWeight, settleReturn } from '../../utils/returns';
import { gold } from '../../theme';

export const SALES_RETURN_REASONS = ['Size not right', 'Customer changed mind', 'Damaged / defect', 'Wrong item billed', 'Exchange for another item'];

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

function SummaryRow({ label, value, strong, hint }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, py: 0.5 }}>
      <Box>
        <Typography variant="body2" sx={{ fontWeight: strong ? 700 : 400 }}>{label}</Typography>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      </Box>
      <Typography variant="body2" sx={{ fontWeight: strong ? 700 : 500, whiteSpace: 'nowrap' }}>{value}</Typography>
    </Box>
  );
}

// Take items back from a bill: choose the pieces, then how the money is settled.
export default function SalesReturnFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [qty, setQty] = useState({}); // sale_line_id -> pieces to take back
  const [form, setForm] = useState({
    deduction: '', reason: '', notes: '', refund_mode: 'cash', refund_method: 'cash', bank_account_id: '', reference_no: '', refund_amount: '',
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/sales-returns/sale/${id}`)
      .then((res) => {
        setData(res.data);
        // A bill with a single piece: pick it straight away.
        const open = res.data.lines.filter((l) => l.returnable_qty > 0);
        if (open.length === 1 && open[0].returnable_qty === 1) setQty({ [open[0].sale_line_id]: 1 });
        if (!res.data.sale.customer_id) setForm((f) => ({ ...f, refund_mode: 'cash' }));
      })
      .catch((err) => setLoadError(errorMessage(err)));
  }, [id]);

  const set = (key) => (e) => { setForm((f) => ({ ...f, [key]: e.target.value })); setErrors((x) => ({ ...x, [key]: undefined })); setError(''); };

  const calc = useMemo(() => {
    if (!data) return null;
    const lines = data.lines.map((l) => {
      const q = Math.min(Number(qty[l.sale_line_id]) || 0, l.returnable_qty);
      const base = { lineQty: l.qty, qty: q, returnedQty: l.returned_qty };
      return {
        ...l,
        pick: q,
        amount: lineReturnValue({ ...base, lineValue: l.line_value, returnedValue: l.returned_value }),
        weight: lineReturnWeight({ ...base, lineWeight: l.net_weight_g, returnedWeight: l.returned_net_g }),
      };
    });
    const gross = round2(Math.min(lines.reduce((s, l) => s + l.amount, 0), data.sale.total - data.sale.returned_amount));
    const deduction = Math.min(Number(form.deduction) || 0, gross);
    const total = round2(gross - deduction);
    const s = data.sale;
    const settle = settleReturn({ total: s.total, returned: s.returned_amount, paid: s.paid_amount, refunded: s.refunded_amount, value: total });
    const refund = form.refund_mode === 'cash'
      ? round2(Math.min(form.refund_amount === '' ? settle.excess : Number(form.refund_amount) || 0, settle.excess))
      : 0;
    return {
      lines, gross, deduction, total, ...settle, refund, credit: round2(settle.excess - refund),
      pieces: lines.reduce((x, l) => x + l.pick, 0), weight: lines.reduce((x, l) => x + l.weight, 0),
    };
  }, [data, qty, form.deduction, form.refund_mode, form.refund_amount]);

  const dirty = !!calc?.pieces || !!form.reason || !!form.notes || !!form.deduction;
  const [requestClose, guard] = useDiscardGuard(dirty, () => navigate(`/sales/${id}`));

  if (loadError) return <Alert severity="error">{loadError}</Alert>;
  if (!data || !calc) return <LinearProgress />;
  const { sale } = data;
  const walkIn = !sale.customer_id;
  const nothingLeft = data.lines.every((l) => l.returnable_qty <= 0);

  const save = async () => {
    const lines = calc.lines.filter((l) => l.pick > 0).map((l) => ({ sale_line_id: l.sale_line_id, qty: l.pick }));
    const errs = {};
    if (!lines.length) { setError('Choose at least one item to take back'); return; }
    if (!form.reason.trim()) errs.reason = 'Give a reason';
    if (Number(form.deduction) > calc.gross) errs.deduction = 'Cannot be more than the value of the items';
    if (calc.refund > 0 && needsBankAccount(form.refund_method) && !form.bank_account_id) errs.bank_account_id = 'Choose the bank account';
    if (form.refund_mode === 'cash' && form.refund_amount !== '' && Number(form.refund_amount) > calc.excess + 0.005) errs.refund_amount = `At most ${formatMoney(calc.excess)}`;
    if (Object.keys(errs).length) { setErrors(errs); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/sales-returns', {
        sale_id: sale.id,
        lines,
        deduction: Number(form.deduction) || 0,
        refund_mode: form.refund_mode,
        refund_method: form.refund_method,
        bank_account_id: form.bank_account_id || null,
        reference_no: form.reference_no,
        refund_amount: form.refund_mode === 'cash' && form.refund_amount !== '' ? Number(form.refund_amount) : null,
        reason: form.reason.trim(),
        notes: form.notes,
      });
      if (calc.refund > 0 && form.refund_method !== 'cash') refreshBankAccounts();
      navigate(`/sales-returns/${res.data.id}`, { replace: true, state: { justCreated: true } });
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <Button startIcon={<ArrowBackIcon />} onClick={requestClose} sx={{ mb: 1 }}>Back to bill</Button>
      <PageHeader
        title={`Return items · ${sale.invoice_no}`}
        subtitle={`${sale.customer_name || 'Walk-in customer'} · ${formatDateTime(sale.sale_date)} · Bill total ${formatMoney(sale.total)}`}
      />
      {data.blocked && <Alert severity="warning" sx={{ mb: 2 }}>{data.blocked}</Alert>}
      {!data.blocked && nothingLeft && <Alert severity="info" sx={{ mb: 2 }}>Every item on this bill has already been returned.</Alert>}

      <Card sx={{ mb: 2.5 }}>
        <Typography sx={{ fontWeight: 600, p: 2, pb: 1 }}>Items on the bill</Typography>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Item</TableCell>
                <TableCell align="right">Sold</TableCell>
                <TableCell align="right">Returned before</TableCell>
                <TableCell align="right">Weight</TableCell>
                <TableCell align="right">Line value</TableCell>
                <TableCell align="right" sx={{ width: 140 }}>Take back</TableCell>
                <TableCell align="right">Return value</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {calc.lines.map((l) => (
                <TableRow key={l.sale_line_id} sx={{ opacity: l.returnable_qty > 0 ? 1 : 0.5 }}>
                  <TableCell>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.item_name}</Typography>
                    <Typography variant="caption" color="text.secondary">{l.item_code} · {l.karat_name} · {l.category_name}</Typography>
                  </TableCell>
                  <TableCell align="right">{l.qty}</TableCell>
                  <TableCell align="right">{l.returned_qty || '—'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatWeight(l.net_weight_g)}</TableCell>
                  <TableCell align="right">{formatMoney(l.line_value)}</TableCell>
                  <TableCell align="right">
                    {l.returnable_qty > 0 ? (
                      <TextField type="number" size="small" value={qty[l.sale_line_id] ?? ''} placeholder="0" disabled={!!data.blocked}
                        onChange={(e) => {
                          const v = e.target.value === '' ? '' : Math.max(0, Math.min(l.returnable_qty, Math.floor(Number(e.target.value))));
                          setQty((q) => ({ ...q, [l.sale_line_id]: v }));
                          setError('');
                        }}
                        helperText={`of ${l.returnable_qty}`}
                        slotProps={{ htmlInput: { min: 0, max: l.returnable_qty, step: 1, style: { textAlign: 'right' } } }}
                        sx={{ width: 110 }} />
                    ) : <Typography variant="caption" color="text.secondary">All returned</Typography>}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>{l.pick ? formatMoney(l.amount) : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>

      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, md: 7 }}>
          <Card sx={{ p: 2.5 }}>
            <FormSection title="Why is it coming back?">
              <Grid size={12}>
                <Autocomplete freeSolo options={SALES_RETURN_REASONS} value={form.reason} disabled={!!data.blocked}
                  onInputChange={(e, v) => { setForm((f) => ({ ...f, reason: v })); setErrors((x) => ({ ...x, reason: undefined })); }}
                  renderInput={(params) => <TextField {...params} label="Reason" required error={!!errors.reason} helperText={errors.reason} />} />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField label="Deduction (kept by the shop)" type="number" fullWidth value={form.deduction} onChange={set('deduction')}
                  error={!!errors.deduction} helperText={errors.deduction || 'Damage, making charge ... leave empty for none'} disabled={!!data.blocked}
                  slotProps={{ htmlInput: { min: 0, step: '0.01' } }} />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField label="Notes" fullWidth value={form.notes} onChange={set('notes')} disabled={!!data.blocked} slotProps={{ htmlInput: { maxLength: 255 } }} />
              </Grid>
            </FormSection>

            {calc.excess > 0 && (
              <FormSection title="Money already paid" hint={`${formatMoney(calc.excess)} was paid beyond the new bill total.`}>
                <Grid size={12}>
                  <RadioGroup value={form.refund_mode} onChange={set('refund_mode')}>
                    {Object.entries(REFUND_MODES).map(([v, m]) => (
                      <FormControlLabel key={v} value={v} disabled={v === 'credit' && walkIn} control={<Radio />}
                        label={<Box><Typography variant="body2" sx={{ fontWeight: 600 }}>{m.label}</Typography>
                          <Typography variant="caption" color="text.secondary">{v === 'credit' && walkIn ? 'Not for a walk-in bill (no customer account)' : m.hint}</Typography></Box>} />
                    ))}
                  </RadioGroup>
                </Grid>
                {form.refund_mode === 'cash' && (
                  <>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField select label="Refund by" fullWidth value={form.refund_method} onChange={set('refund_method')}>
                        {Object.entries(PAYMENT_METHODS).map(([v, label]) => <MenuItem key={v} value={v}>{label}</MenuItem>)}
                      </TextField>
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField label="Amount to give back" type="number" fullWidth value={form.refund_amount} onChange={set('refund_amount')}
                        placeholder={calc.excess.toFixed(2)} disabled={walkIn}
                        error={!!errors.refund_amount}
                        helperText={errors.refund_amount || (walkIn ? 'A walk-in gets all of it back' : 'Leave empty to give back all of it; the rest stays as an advance')}
                        slotProps={{ htmlInput: { min: 0, step: '0.01' } }} />
                    </Grid>
                    {needsBankAccount(form.refund_method) && (
                      <>
                        <Grid size={12}>
                          <BankAccountPicker value={form.bank_account_id} showBalance error={errors.bank_account_id}
                            label="Paid from account" onChange={(v) => { setForm((f) => ({ ...f, bank_account_id: v })); setErrors((x) => ({ ...x, bank_account_id: undefined })); }} />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                          <TextField label="Reference no." fullWidth value={form.reference_no} onChange={set('reference_no')} slotProps={{ htmlInput: { maxLength: 50 } }} />
                        </Grid>
                      </>
                    )}
                  </>
                )}
              </FormSection>
            )}
          </Card>
        </Grid>

        <Grid size={{ xs: 12, md: 5 }}>
          <Card sx={{ p: 2.5, position: { md: 'sticky' }, top: 16, border: `1px solid ${gold[200]}` }}>
            <Typography sx={{ fontWeight: 600, mb: 1 }}>Summary</Typography>
            <SummaryRow label="Items taken back" value={`${calc.pieces} pc · ${formatWeight(calc.weight)}`} />
            <SummaryRow label="Value of the items" value={formatMoney(calc.gross)} />
            {calc.deduction > 0 && <SummaryRow label="Deduction kept by the shop" value={`− ${formatMoney(calc.deduction)}`} />}
            <SummaryRow label="Return value" value={formatMoney(calc.total)} strong />
            <Box sx={{ borderTop: '1px dashed', borderColor: 'divider', my: 1 }} />
            <SummaryRow label="Comes off what is owed on the bill" value={formatMoney(calc.offBalance)}
              hint={calc.owedBefore > 0 ? `Bill balance now ${formatMoney(calc.owedBefore)}` : 'The bill is fully paid'} />
            {calc.refund > 0 && <SummaryRow label={`Give back (${PAYMENT_METHODS[form.refund_method]})`} value={formatMoney(calc.refund)} strong />}
            {calc.credit > 0 && <SummaryRow label="Kept as the customer's advance" value={formatMoney(calc.credit)} strong />}
            {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
            <Box sx={{ display: 'flex', gap: 1, mt: 2, justifyContent: 'flex-end' }}>
              <Button onClick={requestClose}>Cancel</Button>
              <Button variant="contained" startIcon={<AssignmentReturnIcon />} onClick={save}
                disabled={busy || !!data.blocked || nothingLeft || !calc.pieces}>
                Save return
              </Button>
            </Box>
          </Card>
        </Grid>
      </Grid>
      {guard}
    </>
  );
}
