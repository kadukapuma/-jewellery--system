import { useEffect, useState } from 'react';
import {
  Alert, Button, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Switch, Typography,
} from '@mui/material';
import Dialog from '../../components/Dialog';
import useDiscardGuard from '../../components/useDiscardGuard';
import useLiveChecks from '../../utils/useLiveChecks';
import FormSection from '../../components/FormSection';
import TextField from '../../components/TextField';
import api, { errorMessage, fieldErrors } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useNotify } from '../../components/Notify';
import { PASSWORD_HINT, PHONE_HINT, cleanPhoneInput, emailProblem, passwordProblem, phoneProblem } from '../../utils/validation';

export default function UserFormDialog({ user, onClose, onSaved }) {
  const isNew = !user;
  const { user: me } = useAuth();
  const notify = useNotify();
  const [roles, setRoles] = useState([]);
  const [initial] = useState(() => ({
    name: user?.name || '',
    username: user?.username || '',
    email: user?.email || '',
    phone: user?.phone || '',
    role_id: user?.role_id || '',
    is_active: user?.is_active ?? true,
    use_reporting_db: user?.use_reporting_db ?? false,
    password: '',
    confirm: '',
  }));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const live = useLiveChecks({ phone: phoneProblem }, setErrors);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const [requestClose, discardGuard] = useDiscardGuard(dirty, onClose);
  const isSelf = user?.id === me.id;

  useEffect(() => {
    api.get('/roles').then((res) => setRoles(res.data)).catch((err) => setError(errorMessage(err)));
  }, []);

  // Non-admins cannot hand out the Admin role.
  const selectableRoles = roles.filter((r) => (r.is_active || r.id === form.role_id) && (me.is_super_admin || !r.is_super_admin));

  const set = (field) => (e) => {
    const value = field === 'phone' ? cleanPhoneInput(e.target.value) : e.target.value;
    setForm({ ...form, [field]: value });
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    live.change(field, value);
  };

  const validate = () => {
    const e = live.all(form);
    if (!form.name.trim()) e.name = 'Name is required';
    if (!form.role_id) e.role_id = 'Select a role';
    const badEmail = emailProblem(form.email);
    if (badEmail) e.email = badEmail;
    if (isNew) {
      if (form.username.trim().length < 3) e.username = 'At least 3 characters';
      else if (!/^[a-zA-Z0-9._-]+$/.test(form.username.trim())) e.username = 'Use letters, numbers, dot, dash or underscore only';
      const badPassword = passwordProblem(form.password);
      if (badPassword) e.password = badPassword;
      if (form.password !== form.confirm) e.confirm = 'Passwords do not match';
    }
    return e;
  };

  const save = async () => {
    setError('');
    const problems = validate();
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setBusy(true);
    setErrors({});
    const body = { name: form.name, email: form.email, phone: form.phone, role_id: form.role_id, use_reporting_db: form.use_reporting_db };
    try {
      if (isNew) {
        await api.post('/users', { ...body, username: form.username, password: form.password });
        notify(`User ${form.username} created`);
      } else {
        await api.put(`/users/${user.id}`, { ...body, is_active: form.is_active });
        notify('User updated');
      }
      onSaved();
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const field = (name, label, props = {}) => (
    <TextField label={label} value={form[name]} onChange={set(name)} onBlur={() => live.blur(name, form[name])} {...props} error={!!errors[name]} helperText={errors[name] || props.helperText} />
  );

  return (
    <Dialog open onClose={requestClose} maxWidth="sm" fullWidth>
      <DialogTitle>{isNew ? 'Add user' : `Edit ${user.name}`}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <FormSection title="Personal details">
          <Grid size={{ xs: 12 }}>{field('name', 'Full name', { required: true, autoFocus: true })}</Grid>
          <Grid size={{ xs: 12, sm: 6 }}>{field('phone', 'Phone', { type: 'tel', helperText: PHONE_HINT, slotProps: { htmlInput: { maxLength: 20, inputMode: 'tel' } } })}</Grid>
          <Grid size={{ xs: 12, sm: 6 }}>{field('email', 'Email')}</Grid>
        </FormSection>
        <FormSection title="Login & access">
          <Grid size={{ xs: 12, sm: 6 }}>{field('username', 'Username', { required: true, disabled: !isNew })}</Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            {field('role_id', 'Role', {
              select: true,
              required: true,
              disabled: isSelf,
              helperText: isSelf ? 'You cannot change your own role' : undefined,
              children: selectableRoles.map((r) => <MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>),
            })}
          </Grid>
          {!isNew && (
            <Grid size={{ xs: 12, sm: 6 }}>
              <FormControlLabel
                control={<Switch checked={form.is_active} disabled={isSelf} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />}
                label={form.is_active ? 'Active' : 'Disabled'}
              />
            </Grid>
          )}
          {me.is_super_admin && (
            <Grid size={{ xs: 12 }}>
              <FormControlLabel
                control={(
                  <Switch
                    checked={form.use_reporting_db}
                    disabled={isSelf}
                    onChange={(e) => setForm({ ...form, use_reporting_db: e.target.checked })}
                  />
                )}
                label="Works in reporting database"
              />
              <Typography variant="caption" color="text.secondary" component="div">
                {isSelf
                  ? 'You cannot move your own account to the reporting database.'
                  : 'When this user logs in they work on the reporting copy (filled at day end). Their edits and deletes never change the real data.'}
              </Typography>
            </Grid>
          )}
          {isNew && (
            <>
              <Grid size={{ xs: 12, sm: 6 }}>
                {field('password', 'Password', { type: 'password', required: true, autoComplete: 'new-password', helperText: `${PASSWORD_HINT}. They change it at first login.` })}
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                {field('confirm', 'Confirm password', { type: 'password', required: true, autoComplete: 'new-password' })}
              </Grid>
            </>
          )}
        </FormSection>
      </DialogContent>
      <DialogActions>
        <Button onClick={requestClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>Save</Button>
      </DialogActions>
      {discardGuard}
    </Dialog>
  );
}
