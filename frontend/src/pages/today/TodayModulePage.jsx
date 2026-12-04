import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Box, Button, Card, Checkbox, Chip, IconButton, LinearProgress, Table, TableBody, TableCell, TableContainer,
  TableFooter, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import RefreshIcon from '@mui/icons-material/Refresh';
import UploadIcon from '@mui/icons-material/CloudUploadOutlined';
import RemoveIcon from '@mui/icons-material/CloudOffOutlined';
import api, { errorMessage, reportingPost, reportingUnpost } from '../../api/client';
import PageHeader from '../../components/PageHeader';
import ConfirmDialog from '../../components/ConfirmDialog';
import { useNotify } from '../../components/Notify';
import { formatDate, formatMoney, formatTime } from '../../utils/format';
import { ink } from '../../theme';
import { MODULE_UI, STATUS_COLORS, valueLabel } from './todayModules';

const linkedText = (linked) => linked.map((l) => `${l.count} ${l.module}`).join(', ');

// All transactions of one module on the day. An Admin can tick rows and post them to the reporting database.
export default function TodayModulePage() {
  const { key } = useParams();
  const notify = useNotify();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const pickedDate = params.get('date') || undefined;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [confirm, setConfirm] = useState(null); // 'post' | 'unpost'
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api.get(`/today/${key}`, { params: { date: pickedDate } })
      .then((res) => { setData(res.data); setSelected(new Set()); })
      .catch((err) => notify(errorMessage(err), 'error'))
      .finally(() => setLoading(false));
  }, [key, pickedDate, notify]);

  useEffect(load, [load]);

  const ui = MODULE_UI[key] || {};
  const back = () => navigate(`/today${pickedDate ? `?date=${pickedDate}` : ''}`);
  const rows = useMemo(() => data?.rows || [], [data]);
  const canPost = !!data?.can_post;
  const postedCount = rows.filter((r) => r.posted).length;

  const chosen = rows.filter((r) => selected.has(r.id));
  const toPost = chosen.filter((r) => !r.posted).map((r) => r.id);
  const toUnpost = chosen.filter((r) => r.posted).map((r) => r.id);

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allTicked = rows.length > 0 && selected.size === rows.length;
  const toggleAll = () => setSelected(allTicked ? new Set() : new Set(rows.map((r) => r.id)));

  const run = async () => {
    const posting = confirm === 'post';
    setBusy(true);
    try {
      const res = await (posting ? reportingPost(key, toPost) : reportingUnpost(key, toUnpost));
      const { linked, sync } = res.data;
      const n = posting ? toPost.length : toUnpost.length;
      let msg = `${n} transaction${n === 1 ? '' : 's'} ${posting ? 'posted to' : 'removed from'} reporting`;
      if (linked.length) msg += `, with linked ${linkedText(linked)}`;
      notify(msg, 'success');
      if (!sync.ok) notify(`Reporting copy had problems: ${sync.errors.join('; ')}`, 'warning');
      setConfirm(null);
      load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const columns = 7 + (canPost ? 2 : 0);

  return (
    <Box>
      <PageHeader
        title={data?.module.label || 'Transactions'}
        subtitle={data
          ? `${formatDate(data.date)} · ${data.module.count} ${data.module.count === 1 ? 'entry' : 'entries'}${canPost ? ` · ${postedCount} posted to reporting` : ''}`
          : ' '}
        actions={(
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <Button startIcon={<ArrowBackIcon />} onClick={back}>All modules</Button>
            <Tooltip title="Refresh">
              <IconButton onClick={load} aria-label="Refresh"><RefreshIcon /></IconButton>
            </Tooltip>
          </Box>
        )}
      />

      <Card variant="outlined" sx={{ borderRadius: 3 }}>
        {canPost && (
          <Box sx={{ px: 2, py: 1.25, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography variant="body2" color="text.secondary" sx={{ flexGrow: 1 }}>
              {selected.size ? `${selected.size} selected` : 'Tick transactions to post them to the reporting database'}
            </Typography>
            <Button
              variant="contained"
              size="small"
              startIcon={<UploadIcon />}
              disabled={!toPost.length}
              onClick={() => setConfirm('post')}
            >
              Post to reporting{toPost.length ? ` (${toPost.length})` : ''}
            </Button>
            <Button
              variant="outlined"
              size="small"
              color="error"
              startIcon={<RemoveIcon />}
              disabled={!toUnpost.length}
              onClick={() => setConfirm('unpost')}
            >
              Unpost{toUnpost.length ? ` (${toUnpost.length})` : ''}
            </Button>
          </Box>
        )}
        {loading && <LinearProgress />}
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                {canPost && (
                  <TableCell padding="checkbox">
                    <Checkbox
                      size="small"
                      checked={allTicked}
                      indeterminate={selected.size > 0 && !allTicked}
                      onChange={toggleAll}
                      inputProps={{ 'aria-label': 'Select all' }}
                    />
                  </TableCell>
                )}
                <TableCell>Time</TableCell>
                <TableCell>Ref No</TableCell>
                <TableCell>{ui.partyLabel || 'Party'}</TableCell>
                <TableCell>{ui.methodLabel || 'Method'}</TableCell>
                <TableCell>Details</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell>Status</TableCell>
                {canPost && <TableCell>Reporting</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => {
                const to = ui.link?.(r);
                const ticked = selected.has(r.id);
                return (
                  <TableRow
                    key={r.id}
                    hover={!!to}
                    selected={ticked}
                    onClick={to ? () => navigate(to) : undefined}
                    sx={{ cursor: to ? 'pointer' : 'default', opacity: r.cancelled ? 0.5 : 1 }}
                  >
                    {canPost && (
                      <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          size="small"
                          checked={ticked}
                          onChange={() => toggle(r.id)}
                          inputProps={{ 'aria-label': `Select ${r.ref_no}` }}
                        />
                      </TableCell>
                    )}
                    <TableCell>{formatTime(r.time)}</TableCell>
                    <TableCell sx={{ fontWeight: 600, textDecoration: r.cancelled ? 'line-through' : 'none' }}>{r.ref_no}</TableCell>
                    <TableCell>{key === 'cash_entries' ? valueLabel(r.party) : r.party}</TableCell>
                    <TableCell>{valueLabel(r.method)}</TableCell>
                    <TableCell sx={{ color: 'text.secondary', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.note || '—'}
                    </TableCell>
                    <TableCell align="right">{formatMoney(r.amount)}</TableCell>
                    <TableCell>
                      <Chip size="small" variant="outlined" label={valueLabel(r.status)} color={STATUS_COLORS[r.status] || 'default'} />
                    </TableCell>
                    {canPost && (
                      <TableCell>
                        {r.posted
                          ? <Chip size="small" color="primary" label="Posted" />
                          : <Typography variant="caption" color="text.secondary">—</Typography>}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
              {data && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={columns} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    No transactions on this day.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
            {rows.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={canPost ? 6 : 5} sx={{ fontWeight: 600, color: ink }}>
                    Total{data.module.cancelled ? ` (${data.module.cancelled} cancelled not counted)` : ''}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, color: ink }}>{formatMoney(data.module.total)}</TableCell>
                  <TableCell colSpan={canPost ? 2 : 1} />
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </TableContainer>
      </Card>

      <ConfirmDialog
        open={!!confirm}
        busy={busy}
        title={confirm === 'post' ? 'Post to reporting database?' : 'Remove from reporting database?'}
        message={confirm === 'post'
          ? `${toPost.length} transaction(s) will be copied to the reporting database. Linked records (payments of a bill, the bill a receipt paid, exchange old gold...) are posted with them.`
          : `${toUnpost.length} transaction(s) will be removed from the reporting database, with records that depend on them (e.g. the receipts of a bill). Changes made to them there are lost. The real records are not touched.`}
        confirmText={confirm === 'post' ? 'Post' : 'Unpost'}
        color={confirm === 'post' ? 'primary' : 'error'}
        onConfirm={run}
        onClose={() => !busy && setConfirm(null)}
      />
    </Box>
  );
}
