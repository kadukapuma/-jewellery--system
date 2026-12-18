import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Checkbox, Divider, FormControlLabel, IconButton, InputAdornment, MenuItem, Typography,
} from '@mui/material';
import TextField from '../../components/TextField';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import DeleteIcon from '@mui/icons-material/DeleteOutlined';
import AddIcon from '@mui/icons-material/Add';
import ListIcon from '@mui/icons-material/ManageSearch';
import api, { errorMessage, reportingSave } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useNotify } from '../../components/Notify';
import { formatMoney } from '../../utils/format';
import { calcItemPrice, calcPriceRange, formatWeight } from '../../utils/pricing';
import { PAYMENT_METHODS, todayYmd } from '../../utils/payments';
import BankAccountPicker from '../../components/BankAccountPicker';
import { needsBankAccount } from '../../utils/bankAccounts';
import { freeQty, sellBlock } from '../../utils/stock';
import { gold, stone } from '../../theme';
import ClearIcon from '@mui/icons-material/Clear';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import PosCatalog from './PosCatalog';
import PosCart from './PosCart';
import CustomerPicker from './CustomerPicker';
import SalesmanPicker from './SalesmanPicker';
import ItemPickerDialog from './ItemPickerDialog';
import RecyclingIcon from '@mui/icons-material/Recycling';
import { OldGoldExchangeDialog } from '../old-gold/OldGoldDialog';
import { linesBody, priceLine as priceOldGold, totalOf as oldGoldTotal, useOldGoldSetup } from '../old-gold/OldGoldLines';

const round2 = (n) => Math.round(n * 100) / 100;

// unitPrice: the price typed for one unit ('' or invalid = the max price).
function priceLine(item, qty, unitPrice) {
  const unit = calcItemPrice(item, item.current_gram_price);
  const range = calcPriceRange(item, item.current_gram_price);
  const typed = Number(unitPrice);
  const valid = unitPrice !== '' && Number.isFinite(typed) && typed > 0;
  const sold = valid ? typed : range.max;
  return {
    net: Math.round(item.net_weight_g * qty * 1000) / 1000,
    wastage: Math.round(item.wastage_g * qty * 1000) / 1000,
    billed: Math.round(unit.billed_weight_g * qty * 1000) / 1000,
    range,
    valid,
    sold,
    max: round2(range.max * qty),
    total: round2(sold * qty),
  };
}

// Discount permission may go down to the min price; only an Admin below it. Nobody above the max.
function priceProblem(p, canDiscount, isAdmin) {
  if (!p.valid) return { level: 'error', text: 'Enter a price' };
  if (p.sold > p.range.max + 0.009) return { level: 'error', text: `Max is ${formatMoney(p.range.max)}` };
  if (p.sold < p.range.max - 0.009 && !canDiscount) return { level: 'error', text: 'You cannot give discounts' };
  if (p.sold < p.range.min - 0.009) {
    if (!isAdmin) return { level: 'error', text: `Lowest is ${formatMoney(p.range.min)}` };
    return { level: 'warning', text: p.sold < p.range.final ? 'Below the final price!' : 'Below the min price (Admin)' };
  }
  return null;
}

const newPayment = (method = 'cash') => ({ method, amount: '', reference_no: '' });

