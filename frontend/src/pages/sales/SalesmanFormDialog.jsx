import { useState } from 'react';
import {
  Alert, Button, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, InputAdornment, Switch,
} from '@mui/material';
import Dialog from '../../components/Dialog';
import ConfirmDialog from '../../components/ConfirmDialog';
import FormSection from '../../components/FormSection';
import TextField from '../../components/TextField';
import useDiscardGuard from '../../components/useDiscardGuard';
import api, { APPROVAL_MESSAGE, errorMessage, fieldErrors, isPendingApproval } from '../../api/client';
import { useNotify } from '../../components/Notify';
import useLiveChecks from '../../utils/useLiveChecks';
import { findSameContact } from '../../utils/duplicates';
import {
  NIC_HINT, PHONE_HINT, cleanNicInput, cleanPhoneInput, emailProblem, nicProblem, phoneProblem,
} from '../../utils/validation';

const CLEAN = { phone: cleanPhoneInput, nic: cleanNicInput };

export default function SalesmanFormDialog({ salesman, initialName = '', onClose, onSaved }) {
  const isNew = !salesman;
  const notify = useNotify();
  const [initial] = useState(() => ({
    code: salesman?.code || '',
    name: salesman?.name || initialName,
    phone: salesman?.phone || '',
    nic: salesman?.nic || '',
    email: salesman?.email || '',
    address: salesman?.address || '',
    commission_percent: salesman?.commission_percent ?? 0,
    is_active: salesman?.is_active ?? true,
  }));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [duplicates, setDuplicates] = useState(null); // lines for the "Save anyway?" popup
  const live = useLiveChecks({ phone: phoneProblem, nic: nicProblem, email: emailProblem }, setErrors);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const [requestClose, discardGuard] = useDiscardGuard(dirty, onClose);

  const set = (field) => (e) => {
    const value = CLEAN[field] ? CLEAN[field](e.target.value) : e.target.value;
    setForm({ ...form, [field]: value });
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    live.change(field, value);
  };

  const submit = async () => {
    setDuplicates(null);
    setBusy(true);
    const body = {
      ...form,
      name: form.name.trim(),
      code: form.code.trim() || undefined,
      commission_percent: Number(form.commission_percent) || 0,
      is_active: !!form.is_active,
    };
    try {
      const res = isNew ? await api.post('/salesmen', body) : await api.put(`/salesmen/${salesman.id}`, body);
      if (isPendingApproval(res)) {
        notify(APPROVAL_MESSAGE, 'info');
        onClose();
        return;
      }
      notify(isNew ? `${form.name} added as salesman` : 'Salesman updated');
      onSaved(res.data);
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setError('');
    const problems = live.all(form);
    if (!form.name.trim()) problems.name = 'Name is required';
    setErrors(problems);
    if (Object.keys(problems).length) return;
    // Only look for duplicates when the phone / NIC is new or changed.
    setBusy(true);
    const notes = await findSameContact({
      path: '/salesmen',
      pick: (data) => (Array.isArray(data) ? data : []),
      selfId: salesman?.id,
      phone: form.phone !== initial.phone && form.phone,
      nic: form.nic !== initial.nic && form.nic,
      what: 'salesman',
    });
    setBusy(false);
    if (notes.length) setDuplicates(notes);
    else submit();
  };

  const field = (name, label, props = {}) => (
    <TextField label={label} value={form[name]} onChange={set(name)} onBlur={() => live.blur(name, form[name])} {...props}
      error={!!errors[name]} helperText={errors[name] || props.helperText} />
  );

  return (
    <Dialog open onClose={requestClose} maxWidth="sm" fullWidth>
      <DialogTitle>{isNew ? 'Add salesman' : `Edit ${salesman.name}`}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <FormSection title="Salesman details">
          <Grid size={{ xs: 12, sm: 4 }}>
            {field('code', 'Code', { placeholder: 'Auto (e.g. SM-000001)', autoFocus: isNew })}
          </Grid>
          <Grid size={{ xs: 12, sm: 8 }}>
            {field('name', 'Name', { required: true, autoFocus: !isNew })}
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            {field('phone', 'Phone', { type: 'tel', helperText: PHONE_HINT, slotProps: { htmlInput: { maxLength: 20, inputMode: 'tel' } } })}
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            {field('nic', 'NIC', { helperText: NIC_HINT, slotProps: { htmlInput: { maxLength: 15 } } })}
          </Grid>
          <Grid size={{ xs: 12 }}>
            {field('email', 'Email', { type: 'email' })}
          </Grid>
          <Grid size={{ xs: 12 }}>
            {field('address', 'Address', { multiline: true, minRows: 2 })}
          </Grid>
        </FormSection>
        <FormSection title="Settings & Commission">
          <Grid size={{ xs: 12, sm: 6 }}>
            {field('commission_percent', 'Commission rate', {
              type: 'number',
              slotProps: {
                htmlInput: { min: 0, max: 100, step: '0.01' },
                input: { endAdornment: <InputAdornment position="end">%</InputAdornment> },
              },
              helperText: 'Default commission on sales',
            })}
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }} sx={{ display: 'flex', alignItems: 'center' }}>
            <FormControlLabel
              label="Active"
              control={<Switch checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />}
            />
          </Grid>
        </FormSection>
      </DialogContent>
      <DialogActions>
        <Button onClick={requestClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>Save</Button>
      </DialogActions>
      <ConfirmDialog
        open={!!duplicates}
        title="Already saved for another salesman"
        message={<>{duplicates?.map((line) => <span key={line} style={{ display: 'block' }}>{line}.</span>)}<br />Save this salesman anyway?</>}
        confirmText="Save anyway"
        busy={busy}
        onConfirm={submit}
        onClose={() => setDuplicates(null)}
      />
      {discardGuard}
    </Dialog>
  );
}
