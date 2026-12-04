import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Box, Button, Grid, IconButton, Skeleton, TextField, Tooltip, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import api, { errorMessage } from '../../api/client';
import PageHeader from '../../components/PageHeader';
import StatCard from '../../components/StatCard';
import { useNotify } from '../../components/Notify';
import { formatAmount, formatDate } from '../../utils/format';

const TONES = ['gold', 'light', 'gray'];

// Dashboard-style tiles, one per module. Clicking a tile opens that module's transactions.
export default function TodayTransactionsPage() {
  const notify = useNotify();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // No date in the URL = today, as the server's clock sees it.
  const pickedDate = params.get('date') || undefined;

  const [data, setData] = useState(null);
  const [serverToday, setServerToday] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api.get('/today', { params: { date: pickedDate } })
      .then((res) => {
        setData(res.data);
        if (!pickedDate) setServerToday(res.data.date);
      })
      .catch((err) => notify(errorMessage(err), 'error'))
      .finally(() => setLoading(false));
  }, [pickedDate, notify]);

  useEffect(load, [load]);

  const setDate = (value) => {
    const next = new URLSearchParams(params);
    if (value && value !== serverToday) next.set('date', value); else next.delete('date');
    setParams(next, { replace: true });
  };

  const date = pickedDate || data?.date;
  const isToday = !pickedDate || pickedDate === serverToday;
  const open = (key) => navigate(`/today/${key}${pickedDate ? `?date=${pickedDate}` : ''}`);
  const modules = data?.modules || [];
  const grandCount = modules.reduce((s, m) => s + m.count, 0);

  return (
    <Box>
      <PageHeader
        title={isToday ? "Today's Transactions" : 'Transactions'}
        subtitle={date ? `${formatDate(date)} · ${grandCount} ${grandCount === 1 ? 'entry' : 'entries'} · click a module to see its transactions` : ' '}
        actions={(
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <TextField
              type="date"
              size="small"
              label="Date"
              value={date || ''}
              onChange={(e) => setDate(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            {!isToday && <Button onClick={() => setDate(null)}>Today</Button>}
            <Tooltip title="Refresh">
              <IconButton onClick={load} aria-label="Refresh"><RefreshIcon /></IconButton>
            </Tooltip>
          </Box>
        )}
      />

      <Grid container spacing={2.5} sx={{ alignItems: 'stretch' }}>
        {loading && !data && Array.from({ length: 8 }, (_, i) => (
          <Grid key={i} size={{ xs: 12, sm: 6, md: 4, xl: 3 }}>
            <Skeleton variant="rounded" height={140} sx={{ borderRadius: '28px' }} />
          </Grid>
        ))}
        {modules.map((m, i) => (
          <Grid key={m.key} size={{ xs: 12, sm: 6, md: 4, xl: 3 }}>
            <StatCard
              tone={TONES[i % TONES.length]}
              label={m.label}
              note={`${m.count} ${m.count === 1 ? 'entry' : 'entries'}${m.cancelled ? ` · ${m.cancelled} cancelled` : ''}`}
              value={formatAmount(m.total)}
              onClick={() => open(m.key)}
            />
          </Grid>
        ))}
      </Grid>

      {data && modules.length === 0 && (
        <Typography color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>Nothing to show.</Typography>
      )}
    </Box>
  );
}
