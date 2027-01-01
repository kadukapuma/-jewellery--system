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
import { formatDate, formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS, todayYmd } from '../../utils/payments';
import { needsBankAccount, refreshBankAccounts } from '../../utils/bankAccounts';
import { SETTLEMENTS, lineReturnValue, lineReturnWeight, settleReturn } from '../../utils/returns';
import { gold } from '../../theme';

export const PURCHASE_RETURN_REASONS = ['Poor finish / defect', 'Wrong karat or weight', 'Not as ordered', 'Damaged on arrival', 'Not selling'];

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

// Send items of a purchase back to the supplier.
export default function PurchaseReturnFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [qty, setQty] = useState({}); // purchase_line_id -> pieces to send back
  const [form, setForm] = useState({
    return_date: todayYmd(), reason: '', notes: '', settlement: 'balance', method: 'cash', bank_account_id: '', reference_no: '', received_amount: '',
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/purchase-returns/purchase/${id}`)
      .then((res) => setData(res.data))
      .catch((err) => setLoadError(errorMessage(err)));
  }, [id]);

  const set = (key) => (e) => { setForm((f) => ({ ...f, [key]: e.target.value })); setErrors((x) => ({ ...x, [key]: undefined })); setError(''); };

  const calc = useMemo(() => {
    if (!data) return null;
    const lines = data.lines.map((l) => {
      const q = Math.min(Number(qty[l.purchase_line_id]) || 0, l.returnable_qty);
      const base = { lineQty: l.qty, qty: q, returnedQty: l.returned_qty };
      return {
        ...l,
        pick: q,
        amount: lineReturnValue({ ...base, lineValue: l.purchase_price, returnedValue: l.returned_value }),
        weight: lineReturnWeight({ ...base, lineWeight: l.weight_g, returnedWeight: l.returned_weight_g }),
      };
    });
    const total = round2(lines.reduce((s, l) => s + l.amount, 0));
    const p = data.purchase;
    const settle = settleReturn({ total: p.total_amount, returned: p.returned_amount, paid: p.paid_amount, refunded: p.refund_received, value: total });
    const received = form.settlement === 'cash'
      ? round2(Math.min(form.received_amount === '' ? settle.excess : Number(form.received_amount) || 0, settle.excess))
      : 0;
    return {
      lines, total, ...settle, received, credit: round2(settle.excess - received),
      pieces: lines.reduce((x, l) => x + l.pick, 0), weight: lines.reduce((x, l) => x + l.weight, 0),
    };
  }, [data, qty, form.settlement, form.received_amount]);

  const dirty = !!calc?.pieces || !!form.reason || !!form.notes;
  const [requestClose, guard] = useDiscardGuard(dirty, () => navigate(`/purchases/${id}`));

  if (loadError) return <Alert severity="error">{loadError}</Alert>;
  if (!data || !calc) return <LinearProgress />;
  const { purchase } = data;
  const nothingLeft = data.lines.every((l) => l.returnable_qty <= 0);

  const save = async () => {
    const lines = calc.lines.filter((l) => l.pick > 0).map((l) => ({ purchase_line_id: l.purchase_line_id, qty: l.pick }));
    const errs = {};
    if (!lines.length) { setError('Choose at least one item to send back'); return; }
    if (!form.reason.trim()) errs.reason = 'Give a reason';
    if (!form.return_date) errs.return_date = 'Enter a date';
    else if (form.return_date < String(purchase.purchase_date).slice(0, 10)) errs.return_date = 'Cannot be before the purchase';
    if (calc.received > 0 && needsBankAccount(form.method) && !form.bank_account_id) errs.bank_account_id = 'Choose the bank account';
    if (form.settlement === 'cash' && form.received_amount !== '' && Number(form.received_amount) > calc.excess + 0.005) errs.received_amount = `At most ${formatMoney(calc.excess)}`;
    if (Object.keys(errs).length) { setErrors(errs); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/purchase-returns', {
        purchase_id: purchase.id,
        return_date: form.return_date,
        lines,
        settlement: form.settlement,
        method: form.method,
        bank_account_id: form.bank_account_id || null,
        reference_no: form.reference_no,
        received_amount: form.settlement === 'cash' && form.received_amount !== '' ? Number(form.received_amount) : null,
        reason: form.reason.trim(),
        notes: form.notes,
      });
      if (calc.received > 0 && form.method !== 'cash') refreshBankAccounts();
      navigate(`/purchase-returns/${res.data.id}`, { replace: true, state: { justCreated: true } });
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <Button startIcon={<ArrowBackIcon />} onClick={requestClose} sx={{ mb: 1 }}>Back to purchase</Button>
      <PageHeader
        title={`Return to supplier · ${purchase.purchase_no}`}
        subtitle={`${purchase.supplier_name} · ${formatDate(purchase.purchase_date)}${purchase.supplier_invoice_no ? ` · Invoice ${purchase.supplier_invoice_no}` : ''} · Total ${formatMoney(purchase.total_amount)}`}
      />
      {nothingLeft && <Alert severity="info" sx={{ mb: 2 }}>Nothing on this purchase can go back: it was sent back already, or the items are no longer in stock.</Alert>}

      <Card sx={{ mb: 2.5 }}>
        <Typography sx={{ fontWeight: 600, p: 2, pb: 1 }}>Items on the purchase</Typography>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Item</TableCell>
                <TableCell align="right">Bought</TableCell>
                <TableCell align="right">Sent back before</TableCell>
                <TableCell align="right">In stock</TableCell>
                <TableCell align="right">Weight</TableCell>
                <TableCell align="right">Price paid</TableCell>
                <TableCell align="right" sx={{ width: 140 }}>Send back</TableCell>
                <TableCell align="right">Return value</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {calc.lines.map((l) => (
                <TableRow key={l.purchase_line_id} sx={{ opacity: l.returnable_qty > 0 ? 1 : 0.5 }}>
                  <TableCell>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.item_name}</Typography>
                    <Typography variant="caption" color="text.secondary">{l.item_code} · {l.karat_name} · {l.category_name}</Typography>
                  </TableCell>
                  <TableCell align="right">{l.qty}</TableCell>
                  <TableCell align="right">{l.returned_qty || '—'}</TableCell>
                  <TableCell align="right">{l.item_status === 'in_stock' ? l.stock_qty : 0}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatWeight(l.weight_g)}</TableCell>
                  <TableCell align="right">{formatMoney(l.purchase_price)}</TableCell>
                  <TableCell align="right">
                    {l.returnable_qty > 0 ? (
                      <TextField type="number" size="small" value={qty[l.purchase_line_id] ?? ''} placeholder="0"
                        onChange={(e) => {
                          const v = e.target.value === '' ? '' : Math.max(0, Math.min(l.returnable_qty, Math.floor(Number(e.target.value))));
                          setQty((q) => ({ ...q, [l.purchase_line_id]: v }));
                          setError('');
                        }}
                        helperText={`of ${l.returnable_qty}`}
                        slotProps={{ htmlInput: { min: 0, max: l.returnable_qty, step: 1, style: { textAlign: 'right' } } }}
                        sx={{ width: 110 }} />
                    ) : (
                      <Typography variant="caption" color="text.secondary">{l.not_returned_qty <= 0 ? 'All sent back' : 'Not in stock'}</Typography>
                    )}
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
            <FormSection title="Return details">
              <Grid size={{ xs: 12, sm: 5 }}>
                <TextField label="Return date" type="date" fullWidth value={form.return_date} onChange={set('return_date')}
                  error={!!errors.return_date} helperText={errors.return_date} slotProps={{ inputLabel: { shrink: true } }} />
              </Grid>
              <Grid size={{ xs: 12, sm: 7 }}>
                <Autocomplete freeSolo options={PURCHASE_RETURN_REASONS} value={form.reason}
                  onInputChange={(e, v) => { setForm((f) => ({ ...f, reason: v })); setErrors((x) => ({ ...x, reason: undefined })); }}
                  renderInput={(params) => <TextField {...params} label="Reason" required error={!!errors.reason} helperText={errors.reason} />} />
              </Grid>
              <Grid size={12}>
                <TextField label="Notes" fullWidth value={form.notes} onChange={set('notes')} slotProps={{ htmlInput: { maxLength: 255 } }} />
              </Grid>
            </FormSection>

            {calc.excess > 0 && (
              <FormSection title="Money already paid to the supplier" hint={`${formatMoney(calc.excess)} was paid beyond the new purchase total.`}>
                <Grid size={12}>
                  <RadioGroup value={form.settlement} onChange={set('settlement')}>
                    {Object.entries(SETTLEMENTS).map(([v, m]) => (
                      <FormControlLabel key={v} value={v} control={<Radio />}
                        label={<Box><Typography variant="body2" sx={{ fontWeight: 600 }}>{m.label}</Typography>
                          <Typography variant="caption" color="text.secondary">{m.hint}</Typography></Box>} />
                    ))}
                  </RadioGroup>
                </Grid>
                {form.settlement === 'cash' && (
                  <>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField select label="Received by" fullWidth value={form.method} onChange={set('method')}>
                        {Object.entries(PAYMENT_METHODS).map(([v, label]) => <MenuItem key={v} value={v}>{label}</MenuItem>)}
                      </TextField>
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField label="Amount received" type="number" fullWidth value={form.received_amount} onChange={set('received_amount')}
                        placeholder={calc.excess.toFixed(2)} error={!!errors.received_amount}
                        helperText={errors.received_amount || 'Leave empty for all of it; the rest stays with the supplier as an advance'}
                        slotProps={{ htmlInput: { min: 0, step: '0.01' } }} />
                    </Grid>
                    {needsBankAccount(form.method) && (
                      <>
                        <Grid size={12}>
                          <BankAccountPicker value={form.bank_account_id} error={errors.bank_account_id} label="Received into account"
                            onChange={(v) => { setForm((f) => ({ ...f, bank_account_id: v })); setErrors((x) => ({ ...x, bank_account_id: undefined })); }} />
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
            <SummaryRow label="Items sent back" value={`${calc.pieces} pc · ${formatWeight(calc.weight)}`} />
            <SummaryRow label="Return value" value={formatMoney(calc.total)} strong />
            <Box sx={{ borderTop: '1px dashed', borderColor: 'divider', my: 1 }} />
            <SummaryRow label="Comes off what we owe on this purchase" value={formatMoney(calc.offBalance)}
              hint={calc.owedBefore > 0 ? `Still to pay now ${formatMoney(calc.owedBefore)}` : 'The purchase is fully paid'} />
            {calc.received > 0 && <SummaryRow label={`Money back (${PAYMENT_METHODS[form.method]})`} value={formatMoney(calc.received)} strong />}
            {calc.credit > 0 && <SummaryRow label="Advance left with the supplier" value={formatMoney(calc.credit)} strong />}
            {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
            <Box sx={{ display: 'flex', gap: 1, mt: 2, justifyContent: 'flex-end' }}>
              <Button onClick={requestClose}>Cancel</Button>
              <Button variant="contained" startIcon={<AssignmentReturnIcon />} onClick={save} disabled={busy || nothingLeft || !calc.pieces}>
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
