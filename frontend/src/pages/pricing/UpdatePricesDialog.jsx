import { metalGroups, unitShort } from '../../utils/metal';
import { gramFromPound, priceBasisGrams } from '../../utils/pricing';
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, FormControlLabel, DialogActions, DialogContent, DialogTitle, InputAdornment, Stack, TextField, Typography,
} from '@mui/material';
import Dialog from '../../components/Dialog';
import CalculateIcon from '@mui/icons-material/CalculateOutlined';
import api, { errorMessage } from '../../api/client';
import { useNotify } from '../../components/Notify';
import { formatAmount, formatMoney, formatPercent } from '../../utils/format';
import { stone } from '../../theme';

const BIG_CHANGE = 10; // % change that needs a second look


const percentChange = (cur, prev) => (prev ? Math.round(((cur - prev) / prev) * 10000) / 100 : null);

export default function UpdatePricesDialog({ prices, gramsPerPound, onClose, onSaved }) {
  const notify = useNotify();
  // Start from the current prices so the admin only edits what changed.
  const [values, setValues] = useState(() => Object.fromEntries(prices.map((p) => [p.karat_id, p.pound_price ?? ''])));
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [confirmBig, setConfirmBig] = useState(false);
  const [busy, setBusy] = useState(false);
  const [market, setMarket] = useState(null);

  const [included, setIncluded] = useState({});

  useEffect(() => {
    let active = true;
    api.get('/gold-prices/market')
      .then((res) => active && setMarket(res.data))
      .catch((err) => active && notify(errorMessage(err), 'error'));
    return () => { active = false; };
  }, [notify]);

  const rows = prices.map((p) => {
    const raw = values[p.karat_id];
    const num = raw === '' ? null : Number(raw);
    const valid = num !== null && num > 0;
    return {
      ...p,
      raw,
      num,
      valid,
      gram: valid ? gramFromPound(num, p.basis_g ?? priceBasisGrams(p.metal, gramsPerPound)) : null,
      change: valid ? percentChange(num, p.pound_price) : null,
    };
  });
  const selected = rows.filter((r) => included[r.metal]);
  const bigChanges = selected.filter((r) => r.change !== null && Math.abs(r.change) > BIG_CHANGE);

  const setValue = ({ karat_id: karatId, metal }, value) => {
    setIncluded((prev) => ({ ...prev, [metal]: true }));
    setValues((v) => ({ ...v, [karatId]: value }));
    setErrors((e) => ({ ...e, [karatId]: undefined }));
    setConfirmBig(false);
  };

  // e.g. 22K = 24K price × 0.916 / 0.999
  const fillFromBase = (group, base) => {
    const basePrice = Number(values[base.karat_id]);
    if (!(basePrice > 0)) {
      setErrors({ [base.karat_id]: `Enter the ${base.karat} price first` });
      return;
    }
    const next = { ...values };
    setIncluded((prev) => ({ ...prev, [base.metal]: true }));
    for (const p of group) {
      if (p.karat_id !== base.karat_id) next[p.karat_id] = Math.round((basePrice * p.purity) / base.purity);
    }
    setValues(next);
    setErrors({});
    setConfirmBig(false);
  };

  const save = async () => {
    setError('');
    const problems = {};
    selected.forEach((r) => {
      if (r.raw !== '' && !r.valid) problems[r.karat_id] = 'Enter a price above 0';
    });
    const toSave = selected.filter((r) => r.valid);
    if (!toSave.length) problems._ = 'Enter a price or select a metal to confirm its current prices';
    setErrors(problems);
    if (Object.keys(problems).length) {
      if (problems._) setError(problems._);
      return;
    }
    if (bigChanges.length && !confirmBig) {
      setConfirmBig(true);
      return;
    }

    setBusy(true);
    try {
      const res = await api.post('/gold-prices', {
        prices: toSave.map((r) => ({ karat_id: r.karat_id, pound_price: r.num })),
        notes,
      });
      notify(`Prices saved for ${toSave.map((r) => r.karat).join(', ')}`);
      onSaved(res.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        Update gold & silver prices
        <Typography variant="body2" color="text.secondary">
          Gold is priced per pound (gram = pound ÷ {gramsPerPound}). Silver is priced per gram.
        </Typography>
      </DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        {metalGroups(rows).map(({ value, label, rows: group }) => {
          const base = [...group].sort((a, b) => b.purity - a.purity)[0];
          return (
            <Box key={value} sx={{ mb: 2 }}>
              <FormControlLabel label={`${label} · save today's prices`} control={
                <Checkbox checked={!!included[value]} onChange={(event) => {
                  setIncluded({ ...included, [value]: event.target.checked });
                  setConfirmBig(false);
                }} />
              } />
              {value === 'gold' && (
                <Box sx={{ mb: 2, p: 1.5, bgcolor: stone[50], borderRadius: '18px' }}>
                  <Typography variant="caption" color="text.secondary">Live market rate · read only</Typography>
                  {market?.status === 'success' ? (
                    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}>
                      {market.karats.map((karat) => (
                        <Box key={karat.karat_id} sx={{ bgcolor: 'background.paper', borderRadius: '12px', px: 1.25, py: 0.75 }}>
                          <Typography variant="caption" color="text.secondary">{karat.karat}</Typography>
                          <Typography sx={{ fontWeight: 600 }}>{formatMoney(karat.price_per_pound)} {market.currency}</Typography>
                          <Typography variant="caption" color="text.secondary">/ pound</Typography>
                        </Box>
                      ))}
                    </Box>
                  ) : (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                      {market?.status === 'error' ? market.message : 'Loading market rate…'}
                    </Typography>
                  )}
                </Box>
              )}
              {group.length > 1 && (
                <Button size="small" startIcon={<CalculateIcon />} onClick={() => fillFromBase(group, base)} sx={{ mb: 1 }}>
                  Calculate {group.filter((p) => p !== base).map((p) => p.karat).join(', ')} from {base.karat} by purity
                </Button>
              )}

              <Stack spacing={1.5}>
                {group.map((r) => (
                  <Box key={r.karat_id} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '110px 1fr 110px' }, gap: 1.5, alignItems: 'center', p: 1.5, bgcolor: stone[50], borderRadius: '18px' }}>
                    <Box>
                      <Typography sx={{ fontWeight: 700, fontSize: 18 }}>{r.karat}</Typography>
                      <Typography variant="caption" color="text.secondary">{(r.purity * 100).toFixed(1)}%</Typography>
                    </Box>
                    <TextField
                      label={r.metal === 'silver' ? 'Gram price' : 'Pound price'}
                      type="number"
                      value={r.raw}
                      onChange={(e) => setValue(r, e.target.value)}
                      error={!!errors[r.karat_id]}
                      helperText={errors[r.karat_id] || (r.pound_price !== null ? `Current: ${formatAmount(r.pound_price)}` : 'No price yet')}
                      slotProps={{ htmlInput: { min: 0, step: 'any' }, input: { endAdornment: <InputAdornment position="end">{unitShort(r.metal)}</InputAdornment> } }}
                    />
                    <Box>
                      {r.metal !== 'silver' && <><Typography variant="caption" color="text.secondary">Gram price</Typography>
                      <Typography sx={{ fontWeight: 600 }}>{r.gram !== null ? formatMoney(r.gram) : '—'}</Typography></>}
                      {r.change !== null && r.change !== 0 && (
                        <Chip
                          size="small"
                          label={formatPercent(r.change)}
                          color={Math.abs(r.change) > BIG_CHANGE ? 'warning' : r.change > 0 ? 'success' : 'error'}
                          variant="outlined"
                          sx={{ mt: 0.5 }}
                        />
                      )}
                    </Box>
                  </Box>
                ))}
              </Stack>
            </Box>
          );
        })}

        <TextField label="Note (optional)" placeholder="e.g. Morning market rate" value={notes} onChange={(e) => setNotes(e.target.value)} sx={{ mt: 2 }} />

        {confirmBig && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            Big change: {bigChanges.map((r) => `${r.karat} ${formatPercent(r.change)}`).join(', ')}. Check the prices, then press
            “Save anyway”.
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" color={confirmBig ? 'warning' : 'primary'} onClick={save} disabled={busy}>
          {confirmBig ? 'Save anyway' : 'Save prices'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
