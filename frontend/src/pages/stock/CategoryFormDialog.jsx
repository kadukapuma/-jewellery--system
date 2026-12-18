import { useState } from 'react';
import {
  Alert, Button, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Switch,
} from '@mui/material';
import Dialog from '../../components/Dialog';
import TextField from '../../components/TextField';
import api, { APPROVAL_MESSAGE, errorMessage, fieldErrors, isPendingApproval } from '../../api/client';
import { useNotify } from '../../components/Notify';

export const CATEGORY_TYPES = { jewellery: 'Jewellery', biscuit: 'Gold biscuit', other: 'Other' };

// Suggested item code prefix from the name: 'Rings' -> 'RIN', 'Gold Biscuits' -> 'GB'.
export function suggestPrefix(name) {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  return (words.length > 1 ? words.map((w) => w[0]).join('') : words[0].slice(0, 3)).slice(0, 6);
}

export default function CategoryFormDialog({ category, onClose, onSaved }) {
  const isNew = !category;
  const notify = useNotify();
  const [form, setForm] = useState({
    name: category?.name || '',
    // Older categories have no code yet: suggest one from the name.
    code_prefix: category?.code_prefix || (category ? suggestPrefix(category.name) : ''),
    category_type: category?.category_type || 'jewellery',
    description: category?.description || '',
    is_active: category?.is_active ?? true,
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // On a new category the code follows the name until it is typed by hand.
  const [codeTouched, setCodeTouched] = useState(!isNew);
  const nextNo = String(category?.next_item_no || 1).padStart(4, '0');

  const set = (field) => (e) => {
    setForm({ ...form, [field]: e.target.value });
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  };
  const setName = (e) => {
    const name = e.target.value;
    setForm({ ...form, name, ...(!codeTouched && { code_prefix: suggestPrefix(name) }) });
    setErrors((prev) => ({ ...prev, name: undefined, code_prefix: undefined }));
  };
  const setCode = (e) => {
    setCodeTouched(true);
    setForm({ ...form, code_prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) });
    setErrors((prev) => ({ ...prev, code_prefix: undefined }));
  };

  const save = async () => {
    setError('');
    const e = {};
    if (!form.name.trim()) e.name = 'Name is required';
    if (!form.code_prefix) e.code_prefix = 'Code is required';
    if (Object.keys(e).length) {
      setErrors(e);
      return;
    }
    setBusy(true);
    try {
      if (isNew) await api.post('/categories', form);
      else if (isPendingApproval(await api.put(`/categories/${category.id}`, form))) { notify(APPROVAL_MESSAGE, 'info'); onClose(); return; }
      notify(isNew ? `${form.name} added` : 'Category saved');
      onSaved();
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{isNew ? 'Add category' : `Edit ${category.name}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Name" required autoFocus placeholder="Rings" value={form.name} onChange={setName}
            error={!!errors.name} helperText={errors.name} />
          <TextField label="Item code prefix" required placeholder="RNG" value={form.code_prefix} onChange={setCode}
            error={!!errors.code_prefix}
            helperText={errors.code_prefix || `Letters and numbers. Next new item: ${form.code_prefix || 'RNG'}-${nextNo}${category?.item_count ? ' (existing item codes stay as they are)' : ''}`}
            slotProps={{ htmlInput: { style: { textTransform: 'uppercase', fontFamily: 'monospace' } } }} />
          <TextField select label="Type" value={form.category_type} onChange={set('category_type')}
            helperText="Gold biscuits are counted by quantity">
            {Object.entries(CATEGORY_TYPES).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
          </TextField>
          <TextField label="Description" value={form.description} onChange={set('description')} />
          <FormControlLabel
            control={<Switch checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />}
            label={form.is_active ? 'Active' : 'Disabled'}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
