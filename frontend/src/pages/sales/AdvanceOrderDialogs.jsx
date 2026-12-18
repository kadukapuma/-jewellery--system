import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, MenuItem, Switch,
  Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutlined';
import CancelDialog from '../../components/CancelDialog';
import Dialog from '../../components/Dialog';
import FormSection from '../../components/FormSection';
import TextField from '../../components/TextField';
import BankAccountPicker from '../../components/BankAccountPicker';
import api, { errorMessage, fieldErrors } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useNotify } from '../../components/Notify';
import { formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS, todayYmd } from '../../utils/payments';
import { needsBankAccount } from '../../utils/bankAccounts';
import { freeQty } from '../../utils/stock';
import { gold, stone } from '../../theme';
import CustomerPicker from './CustomerPicker';
import ItemPickerDialog from './ItemPickerDialog';
import SalesmanPicker from './SalesmanPicker';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const amount = { type: 'number', slotProps: { htmlInput: { min: 0, step: 'any' } } };
const dateProps = { type: 'date', slotProps: { inputLabel: { shrink: true } } };

// Form state + field helper shared by the dialogs here.
function useForm(initial) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (name) => (e) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((x) => ({ ...x, [name]: undefined }));
  };
  const field = (name, label, props = {}) => (
    <TextField label={label} value={form[name]} onChange={set(name)} {...props} error={!!errors[name]} helperText={errors[name] || props.helperText} />
  );
  const submit = async (fn) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return { form, setForm, errors, setErrors, error, busy, set, field, submit };
}

function PaymentFields({ f, accountLabel = 'Into account' }) {
  return (
    <>
      <Grid size={{ xs: 12, sm: 6 }}>
        {f.field('method', 'Paid by', { select: true, children: Object.entries(PAYMENT_METHODS).map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>) })}
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>{f.field('reference_no', f.form.method === 'cheque' ? 'Cheque no.' : 'Reference no.')}</Grid>
      {needsBankAccount(f.form.method) && (
        <Grid size={{ xs: 12 }}>
          <BankAccountPicker label={accountLabel} value={f.form.bank_account_id || ''} error={f.errors.bank_account_id}
            onChange={(id) => { f.setForm((x) => ({ ...x, bank_account_id: id })); f.setErrors((x) => ({ ...x, bank_account_id: undefined })); }} />
        </Grid>
      )}
      {f.form.method === 'cheque' && <Grid size={{ xs: 12, sm: 6 }}>{f.field('cheque_date', 'Cheque date', dateProps)}</Grid>}
    </>
  );
}

const paymentBody = (form, value) => (value > 0 ? {
  amount: value,
  method: form.method,
  bank_account_id: needsBankAccount(form.method) ? form.bank_account_id || null : null,
  reference_no: form.reference_no,
  cheque_date: form.method === 'cheque' ? form.cheque_date || null : null,
} : null);

function Totals({ rows }) {
  return (
    <Box sx={{ bgcolor: gold[50], border: `1px solid ${gold[200]}`, borderRadius: '20px', p: 2.5 }}>
      {rows.map(([label, value, strong, color], i) => (
        <Box key={i} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.4, gap: 2 }}>
          <Typography variant="body2" color="text.secondary">{label}</Typography>
          <Typography variant="body2" sx={{ fontWeight: strong ? 700 : 600, color, textAlign: 'right' }}>{value}</Typography>
        </Box>
      ))}
    </Box>
  );
}

// Why an item cannot be kept for a customer now (null = it can). Shown on hover in the picker.
function keepBlock(item) {
  if (item.status !== 'in_stock' && item.status !== 'reserved') return item.status === 'with_craftsman' ? 'With a craftsman' : 'Not in stock';
  if (!freeQty(item)) return `Every piece is already kept for customers on ${item.reserved_order_no || 'advance orders'}`;
  if (item.current_gram_price === null) return `No gold price for ${item.karat_name} today. Update gold prices first.`;
  return null;
}