// The sales counter: scan items, price them at the rate right now, take payment.
export default function PosPage() {
  const { can, user } = useAuth();
  const isAdmin = user.is_super_admin;
  const canDiscount = can('sales.discount');
  const notify = useNotify();
  const navigate = useNavigate();
  const scanRef = useRef(null);
  const [checkout, setCheckout] = useState(false);
  const cartRef = useRef(null);
  const [scan, setScan] = useState('');
  const [scanError, setScanError] = useState('');
  const [picking, setPicking] = useState(false);
  const [cart, setCart] = useState([]); // { item, qty, unitPrice }
  const [customer, setCustomer] = useState(null);
  const [salesman, setSalesman] = useState(null);
  const [discount, setDiscount] = useState('');
  const [useAdvance, setUseAdvance] = useState(true);
  const [oldGold, setOldGold] = useState([]); // pieces taken in exchange (saved with the bill)
  const [editingOldGold, setEditingOldGold] = useState(false);
  const { setup: oldGoldSetup } = useOldGoldSetup();
  const [payments, setPayments] = useState([newPayment()]);
  const [credit, setCredit] = useState({ due_date: '', useInstalments: false, count: 3, frequency: 'monthly', start_date: todayYmd() });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const location = useLocation();
  // Reporting database: "Edit" on a bill opens it here; saving changes that same bill (number kept).
  const reportingEdit = location.state?.reportingEdit;
  const correcting = location.state?.correcting || reportingEdit;
  const [billDate, setBillDate] = useState(reportingEdit?.date || todayYmd());

  // "Correct bill": the cancelled bill's items, prices and customer, ready to change and save as a new bill.
  useEffect(() => {
    if (!correcting) return undefined;
    let active = true;
    Promise.all([
      Promise.all(correcting.lines.map((l) => api.get(`/items/${l.item_id}`)
        // When editing, the bill's own items count as in stock: they go back before the bill is made again.
        .then((r) => ({
          item: reportingEdit ? { ...r.data, status: 'in_stock', stock_qty: Number(r.data.stock_qty) + l.qty } : r.data,
          qty: l.qty,
          unitPrice: String(l.unit_price),
        })))),
      correcting.customer_id ? api.get(`/customers/${correcting.customer_id}`).then((r) => r.data) : null,
      correcting.salesman_id ? api.get(`/salesmen/${correcting.salesman_id}`).then((r) => r.data) : null,
    ])
      .then(([items, cust, sm]) => {
        if (active) {
          setCart(items);
          setCustomer(cust);
          if (sm) setSalesman(sm);
          if (reportingEdit?.payments?.length) {
            setPayments(reportingEdit.payments.map((p) => ({
              method: p.method, amount: String(p.amount), reference_no: p.reference_no || '', bank_account_id: p.bank_account_id || '',
            })));
          }
        }
      })
      .catch((err) => active && setError(errorMessage(err)));
    return () => { active = false; };
  }, [correcting, reportingEdit]);

  const lines = cart.map((c) => {
    const price = priceLine(c.item, c.qty, c.unitPrice);
    return { ...c, price, problem: priceProblem(price, canDiscount, isAdmin) };
  });
  const subtotal = round2(lines.reduce((s, l) => s + l.price.max, 0)); // at max prices
  const afterLines = round2(lines.reduce((s, l) => s + l.price.total, 0));
  const billDiscount = isAdmin ? Math.min(Number(discount) || 0, afterLines) : 0;
  const total = round2(afterLines - billDiscount);
  const discountTotal = round2(subtotal - total);
  const hasPriceError = lines.some((l) => l.problem?.level === 'error');
  const received = round2(payments.reduce((s, p) => s + (Number(p.amount) || 0), 0));
  // Old Gold / Silver taken in exchange comes off first. A walk-in cannot get more than the bill;
  // a customer's extra stays with the shop as their advance.
  const oldGoldSum = oldGoldTotal(oldGold, oldGoldSetup);
  const oldGoldUsed = round2(Math.min(oldGoldSum.value, total));
  const oldGoldExtra = round2(oldGoldSum.value - oldGoldUsed);
  // Then the customer's advance (money already with the shop), if ticked.
  const advance = customer ? Math.max(0, Number(customer.advance_available) || 0) : 0;
  const advanceUsed = useAdvance ? round2(Math.min(advance, total - oldGoldUsed)) : 0;
  const advanceLeft = round2(advance - advanceUsed);
  const toPay = round2(total - oldGoldUsed - advanceUsed); // final amount the customer pays now
  const change = received > toPay ? round2(received - toPay) : 0;
  const balance = received < toPay ? round2(toPay - received) : 0;
  const rates = [...new Map(lines.map((l) => [l.item.karat_name, l.item.current_gram_price])).entries()];

  const addToCart = (item) => {
    const problem = sellBlock(item);
    if (problem) {
      setScanError(`${item.item_code}: ${problem}`);
      return;
    }
    const limit = freeQty(item);
    if (cart.some((c) => c.item.id === item.id && c.qty >= limit)) {
      setScanError(`Only ${limit} of ${item.item_code} free to sell${item.reserved_qty > 0 ? ` (${item.reserved_qty} kept for customers)` : ''}`);
      return;
    }
    setScanError('');
    setCart((prev) => {
      const existing = prev.find((c) => c.item.id === item.id);
      if (existing) {
        if (existing.qty >= limit) return prev;
        return prev.map((c) => (c.item.id === item.id ? { ...c, qty: c.qty + 1 } : c));
      }
      return [...prev, { item, qty: 1, unitPrice: String(item.price_max_now) }];
    });
    setCheckout(false);
  };

  const addItem = async () => {
    const code = scan.trim();
    if (!code) return;
    setScanError('');
    try {
      const res = await api.get(`/items/lookup/${encodeURIComponent(code)}`);
      const item = res.data;
      addToCart(item);
      setScan('');
    } catch (err) {
      setScanError(err.response ? errorMessage(err) : err.message);
    }
    scanRef.current?.focus();
  };

  // Items chosen in the "Select item" window (already checked as in stock and priced).
  const addPicked = (items) => {
    setCart((prev) => [
      ...prev,
      ...items.filter((i) => !prev.some((c) => c.item.id === i.id)).map((item) => ({ item, qty: 1, unitPrice: String(item.price_max_now) })),
    ]);
    setPicking(false);
    setCheckout(false);
    setScanError('');
    scanRef.current?.focus();
  };

  const setUnitPrice = (id, unitPrice) => setCart((prev) => prev.map((c) => (c.item.id === id ? { ...c, unitPrice, discountText: undefined } : c)));
  // Discount off one unit's max price; the price follows it. discountText keeps what was typed (e.g. '' or '1.').
  const setLineDiscount = (id, discountText) => setCart((prev) => prev.map((c) => {
    if (c.item.id !== id) return c;
    const max = calcPriceRange(c.item, c.item.current_gram_price).max;
    return { ...c, discountText, unitPrice: String(round2(max - (Number(discountText) || 0))) };
  }));
  const setQty = (id, qty) => setCart((prev) => prev.map((c) => (c.item.id === id ? { ...c, qty: Math.max(1, Math.min(freeQty(c.item), qty || 1)) } : c)));
  // Typing an amount turns off "Full cash" auto-fill for that row.
  const setPayment = (i, patch) => setPayments((prev) => prev.map((p, j) => (j === i ? { ...p, ...patch, ...('amount' in patch ? { auto: false } : {}) } : p)));

  // A "Full cash" amount follows the amount to pay (advance ticked/unticked, customer, items or discount changed).
  useEffect(() => {
    setPayments((prev) => (prev.length === 1 && prev[0].auto && prev[0].amount !== toPay ? [{ ...prev[0], amount: toPay || '' }] : prev));
  }, [toPay]);

  // Re-read prices if the price changed while billing; prices go back to the new max.
  const refreshPrices = async () => {
    const fresh = await Promise.all(cart.map((c) => api.get(`/items/${c.item.id}`)
      .then((r) => ({ ...c, item: r.data, unitPrice: String(r.data.price_max_now), discountText: undefined }))));
    setCart(fresh);
  };

  const save = async () => {
    setError('');
    if (!cart.length) { setError('Scan at least one item'); return; }
    if (hasPriceError) { setError('Fix the prices marked in red'); return; }
    if (balance > 0 && !customer) { setError('The bill is not fully paid. Choose a customer to give credit, or take the full amount.'); return; }
    if (oldGoldExtra > 0 && !customer) { setError('The old gold / silver is worth more than the bill. Choose the customer to keep the rest as an advance.'); return; }
    if (payments.some((p) => Number(p.amount) > 0 && needsBankAccount(p.method) && !p.bank_account_id)) {
      setError('Choose the bank account for each card / bank transfer / cheque payment');
      return;
    }
    setBusy(true);
    try {
      const send = (body) => (reportingEdit
        ? reportingSave('sale', reportingEdit.id, { ...body, date: billDate })
        : api.post('/sales', body));
      const res = await send({
        customer_id: customer?.id ?? null,
        salesman_id: salesman?.id ?? null,
        lines: lines.map((l) => ({ item_id: l.item.id, qty: l.qty, unit_price: l.price.sold })),
        discount: billDiscount,
        payments: payments.filter((p) => Number(p.amount) > 0).map((p) => ({
          method: p.method, reference_no: p.reference_no, amount: Number(p.amount),
          bank_account_id: needsBankAccount(p.method) ? p.bank_account_id : null,
        })),
        due_date: balance > 0 && !credit.useInstalments ? credit.due_date || null : null,
        instalments: balance > 0 && credit.useInstalments ? { count: Number(credit.count), frequency: credit.frequency, start_date: credit.start_date } : null,
        expected_total: total,
        use_advance: advanceUsed > 0,
        old_gold: oldGold.length ? { lines: linesBody(oldGold) } : null,
      });
      if (reportingEdit) {
        notify(`Bill ${reportingEdit.invoice_no} saved`);
        navigate(`/sales/${reportingEdit.id}`, { replace: true });
        return;
      }
      notify(`Bill ${res.data.invoice_no} saved${oldGoldUsed > 0 ? ` · old gold / silver ${formatMoney(oldGoldUsed)}` : ''}${advanceUsed > 0 ? ` · advance used ${formatMoney(advanceUsed)}` : ''}${res.data.change ? ` · give change ${formatMoney(res.data.change)}` : ''}`);
      navigate(`/sales/${res.data.id}`, { state: { justCreated: true, change: res.data.change } });
    } catch (err) {
      setError(errorMessage(err));
      if (err.response?.data?.code === 'PRICE_CHANGED') await refreshPrices();
    } finally {
      setBusy(false);
    }
  };

  const canEditPrice = (l) => isAdmin || (canDiscount && l.price.range.min < l.price.range.max);
  const pieces = lines.reduce((s, l) => s + l.qty, 0);
  const row = { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 1 };
  const creditRef = useRef(null);

  return (
    <Box sx={{ container: 'counter / inline-size' }}>
      <Box sx={{
        display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) clamp(400px, 37%, 460px)', gap: 2,
        height: 'max(600px, calc(100dvh - 180px))',
        '@container counter (max-width: 819px)': { gridTemplateColumns: 'minmax(0, 1fr)', height: 'auto' },
      }}>
        <Card sx={{
          display: 'flex', flexDirection: 'column', minHeight: 0, borderRadius: '20px',
          '@container counter (max-width: 819px)': { height: 'max(660px, 82dvh)' },
        }}>
          <Box sx={{ ...row, px: 2, pt: 1.5 }}>
            <Typography component="h1" sx={{ fontSize: 21, fontWeight: 700, letterSpacing: -0.5 }}>New sale</Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
              <Button size="small" startIcon={<ListIcon />} onClick={() => setPicking(true)} sx={{ px: 1 }}>Select items</Button>
              <Button size="small" variant="outlined" onClick={() => cartRef.current?.scrollIntoView({ block: 'start' })}
                sx={{ display: 'none', '@container counter (max-width: 819px)': { display: 'inline-flex', px: 1 } }}>Cart ({pieces})</Button>
            </Box>
          </Box>
          <Box sx={{ p: 2, py: 1.5 }}>
            <TextField
              inputRef={scanRef}
              autoFocus
              placeholder="Scan or search"
              value={scan}
              onChange={(e) => { setScan(e.target.value); setScanError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addItem(); } }}
              error={!!scanError}
              slotProps={{
                htmlInput: { 'aria-label': 'Scan barcode or search by code or name' },
                input: {
                  startAdornment: <InputAdornment position="start"><QrCodeScannerIcon /></InputAdornment>,
                  endAdornment: scan && (
                    <InputAdornment position="end">
                      <IconButton size="small" aria-label="Clear search" onClick={() => { setScan(''); setScanError(''); scanRef.current?.focus(); }}>
                        <ClearIcon fontSize="small" />
                      </IconButton>
                      <Button size="small" onClick={addItem} disabled={!scan.trim()} sx={{ minWidth: 44, px: 1 }}>Add</Button>
                    </InputAdornment>
                  ),
                  sx: { fontSize: 16, height: 44 },
                },
              }}
            />
          </Box>
          {(scanError || correcting) && (
            <Box sx={{ px: 2, pb: 1.5 }}>
              {scanError && <Alert severity="error" sx={{ py: 0 }}>{scanError}</Alert>}
              {correcting && !reportingEdit && (
                <Alert severity="info" sx={{ py: 0, mt: scanError ? 1 : 0 }}>
                  Correcting {correcting.invoice_no} (now cancelled). Fix the items, prices or customer, then save the new bill.
                </Alert>
              )}
              {reportingEdit && (
                <Alert severity="warning" sx={{ mt: scanError ? 1 : 0, alignItems: 'center' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
                    <span>Editing {reportingEdit.invoice_no}</span>
                    <TextField label="Bill date" type="date" size="small" value={billDate} onChange={(e) => setBillDate(e.target.value)}
                      slotProps={{ inputLabel: { shrink: true } }} sx={{ width: 170 }} />
                  </Box>
                </Alert>
              )}
            </Box>
          )}
          <Box sx={{ px: 2, pt: 0.5, pb: 2 }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 1.5 }}>
              <CustomerPicker value={customer} onChange={(c) => { setCustomer(c); setUseAdvance(true); }} />
              <SalesmanPicker value={salesman} onChange={setSalesman} />
            </Box>
            {customer && (
              <Box sx={{ ...row, mt: 1 }}>
                <Typography variant="caption" color="text.secondary">
                  {advance > 0 ? `Advance ${formatMoney(advance)} available` : customer.balance > 0 ? `Owes ${formatMoney(customer.balance)}` : 'No balance'}
                  {Number(customer.credit_limit) > 0 ? ` · credit limit ${formatMoney(customer.credit_limit)}` : ' · no credit'}
                </Typography>
                {advance > 0 && (
                  <FormControlLabel
                    sx={{ my: -0.75, mr: 0 }}
                    label={<Typography variant="body2">Use advance ({formatMoney(advance)})</Typography>}
                    control={<Checkbox size="small" checked={useAdvance} onChange={(e) => setUseAdvance(e.target.checked)} />}
                  />
                )}
              </Box>
            )}
          </Box>
          <Divider />

          <PosCatalog search={scan} cart={cart} onAdd={addToCart} onReset={() => { setScan(''); setScanError(''); }} />
        </Card>

        <Card ref={cartRef} sx={{
          display: 'flex', flexDirection: 'column', minHeight: 0, containerType: 'inline-size', borderRadius: '20px',
          fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere', scrollMarginTop: 90,
        }}>
          <Box sx={{ ...row, px: 2, py: 1.5, borderBottom: `1px solid ${stone[200]}` }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              {checkout ? (
                <IconButton size="small" aria-label="Back to cart" onClick={() => setCheckout(false)}><ArrowBackIcon /></IconButton>
              ) : <ShoppingBagOutlinedIcon sx={{ color: gold[800] }} />}
              <Typography component="h2" sx={{ fontWeight: 700, fontSize: 19 }}>{checkout ? 'Checkout' : 'Cart'}</Typography>
            </Box>
            <Typography variant="body2" color="text.secondary">{lines.length} {lines.length === 1 ? 'item' : 'items'} · {pieces} {pieces === 1 ? 'piece' : 'pieces'}</Typography>
          </Box>
          {!checkout ? (
            <>
              <PosCart lines={lines} canEditPrice={canEditPrice} setQty={setQty} setLineDiscount={setLineDiscount}
                setUnitPrice={setUnitPrice} remove={(id) => setCart((prev) => prev.filter((c) => c.item.id !== id))} />
              <Box sx={{ p: 2, bgcolor: gold[50], borderTop: `1px solid ${gold[200]}`, display: 'grid', gap: 1.25 }}>
                {rates.length > 0 && (
                  <Typography variant="caption" color="text.secondary">
                    {rates.map(([k, r]) => `${k} ${formatMoney(r)} / g`).join(' · ')} · Rates fixed on save
                  </Typography>
                )}
                {afterLines !== toPay && <Box sx={row}>
                  <Typography sx={{ fontWeight: 600 }}>Subtotal</Typography>
                  <Typography sx={{ fontWeight: 700, fontSize: 22 }}>{formatMoney(afterLines)}</Typography>
                </Box>}
                {hasPriceError && <Alert severity="error">Fix the marked prices before checkout.</Alert>}
                <Button variant="contained" size="large" disabled={!cart.length || hasPriceError || busy}
                  onClick={() => { setCheckout(true); requestAnimationFrame(() => cartRef.current?.scrollIntoView({ block: cartRef.current.offsetHeight > window.innerHeight ? 'start' : 'nearest' })); }}
                  sx={{ ...row, borderRadius: '14px', minHeight: 50 }}>
                  <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>Checkout <ArrowForwardIcon fontSize="small" /></Box>
                  <span>{formatMoney(toPay)}</span>
                </Button>
              </Box>
            </>
          ) : (
            <>
              <Box sx={{ flex: 1, '@container counter (max-width: 819px)': { flex: 'none' }, minHeight: 0, overflowY: 'auto', scrollPaddingBlock: 16, p: 2, display: 'grid', gridAutoRows: 'max-content', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
                {/* Old Gold / Silver exchange */}
                {can('old_gold.create') && oldGoldSetup && (
                  <Box sx={{ border: `1px solid ${stone[200]}`, borderRadius: '14px', px: 1.5, py: 1 }}>
                    <Box sx={row}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                        <RecyclingIcon fontSize="small" sx={{ color: gold[700] }} />
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>Old Gold / Silver</Typography>
                        {oldGold.length > 0 && <Typography variant="body2" color="text.secondary">{formatMoney(oldGoldSum.value)}</Typography>}
                      </Box>
                      <Box sx={{ display: 'flex', flexShrink: 0 }}>
                        {oldGold.length > 0 && <Button size="small" color="inherit" onClick={() => setOldGold([])}>Remove</Button>}
                        <Button size="small" onClick={() => setEditingOldGold(true)}>{oldGold.length ? 'Change' : 'Add'}</Button>
                      </Box>
                    </Box>
                    {oldGold.map((l, i) => {
                      const p = priceOldGold(l, oldGoldSetup);
                      return (
                        <Box key={i} sx={row}>
                          <Typography variant="caption" color="text.secondary" noWrap>{l.description} · {p.karatName} · {formatWeight(p.net)}</Typography>
                          <Typography variant="caption">{formatMoney(p.value)}</Typography>
                        </Box>
                      );
                    })}
                    {oldGoldExtra > 0 && (
                      <Alert severity={customer ? 'info' : 'warning'} sx={{ mt: 1, py: 0 }}>
                        {customer
                          ? `${formatMoney(oldGoldExtra)} more than the bill stays as ${customer.name}'s advance.`
                          : `Worth ${formatMoney(oldGoldExtra)} more than the bill. Choose the customer to keep it as an advance.`}
                      </Alert>
                    )}
                  </Box>
                )}

                <Box sx={{ display: 'grid', gap: 1, borderBlock: `1px solid ${stone[200]}`, py: 1.5 }}>
                  <Box sx={row}>
                    <Typography variant="body2" color="text.secondary">Subtotal ({pieces} {pieces === 1 ? 'piece' : 'pieces'})</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{formatMoney(subtotal)}</Typography>
                  </Box>
                  {discountTotal - billDiscount > 0 && (
                    <Box sx={row}>
                      <Typography variant="body2" color="text.secondary">Item discounts</Typography>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>− {formatMoney(discountTotal - billDiscount)}</Typography>
                    </Box>
                  )}
                  {isAdmin && (
                    <Box sx={row}>
                      <TextField label="Bill discount (Admin)" type="number" value={discount} onChange={(e) => setDiscount(e.target.value)}
                        placeholder="0.00" fullWidth sx={{ mt: 0.75 }}
                        slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: 0, step: 'any', inputMode: 'decimal', style: { textAlign: 'right' } } }} />
                    </Box>
                  )}
                  {oldGoldUsed > 0 && (
                    <Box sx={row}>
                      <Typography variant="body2" color="text.secondary">Old Gold / Silver ({formatWeight(oldGoldSum.net)})</Typography>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>− {formatMoney(oldGoldUsed)}</Typography>
                    </Box>
                  )}
                  {advanceUsed > 0 && (
                    <Box sx={row}>
                      <Typography variant="body2" color="text.secondary">Advance{advanceLeft > 0 ? ` (${formatMoney(advanceLeft)} left)` : ''}</Typography>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>− {formatMoney(advanceUsed)}</Typography>
                    </Box>
                  )}
                </Box>

                {/* Payment */}
                <Box>
                  <Box sx={{ ...row, mb: 1.5 }}>
                    <Typography sx={{ fontWeight: 600 }}>Payment</Typography>
                    <Box>
                      {payments.length < 4 && (
                        <Button size="small" startIcon={<AddIcon />} onClick={() => setPayments((p) => [...p.map((x) => ({ ...x, auto: false })), newPayment('card')])}>Split</Button>
                      )}
                      <Button size="small" variant="outlined" onClick={() => setPayments([{ ...newPayment(), amount: toPay, auto: true }])} disabled={!toPay} sx={{ ml: 0.5 }}>Full cash</Button>
                    </Box>
                  </Box>
                  <Box sx={{ display: 'grid', gap: 2 }}>
                    {payments.map((p, i) => (
                      <Box key={i} sx={{
                        display: 'grid', gridTemplateColumns: 'minmax(0, 42%) minmax(0, 1fr) 32px',
                        gridTemplateAreas: '"method amount remove"', gap: 1, alignItems: 'center',
                        '@container (max-width: 379px)': {
                          gridTemplateColumns: 'minmax(0, 1fr) 32px', gridTemplateAreas: '"method remove" "amount amount"', rowGap: 1.5,
                        },
                      }}>
                        <TextField select label="Method" sx={{ gridArea: 'method' }} value={p.method} onChange={(e) => setPayment(i, { method: e.target.value })}>
                          {Object.entries(PAYMENT_METHODS).map(([v, label]) => <MenuItem key={v} value={v}>{label}</MenuItem>)}
                        </TextField>
                        <TextField type="number" label="Amount" placeholder="0.00" sx={{ gridArea: 'amount' }} value={p.amount} onChange={(e) => setPayment(i, { amount: e.target.value })}
                          slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: 0, step: 'any', inputMode: 'decimal', style: { textAlign: 'right', fontWeight: 600 } } }} />
                        <IconButton size="small" aria-label={`Remove payment ${i + 1}`} sx={{ gridArea: 'remove' }} onClick={() => setPayments((prev) => (prev.length > 1 ? prev.filter((_, j) => j !== i) : [newPayment()]))}><DeleteIcon fontSize="small" /></IconButton>
                        {p.method !== 'cash' && (
                          <Box sx={{ gridColumn: '1 / -1', display: 'grid', gap: 1.5, mt: 0.5 }}>
                            <BankAccountPicker label="Into account" value={p.bank_account_id || ''} onChange={(id) => setPayment(i, { bank_account_id: id })} />
                            <TextField placeholder={p.method === 'card' ? 'Approval code' : 'Reference no.'} value={p.reference_no}
                              onChange={(e) => setPayment(i, { reference_no: e.target.value })} />
                          </Box>
                        )}
                      </Box>
                    ))}
                  </Box>
                </Box>

                {/* Credit */}
                {balance > 0 && cart.length > 0 && (
                  <Box ref={creditRef} sx={{ p: 1.5, bgcolor: stone[50], borderRadius: '14px' }}>
                    <Box sx={row}>
                      <Typography sx={{ fontWeight: 600 }}>On credit</Typography>
                      <Typography sx={{ fontWeight: 700 }}>{formatMoney(balance)}</Typography>
                    </Box>
                    {!can('sales.credit') ? (
                      <Typography variant="caption" color="error.main">You cannot give credit – take the full amount.</Typography>
                    ) : (
                      <>
                        {can('instalments.create') && (
                          <FormControlLabel label={<Typography variant="body2">Pay in instalments</Typography>}
                            control={<Checkbox size="small" checked={credit.useInstalments} onChange={(e) => {
                              setCredit({ ...credit, useInstalments: e.target.checked });
                              if (e.target.checked) requestAnimationFrame(() => creditRef.current?.scrollIntoView({ block: 'nearest' }));
                            }} />} />
                        )}
                        {credit.useInstalments ? (
                          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', '@container (max-width: 310px)': { gridTemplateColumns: '1fr' }, alignItems: 'start', gap: 1.5, mt: 0.75 }}>
                            <TextField label="Instalments" type="number" value={credit.count} onChange={(e) => setCredit({ ...credit, count: e.target.value })}
                              slotProps={{ htmlInput: { min: 2, max: 60 } }} />
                            <TextField select label="Every" value={credit.frequency} onChange={(e) => setCredit({ ...credit, frequency: e.target.value })}>
                              <MenuItem value="monthly">Month</MenuItem>
                              <MenuItem value="weekly">Week</MenuItem>
                            </TextField>
                            <TextField label="First due" type="date" value={credit.start_date} onChange={(e) => setCredit({ ...credit, start_date: e.target.value })}
                              slotProps={{ inputLabel: { shrink: true } }} sx={{ gridColumn: '1 / -1' }}
                              helperText={Number(credit.count) >= 2 ? `${credit.count} × about ${formatMoney(balance / Number(credit.count))}` : ' '} />
                          </Box>
                        ) : (
                          <TextField label="Pay by" type="date" value={credit.due_date} onChange={(e) => setCredit({ ...credit, due_date: e.target.value })}
                            slotProps={{ inputLabel: { shrink: true } }} sx={{ mt: 1 }} />
                        )}
                      </>
                    )}
                  </Box>
                )}
              </Box>

              {/* Keep only the settlement figures and action pinned on desktop. */}
              <Box sx={{ flexShrink: 0, borderTop: `1px solid ${gold[200]}`, bgcolor: gold[50], p: 2, display: 'grid', gap: 1 }}>
                <Box sx={row}>
                  <Typography sx={{ fontWeight: 600 }}>{advanceUsed > 0 || oldGoldUsed > 0 ? 'To pay' : 'Total'}</Typography>
                  <Typography sx={{ fontSize: 'clamp(20px, 7cqi, 28px)', lineHeight: 1.2, fontWeight: 700, color: gold[800], ml: 'auto' }}>
                    {formatMoney(toPay)}
                  </Typography>
                </Box>
                <Box sx={row}>
                  <Typography variant="body2" color="text.secondary">Received</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{formatMoney(received)}</Typography>
                </Box>
                {(change > 0 || (balance > 0 && cart.length > 0)) && (
                  <Box sx={{ ...row, color: change > 0 ? 'success.main' : gold[800] }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{change > 0 ? 'Change' : 'Credit'}</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{formatMoney(change || balance)}</Typography>
                  </Box>
                )}
                {error && <Alert severity="error" sx={{ py: 0 }}>{error}</Alert>}
                <Button fullWidth size="large" variant="contained" onClick={save} disabled={busy || !cart.length || hasPriceError} sx={{ mt: 0.5, minHeight: 48, borderRadius: '14px' }}>
                  Complete sale
                </Button>
              </Box>
            </>
          )}
        </Card>
      </Box>

      {editingOldGold && (
        <OldGoldExchangeDialog initial={oldGold} setup={oldGoldSetup} onClose={() => setEditingOldGold(false)}
          onDone={(next) => { setOldGold(next); setEditingOldGold(false); }} />
      )}
      {picking && (
        <ItemPickerDialog inCart={new Set(cart.map((c) => c.item.id))} onClose={() => setPicking(false)} onAdd={addPicked} />
      )}
    </Box>
  );
}
