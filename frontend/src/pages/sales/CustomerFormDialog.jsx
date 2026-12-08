import { useState } from 'react';
import {
  Alert, Button, DialogActions, DialogContent, DialogTitle, Grid, TextField,
} from '@mui/material';
import Dialog from '../../components/Dialog';
import ConfirmDialog from '../../components/ConfirmDialog';
import FormSection from '../../components/FormSection';
import useDiscardGuard from '../../components/useDiscardGuard';
import api, { APPROVAL_MESSAGE, errorMessage, fieldErrors, isPendingApproval } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useNotify } from '../../components/Notify';
import useLiveChecks from '../../utils/useLiveChecks';
import { findSameContact } from '../../utils/duplicates';
import {
  NIC_HINT, PHONE_HINT, cleanNicInput, cleanPhoneInput, nicProblem, phoneProblem,
} from '../../utils/validation';

const CLEAN = { phone: cleanPhoneInput, nic: cleanNicInput };

export default function CustomerFormDialog({ customer, initialName = '', onClose, onSaved }) {
  const isNew = !customer;
  const { can } = useAuth();
  const notify = useNotify();
  const [initial] = useState(() => ({
    name: customer?.name || initialName,
    phone: customer?.phone || '',
    nic: customer?.nic || '',
    address: customer?.address || '',
    credit_limit: customer?.credit_limit ?? 0,
    opening_balance: customer?.opening_balance ?? 0,
  }));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [duplicates, setDuplicates] = useState(null); // lines for the "Save anyway?" popup
  const live = useLiveChecks({ phone: phoneProblem, nic: nicProblem }, setErrors);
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
    const body = { ...form, credit_limit: Number(form.credit_limit) || 0, opening_balance: Number(form.opening_balance) || 0 };
    try {
      const res = isNew ? await api.post('/customers', body) : await api.put(`/customers/${customer.id}`, body);
      if (isPendingApproval(res)) { notify(APPROVAL_MESSAGE, 'info'); onClose(); return; }
      notify(isNew ? `${form.name} added` : 'Customer saved');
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
      path: '/customers',
      pick: (data) => data.customers || [],
      selfId: customer?.id,
      phone: form.phone !== initial.phone && form.phone,
      nic: form.nic !== initial.nic && form.nic,
      what: 'customer',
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
      <DialogTitle>{isNew ? 'Add customer' : `Edit ${customer.name}`}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <FormSection title="Customer details">
          <Grid size={{ xs: 12 }}>{field('name', 'Name', { required: true, autoFocus: true })}</Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            {field('phone', 'Phone', { type: 'tel', helperText: PHONE_HINT, slotProps: { htmlInput: { maxLength: 20, inputMode: 'tel' } } })}
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            {field('nic', 'NIC', { helperText: NIC_HINT, slotProps: { htmlInput: { maxLength: 15 } } })}
          </Grid>
          <Grid size={{ xs: 12 }}>{field('address', 'Address', { multiline: true, minRows: 2 })}</Grid>
        </FormSection>
        {(can('sales.credit') || can('customers.edit')) && (
          <FormSection title="Credit & balance">
            <Grid size={{ xs: 12, sm: 6 }}>
              {field('credit_limit', 'Credit limit', { type: 'number', slotProps: { htmlInput: { min: 0, step: 'any' } }, helperText: '0 = must pay in full' })}
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              {field('opening_balance', 'Opening balance', { type: 'number', slotProps: { htmlInput: { step: 'any' } }, helperText: 'Owed before using this system' })}
            </Grid>
          </FormSection>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={requestClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>Save</Button>
      </DialogActions>
      <ConfirmDialog
        open={!!duplicates}
        title="Already saved for another customer"
        message={<>{duplicates?.map((line) => <span key={line} style={{ display: 'block' }}>{line}.</span>)}<br />Save this customer anyway?</>}
        confirmText="Save anyway"
        busy={busy}
        onConfirm={submit}
        onClose={() => setDuplicates(null)}
      />
      {discardGuard}
    </Dialog>
  );
}