// 1. Keep pieces aside for a customer, with an optional first advance.
export function NewAdvanceOrderDialog({ onClose, onSaved }) {
  const notify = useNotify();
  const [customer, setCustomer] = useState(null);
  const [items, setItems] = useState([]);
  const [picking, setPicking] = useState(false);
  const f = useForm({ order_date: todayYmd(), promised_date: '', notes: '', advance: '', method: 'cash', bank_account_id: '', reference_no: '', cheque_date: '' });
  const total = round2(items.reduce((s, i) => s + Number(i.price_max_now || 0) * i.qty, 0));
  const pieces = items.reduce((s, i) => s + i.qty, 0);
  const setQty = (id, value) => setItems((x) => x.map((i) => (i.id === id ? { ...i, qty: value } : i)));
  const qtyError = (i) => (!Number.isInteger(i.qty) || i.qty < 1 ? 'At least 1' : i.qty > freeQty(i) ? `Only ${freeQty(i)} free` : null);
  const advance = Number(f.form.advance) || 0;

  const save = () => {
    const e = {};
    if (!customer) e.customer = 'Choose the customer';
    if (!items.length) e.items = 'Add the pieces the customer chose';
    else if (items.some(qtyError)) e.items = 'Fix the number of pieces';
    if (advance < 0) e.advance = 'Cannot be negative';
    if (advance > total + 0.005) e.advance = `More than today's price ${formatMoney(total)}`;
    f.setErrors(e);
    if (Object.keys(e).length) return;
    f.submit(async () => {
      const res = await api.post('/advance-orders', {
        customer_id: customer.id,
        order_date: f.form.order_date,
        promised_date: f.form.promised_date || null,
        notes: f.form.notes,
        items: items.map((i) => ({ item_id: i.id, qty: i.qty })),
        advance: paymentBody(f.form, advance),
      });
      notify(`${res.data.order_no}: ${pieces} piece(s) kept for ${res.data.customer_name}`);
      onSaved(res.data);
    });
  };

  return (
    <>
      <Dialog open onClose={onClose} maxWidth="md" fullWidth>
        <DialogTitle>
          Keep items for a customer
          <Typography variant="body2" color="text.secondary">
            The pieces are taken off sale. The price follows the gold rate until the customer pays in full and collects.
          </Typography>
        </DialogTitle>
        <DialogContent>
          {f.error && <Alert severity="error" sx={{ mb: 2 }}>{f.error}</Alert>}
          <Grid container spacing={4}>
            <Grid size={{ xs: 12, md: 7 }}>
              <FormSection title="Customer">
                <Grid size={{ xs: 12 }}>
                  <CustomerPicker value={customer} placeholder="Choose the customer"
                    onChange={(c) => { setCustomer(c); f.setErrors((x) => ({ ...x, customer: undefined })); }} />
                  {f.errors.customer && <Typography variant="caption" color="error">{f.errors.customer}</Typography>}
                </Grid>
              </FormSection>
              <FormSection title="Items">
                <Grid size={{ xs: 12 }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Item</TableCell>
                        <TableCell align="right">Weight</TableCell>
                        <TableCell align="right" sx={{ width: 110 }}>Pieces</TableCell>
                        <TableCell align="right">Price today</TableCell>
                        <TableCell />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {items.map((i) => {
                        const err = qtyError(i);
                        return (
                        <TableRow key={i.id}>
                          <TableCell>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>{i.item_code}</Typography>
                            <Typography variant="caption" color="text.secondary">{i.name} · {i.karat_name}</Typography>
                          </TableCell>
                          <TableCell align="right">{formatWeight(i.net_weight_g)}</TableCell>
                          <TableCell align="right">
                            {freeQty(i) > 1 ? (
                              <TextField size="small" type="number" value={Number.isNaN(i.qty) ? '' : i.qty}
                                onChange={(e) => setQty(i.id, e.target.value === '' ? NaN : Number(e.target.value))}
                                error={!!err} helperText={err || `of ${freeQty(i)} free`}
                                slotProps={{ htmlInput: { min: 1, max: freeQty(i), step: 1, style: { textAlign: 'right' } } }} />
                            ) : 1}
                          </TableCell>
                          <TableCell align="right">
                            {formatMoney(Number(i.price_max_now || 0) * (i.qty || 0))}
                            {i.qty > 1 && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{formatMoney(i.price_max_now)} each</Typography>}
                          </TableCell>
                          <TableCell align="right">
                            <IconButton size="small" onClick={() => setItems((x) => x.filter((y) => y.id !== i.id))}><DeleteIcon fontSize="small" /></IconButton>
                          </TableCell>
                        </TableRow>
                        );
                      })}
                      {!items.length && (
                        <TableRow><TableCell colSpan={5} align="center" sx={{ color: 'text.secondary', py: 3 }}>No items yet</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                  <Button startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => setPicking(true)}>Add items</Button>
                  {f.errors.items && <Typography variant="caption" color="error" sx={{ display: 'block' }}>{f.errors.items}</Typography>}
                </Grid>
              </FormSection>
            </Grid>
            <Grid size={{ xs: 12, md: 5 }}>
              <FormSection title="Dates">
                <Grid size={{ xs: 12, sm: 6 }}>{f.field('order_date', 'Order date', dateProps)}</Grid>
                <Grid size={{ xs: 12, sm: 6 }}>{f.field('promised_date', 'Pay in full by', dateProps)}</Grid>
              </FormSection>
              <FormSection title="Advance">
                <Grid size={{ xs: 12, sm: 6 }}>{f.field('advance', 'Advance paid now', amount)}</Grid>
                {advance > 0 && <PaymentFields f={f} />}
              </FormSection>
              <Totals rows={[
                ["Today's price", formatMoney(total)],
                ['Advance', `− ${formatMoney(advance)}`],
                ['Left to pay (at today’s rate)', formatMoney(Math.max(0, round2(total - advance))), true],
              ]} />
              <Box sx={{ mt: 2 }}>{f.field('notes', 'Note', { multiline: true, minRows: 2 })}</Box>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={f.busy}>Save & print slip</Button>
        </DialogActions>
      </Dialog>
      {picking && (
        <ItemPickerDialog
          title="Pieces the customer chose"
          inCart={new Set(items.map((i) => i.id))}
          params={{ stock: 'available' }}
          pickBlock={keepBlock}
          target="order"
          onClose={() => setPicking(false)}
          onAdd={(picked) => {
            setItems((x) => [...x, ...picked.filter((p) => !x.some((y) => y.id === p.id)).map((p) => ({ ...p, qty: 1 }))]);
            f.setErrors((x) => ({ ...x, items: undefined }));
            setPicking(false);
          }}
        />
      )}
    </>
  );
}

// 2. Another payment towards the order.
export function AdvancePaymentDialog({ order, onClose, onSaved }) {
  const notify = useNotify();
  const navigate = useNavigate();
  const due = order.balance_now;
  const f = useForm({ payment_date: todayYmd(), amount: due ?? '', method: 'cash', bank_account_id: '', reference_no: '', cheque_date: '', notes: '' });
  const value = Number(f.form.amount) || 0;
  const save = () => {
    if (!(value > 0)) { f.setErrors({ amount: 'Enter an amount above 0' }); return; }
    if (due !== null && value > due + 0.005) { f.setErrors({ amount: `Only ${formatMoney(due)} is left at today's rate` }); return; }
    f.submit(async () => {
      const res = await api.post(`/advance-orders/${order.id}/payments`, { payment_date: f.form.payment_date, notes: f.form.notes, ...paymentBody(f.form, value) });
      notify(`${formatMoney(value)} received for ${order.order_no}`);
      onSaved();
      // Open the new receipt (the newest one on the order) ready to print for the customer.
      const newest = res.data.payments.reduce((a, p) => (!a || p.id > a.id ? p : a), null);
      if (newest) navigate(`/advance-orders/${order.id}/receipts/${newest.id}`, { state: { autoPrint: true } });
    });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>
        Receive payment
        <Typography variant="body2" color="text.secondary">
          {order.order_no} · {order.customer_name} · paid {formatMoney(order.paid_amount)}{due !== null ? ` · ${formatMoney(due)} left today` : ''}
        </Typography>
      </DialogTitle>
      <DialogContent>
        {f.error && <Alert severity="error" sx={{ mb: 2 }}>{f.error}</Alert>}
        <Grid container spacing={2} sx={{ pt: 1 }}>
          <Grid size={{ xs: 12, sm: 6 }}>{f.field('amount', 'Amount', { ...amount, autoFocus: true, required: true })}</Grid>
          <Grid size={{ xs: 12, sm: 6 }}>{f.field('payment_date', 'Date', dateProps)}</Grid>
          <PaymentFields f={f} />
          <Grid size={{ xs: 12 }}>{f.field('notes', 'Note')}</Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={f.busy}>Save & print receipt</Button>
      </DialogActions>
    </Dialog>
  );
}

// 3. Paid in full at today's price: hand the pieces over on a bill.
export function ReleaseOrderDialog({ order, onClose, onSaved }) {
  const { can, user } = useAuth();
  const notify = useNotify();
  const canDiscount = can('sales.discount');
  const [prices, setPrices] = useState(() => Object.fromEntries(order.lines.map((l) => [l.item_id, String(l.price_max_now ?? '')])));
  const [salesman, setSalesman] = useState(null);
  const [useAdvance, setUseAdvance] = useState(false);
  const [freeAdvance, setFreeAdvance] = useState(0);
  const f = useForm({ pay: '', method: 'cash', bank_account_id: '', reference_no: '', notes: '' });

  useEffect(() => {
    api.get(`/customers/${order.customer_id}`).then((r) => setFreeAdvance(Number(r.data.advance_available) || 0)).catch(() => {});
  }, [order.customer_id]);

  const priceOf = (l) => Number(prices[l.item_id]) || 0;
  const total = round2(order.lines.reduce((s, l) => s + priceOf(l) * l.qty, 0));
  const advanceUsed = useAdvance ? round2(Math.min(freeAdvance, Math.max(0, total - order.paid_amount))) : 0;
  const due = round2(Math.max(0, total - order.paid_amount - advanceUsed));
  const extra = round2(Math.max(0, order.paid_amount - total));
  const pay = f.form.pay === '' ? due : Number(f.form.pay) || 0;
  const change = f.form.method === 'cash' ? round2(Math.max(0, pay - due)) : 0;
  const short = round2(Math.max(0, due - pay));

  const lineError = (l) => {
    const p = priceOf(l);
    if (!(p > 0)) return 'Enter the price';
    if (p > l.price_max_now + 0.009) return `Max ${formatMoney(l.price_max_now)}`;
    if (p < l.price_max_now - 0.009 && !canDiscount) return 'You cannot give discounts';
    if (p < l.price_min_now - 0.009 && !user?.is_super_admin) return `Lowest ${formatMoney(l.price_min_now)}`;
    return null;
  };

  const save = () => {
    if (order.lines.some(lineError)) return;
    if (short > 0) { f.setErrors({ pay: `${formatMoney(short)} more is needed to hand over` }); return; }
    if (f.form.method !== 'cash' && pay > due + 0.005) { f.setErrors({ pay: 'Card, bank or cheque cannot be more than the amount due' }); return; }
    f.submit(async () => {
      const res = await api.post(`/advance-orders/${order.id}/release`, {
        salesman_id: salesman?.id ?? null,
        lines: order.lines.map((l) => ({ item_id: l.item_id, unit_price: priceOf(l) })),
        payments: pay > 0 ? [{
          method: f.form.method, amount: pay,
          bank_account_id: needsBankAccount(f.form.method) ? f.form.bank_account_id || null : null,
          reference_no: f.form.reference_no,
        }] : [],
        use_advance: useAdvance,
        expected_total: total,
        notes: f.form.notes,
      });
      notify(`${order.order_no} handed over on bill ${res.data.invoice_no}${res.data.change > 0 ? ` · change ${formatMoney(res.data.change)}` : ''}`);
      onSaved(res.data);
    });
  };

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        Hand over {order.order_no}
        <Typography variant="body2" color="text.secondary">{order.customer_name} · priced at today's gold rate, made into a bill</Typography>
      </DialogTitle>
      <DialogContent>
        {f.error && <Alert severity="error" sx={{ mb: 2 }}>{f.error}</Alert>}
        <Grid container spacing={4}>
          <Grid size={{ xs: 12, md: 7 }}>
            <FormSection title="Items">
              <Grid size={{ xs: 12 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Item</TableCell>
                      <TableCell align="right">When kept</TableCell>
                      <TableCell align="right" sx={{ width: 170 }}>Price today (each)</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {order.lines.map((l) => {
                      const err = lineError(l);
                      return (
                        <TableRow key={l.id}>
                          <TableCell>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.item_code}{l.qty > 1 ? ` × ${l.qty}` : ''}</Typography>
                            <Typography variant="caption" color="text.secondary">{l.item_name} · {formatWeight(l.net_weight_g)}</Typography>
                            {l.qty > 1 && <Typography variant="caption" sx={{ display: 'block', fontWeight: 600 }}>{formatMoney(priceOf(l) * l.qty)} for {l.qty}</Typography>}
                          </TableCell>
                          <TableCell align="right">{l.price_at_order > 0 ? formatMoney(l.price_at_order) : '—'}</TableCell>
                          <TableCell align="right">
                            <TextField size="small" type="number" value={prices[l.item_id]} disabled={!canDiscount}
                              onChange={(e) => setPrices((p) => ({ ...p, [l.item_id]: e.target.value }))}
                              error={!!err} helperText={err || (canDiscount ? `${formatMoney(l.price_min_now)} – ${formatMoney(l.price_max_now)}` : '')}
                              slotProps={{ htmlInput: { min: 0, step: 'any', style: { textAlign: 'right' } } }} />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Grid>
            </FormSection>
            <FormSection title="Payment">
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField label="Paying now" value={f.form.pay === '' ? String(due) : f.form.pay} onChange={f.set('pay')} {...amount}
                  error={!!f.errors.pay} helperText={f.errors.pay || (due > 0 ? `${formatMoney(due)} due` : 'Nothing more to pay')} />
              </Grid>
              {pay > 0 && <PaymentFields f={f} />}
              <Grid size={{ xs: 12, sm: 6 }}><SalesmanPicker value={salesman} onChange={setSalesman} /></Grid>
              <Grid size={{ xs: 12 }}>{f.field('notes', 'Bill note')}</Grid>
            </FormSection>
          </Grid>
          <Grid size={{ xs: 12, md: 5 }}>
            <Totals rows={[
              ['Bill total (today)', formatMoney(total), true],
              ['Paid on the order', `− ${formatMoney(Math.min(order.paid_amount, total))}`],
              ...(useAdvance ? [['Customer’s other advance', `− ${formatMoney(advanceUsed)}`]] : []),
              ['To pay now', formatMoney(due), true],
              ...(change > 0 ? [['Change to give', formatMoney(change), false, 'warning.main']] : []),
              ...(extra > 0 ? [['Paid beyond today’s price', `${formatMoney(extra)} stays as the customer’s advance`, false, 'success.main']] : []),
            ]} />
            {freeAdvance > 0 && due + advanceUsed > 0 && (
              <FormControlLabel sx={{ mt: 1 }} control={<Switch checked={useAdvance} onChange={(e) => setUseAdvance(e.target.checked)} />}
                label={`Use the customer's other advance (${formatMoney(freeAdvance)})`} />
            )}
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={f.busy || short > 0}>Make bill & hand over</Button>
      </DialogActions>
    </Dialog>
  );
}

// 4. The customer backs out: pieces back on sale, money refunded (less any deduction) or kept as an advance.
export function CancelOrderDialog({ order, onClose, onDone }) {
  const [deduction, setDeduction] = useState('');
  const [mode, setMode] = useState(order.paid_amount > 0 ? 'cash' : 'credit');
  const [method, setMethod] = useState('cash');
  const [bankAccountId, setBankAccountId] = useState('');
  const [reference, setReference] = useState('');
  // The preview is asked again when these change; wait for typing to stop.
  const [body, setBody] = useState({ deduction: 0, refund_mode: mode, refund_method: 'cash' });
  const d = Number(deduction) || 0;
  const back = round2(Math.max(0, order.paid_amount - d));
  const blocked = d < 0 ? 'Cannot be negative' : d > order.paid_amount + 0.005 ? `More than the ${formatMoney(order.paid_amount)} paid` : '';
  const bankMissing = mode === 'cash' && back > 0 && needsBankAccount(method) && !bankAccountId;

  useEffect(() => {
    const t = setTimeout(() => {
      if (blocked || bankMissing) return;
      setBody({
        deduction: d, refund_mode: mode, refund_method: method,
        bank_account_id: needsBankAccount(method) ? bankAccountId || null : null, reference_no: reference,
      });
    }, 400);
    return () => clearTimeout(t);
  }, [d, mode, method, bankAccountId, reference, blocked, bankMissing]);

  return (
    <CancelDialog
      title={`Cancel ${order.order_no}`}
      url={`/advance-orders/${order.id}/cancel`}
      intro={`The pieces go back on sale. ${order.customer_name} paid ${formatMoney(order.paid_amount)} on this order.`}
      keepText="Keep order"
      confirmText="Cancel order"
      body={body}
      blocked={blocked || (bankMissing ? 'Choose the account' : '')}
      onClose={onClose}
      onDone={onDone}
    >
      {order.paid_amount > 0 && (
        <Box sx={{ border: `1px solid ${stone[200]}`, borderRadius: '16px', p: 2, mb: 2 }}>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField label="Shop keeps (deduction)" value={deduction} onChange={(e) => setDeduction(e.target.value)} {...amount}
                error={!!blocked} helperText={blocked || 'Leave empty to give everything back'} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <ToggleButtonGroup exclusive size="small" value={mode} onChange={(e, v) => v && setMode(v)} sx={{ mt: 0.5 }}>
                <Tooltip title="Money goes back to the customer now"><ToggleButton value="cash">Refund</ToggleButton></Tooltip>
                <Tooltip title="Stays with the shop for the customer's next bill"><ToggleButton value="credit">Keep as advance</ToggleButton></Tooltip>
              </ToggleButtonGroup>
            </Grid>
            {mode === 'cash' && back > 0 && (
              <>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField select label="Refund by" value={method} onChange={(e) => setMethod(e.target.value)}>
                    {Object.entries(PAYMENT_METHODS).map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField label="Reference no." value={reference} onChange={(e) => setReference(e.target.value)} />
                </Grid>
                {needsBankAccount(method) && (
                  <Grid size={{ xs: 12 }}>
                    <BankAccountPicker label="Paid from account" value={bankAccountId} onChange={setBankAccountId} error={bankMissing ? 'Choose the account' : ''} />
                  </Grid>
                )}
              </>
            )}
            <Grid size={{ xs: 12 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {mode === 'cash'
                  ? `Give back ${formatMoney(back)}${d > 0 ? ` · shop keeps ${formatMoney(d)}` : ''}`
                  : `${formatMoney(back)} stays as the customer's advance${d > 0 ? ` · shop keeps ${formatMoney(d)}` : ''}`}
              </Typography>
            </Grid>
          </Grid>
        </Box>
      )}
    </CancelDialog>
  );
}
