import { unitShort } from '../utils/metal';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Grid, IconButton, Skeleton, Tooltip, Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import PurchaseIcon from '@mui/icons-material/ShoppingBagOutlined';
import WorkshopIcon from '@mui/icons-material/HandymanOutlined';
import CustomerIcon from '@mui/icons-material/GroupOutlined';
import ReportIcon from '@mui/icons-material/AssessmentOutlined';
import PosIcon from '@mui/icons-material/PointOfSaleOutlined';
import api, { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useNotify } from '../components/Notify';
import { formatAmount, formatMoney } from '../utils/format';
import { DeltaChip, OpenButton, Panel, compact, useDash } from './dashboard/dashKit';
import GoldTrendPanel, { RANGES } from './dashboard/GoldTrendPanel';
import RateStrip from './dashboard/RateStrip';
import WeekSalesCard from './dashboard/WeekSalesCard';
import CollectionGaugeCard from './dashboard/CollectionGaugeCard';
import InsightsCard from './dashboard/InsightsCard';

const TILE_COLORS = ['#2EA864', '#C2661C', '#E3B85C', '#8A8274'];

// 20 thin bars, lit up to the score (like a battery meter).
function ScoreMeter({ label, score, hint }) {
  const d = useDash();
  const lit = Math.round((score / 100) * 20);
  return (
    <Tooltip title={hint}>
      <Box sx={{ display: { xs: 'none', sm: 'flex' }, alignItems: 'center', gap: 1.25 }}>
        <Box
          sx={{
            display: 'flex', alignItems: 'center', gap: '3px', px: 1.25, py: 0.75, borderRadius: 999,
            bgcolor: d.tile, border: `1px solid ${d.tileBorder}`,
          }}
        >
          {Array.from({ length: 20 }, (_, i) => (
            <Box key={i} sx={{ width: 2.5, height: 14, borderRadius: 1, bgcolor: i < lit ? '#E3B85C' : (d.dark ? 'rgba(255,255,255,.14)' : 'rgba(30,26,20,.14)') }} />
          ))}
          <Typography sx={{ fontWeight: 700, fontSize: 13, ml: 1 }}>{score}</Typography>
        </Box>
        <Typography sx={{ fontSize: 13, color: d.sub, whiteSpace: 'nowrap' }}>{label}</Typography>
      </Box>
    </Tooltip>
  );
}

function MiniTile({ label, value, note, color, to }) {
  const d = useDash();
  const navigate = useNavigate();
  return (
    <Box
      role={to ? 'link' : undefined}
      tabIndex={to ? 0 : undefined}
      onClick={to ? () => navigate(to) : undefined}
      onKeyDown={to ? (e) => { if (e.key === 'Enter') navigate(to); } : undefined}
      sx={{
        bgcolor: d.tile, border: `1px solid ${d.tileBorder}`, borderRadius: '18px', p: 1.75, minWidth: 0,
        cursor: to ? 'pointer' : 'default', transition: 'transform .15s ease, border-color .15s ease',
        '&:hover': to ? { transform: 'translateY(-2px)', borderColor: d.dark ? 'rgba(255,255,255,.16)' : '#E6DCC6' } : undefined,
        '&:focus-visible': { outline: `2px solid ${d.gold[500]}`, outlineOffset: 2 },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <Box sx={{ width: 3, height: 12, borderRadius: 2, bgcolor: color, flexShrink: 0 }} />
        <Typography noWrap sx={{ fontSize: 12.5, color: d.sub }}>{label}</Typography>
      </Box>
      <Typography noWrap sx={{ fontSize: { xs: 19, md: 22 }, fontWeight: 600, letterSpacing: -0.5, mt: 0.75 }}>{value}</Typography>
      {note && <Typography noWrap sx={{ fontSize: 11.5, color: d.sub, mt: 0.25 }}>{note}</Typography>}
    </Box>
  );
}

export default function DashboardPage() {
  const { can } = useAuth();
  const notify = useNotify();
  const navigate = useNavigate();
  const d = useDash();
  const [data, setData] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [range, setRange] = useState('1M');
  const [karatId, setKaratId] = useState(null);

  useEffect(() => {
    let active = true;
    api
      .get('/dashboard')
      .then((res) => active && setData(res.data))
      .catch((err) => active && notify(errorMessage(err), 'error'));
    return () => { active = false; };
  }, [notify, reloadKey]);

  const prices = useMemo(() => data?.gold_prices?.prices || [], [data]);
  const missingToday = prices.filter((p) => !p.is_today);
  const canGold = Boolean(data?.gold_prices);

  // Default karat = first one with a price.
  useEffect(() => {
    if (!prices.length) return;
    setKaratId((prev) => (prices.some((p) => p.karat_id === prev) ? prev : prices[0].karat_id));
  }, [prices]);

  // One history call for all karats feeds both the hero chart and the rate strip sparklines.
  useEffect(() => {
    if (!canGold) return undefined;
    let active = true;
    setHistoryLoading(true);
    const days = RANGES.find((r) => r.key === range)?.days || 30;
    api.get('/gold-prices/history', { params: { days } })
      .then((res) => active && setHistory(res.data))
      .catch((err) => active && notify(errorMessage(err), 'error'))
      .finally(() => active && setHistoryLoading(false));
    return () => { active = false; };
  }, [canGold, range, reloadKey, notify]);

  const sales = data?.sales;
  const inventory = data?.inventory;
  const purchases = data?.purchases;
  const workshop = data?.workshop;
  const customers = data?.customers;

  // Today vs yesterday from the 7-day series.
  const daily = sales?.daily || [];
  const todayAmt = daily[daily.length - 1]?.amount ?? 0;
  const yesterdayAmt = daily[daily.length - 2]?.amount ?? 0;
  const salesDelta = yesterdayAmt > 0 ? ((todayAmt - yesterdayAmt) / yesterdayAmt) * 100 : null;

  // Credit health: share of money owed to us that is not yet overdue.
  const creditScore = sales && sales.owed_amount > 0
    ? Math.max(0, Math.round(100 - (sales.overdue_amount / sales.owed_amount) * 100))
    : sales ? 100 : null;

  const headline = sales
    ? { label: 'Sales today', value: formatAmount(Math.round(sales.today_amount)), delta: salesDelta, note: salesDelta === null ? `${sales.today_bills} bill(s) so far` : 'vs yesterday' }
    : inventory
      ? { label: 'Stock value', value: formatAmount(Math.round(inventory.value)), delta: null, note: `${formatAmount(inventory.item_count)} items in stock` }
      : null;

  const tiles = [
    sales && { key: 'received', label: 'Received today', value: formatAmount(Math.round(sales.today_paid)), note: `${sales.today_bills} bill(s)`, to: '/sales' },
    sales && { key: 'owed', label: 'Customers owe', value: formatAmount(Math.round(sales.owed_amount)), note: `${sales.owed_bills} bill(s) on credit`, to: can('customers.view') ? '/customers' : '/sales' },
    sales && { key: 'overdue', label: 'Overdue', value: formatAmount(Math.round(sales.overdue_amount)), note: 'Past the due date', to: '/sales' },
    purchases && { key: 'supplier', label: 'Supplier balance', value: formatAmount(Math.round(purchases.pending_amount)), note: `${purchases.pending_count} unpaid purchase(s)`, to: '/purchases' },
    inventory && { key: 'stock', label: 'Items in stock', value: formatAmount(inventory.item_count), note: `${formatAmount(inventory.weight_g)} g`, to: '/items' },
    workshop && { key: 'workshop', label: 'Workshop jobs', value: formatAmount(workshop.active_jobs), note: `${workshop.completed_today} done today`, to: '/craft-jobs' },
  ].filter(Boolean).slice(0, 4);

  // Rate strip: each karat's price + sparkline from the loaded history, then the live 24K market price.
  const rateItems = useMemo(() => {
    const items = prices.map((p) => {
      const spark = history
        .filter((r) => r.karat_id === p.karat_id)
        .sort((a, b) => String(a.effective_at).localeCompare(String(b.effective_at)) || a.id - b.id)
        .map((r) => Number(r.pound_price));
      return {
        key: `k-${p.karat_id}`,
        metal: p.metal,
        badge: p.metal === 'silver' ? p.karat.slice(-3) : String(p.karat).replace(/\s+/g, '').slice(0, 4),
        name: `${p.karat} · ${unitShort(p.metal)}`,
        value: p.pound_price,
        change: p.change_percent ?? null,
        spark,
      };
    });
    const live = data?.live_gold;
    if (live?.status === 'success') {
      items.push({
        key: 'live',
        badge: 'LIVE',
        live: true,
        name: `World 24K · ${live.currency}`,
        value: live.pure_gold_per_pound,
        change: null,
        spark: [],
      });
    }
    return items;
  }, [prices, history, data]);

  const insightLines = [
    inventory && {
      key: 'inv',
      node: <>Stock is worth <b>{formatAmount(Math.round(inventory.value))}</b> across <b>{formatAmount(inventory.item_count)}</b> items ({formatAmount(inventory.weight_g)} g){inventory.with_craftsman ? <>, with <b>{formatAmount(inventory.with_craftsman)}</b> at the craftsman</> : null}.</>,
    },
    workshop && {
      key: 'ws',
      node: <>Workshop has <b>{workshop.active_jobs}</b> active job(s) holding <b>{formatAmount(workshop.issued_weight_g)} g</b>; <b>{workshop.completed_today}</b> finished today.</>,
    },
    purchases && purchases.pending_count > 0 && {
      key: 'pur',
      node: <><b>{formatAmount(purchases.pending_weight_g)} g</b> of purchases still unpaid — <b>{formatMoney(purchases.pending_amount)}</b> due to suppliers.</>,
    },
    customers && {
      key: 'cus',
      node: <><b>{formatAmount(customers.total)}</b> customers on record · opening receivables <b>{compact(customers.opening_balance)}</b>.</>,
    },
    data?.live_gold && data.live_gold.status !== 'success' && {
      key: 'live',
      node: data.live_gold.status === 'not_configured' ? 'Live world gold prices are off — add GOLD_PRICE_URL to backend/.env to switch them on.' : `Live gold price: ${data.live_gold.message}`,
    },
  ].filter(Boolean);

  const insightLinks = [
    can('sales.view') && { to: '/sales', label: 'Sales', icon: <PosIcon fontSize="small" /> },
    inventory && { to: '/items', label: 'Stock items', icon: <InventoryIcon fontSize="small" /> },
    purchases && { to: '/purchases', label: 'Purchases', icon: <PurchaseIcon fontSize="small" /> },
    workshop && { to: '/craft-jobs', label: 'Workshop', icon: <WorkshopIcon fontSize="small" /> },
    customers && { to: '/customers', label: 'Customers', icon: <CustomerIcon fontSize="small" /> },
    can('reports.view') && { to: '/reports', label: 'Reports', icon: <ReportIcon fontSize="small" /> },
  ].filter(Boolean).slice(0, 5);

  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  if (!data) {
    return (
      <Box sx={{ display: 'grid', gap: 2 }}>
        <Skeleton variant="rounded" height={380} sx={{ borderRadius: '28px' }} />
        <Skeleton variant="rounded" height={84} sx={{ borderRadius: '28px' }} />
        <Grid container spacing={2}>
          {[0, 1, 2].map((i) => (
            <Grid key={i} size={{ xs: 12, md: 4 }}><Skeleton variant="rounded" height={300} sx={{ borderRadius: '28px' }} /></Grid>
          ))}
        </Grid>
      </Box>
    );
  }

  const showHeroLeft = headline || tiles.length > 0;

  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      {/* ---------- Hero: business performance ---------- */}
      <Panel>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', mb: 2.5 }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: { xs: 20, md: 22 }, fontWeight: 600, letterSpacing: -0.4 }}>Business performance</Typography>
            <Typography sx={{ fontSize: 12.5, color: d.sub }}>{today}</Typography>
          </Box>
          {creditScore !== null && (
            <ScoreMeter
              label="Credit health"
              score={creditScore}
              hint="Share of customer credit that is not yet overdue"
            />
          )}
          <Box sx={{ flexGrow: 1 }} />
          <Tooltip title="Refresh">
            <IconButton
              aria-label="Refresh dashboard"
              onClick={() => setReloadKey((k) => k + 1)}
              sx={{ width: 40, height: 40, bgcolor: d.tile, border: `1px solid ${d.tileBorder}`, color: d.text }}
            >
              <RefreshIcon sx={{ fontSize: 19 }} />
            </IconButton>
          </Tooltip>
          <OpenButton to={can('reports.view') ? '/reports' : null} label="Open reports" />
        </Box>

        <Grid container spacing={2} sx={{ alignItems: 'stretch' }}>
          {showHeroLeft && (
            <Grid size={{ xs: 12, lg: canGold ? 4 : 12 }} sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              {headline && (
                <Box sx={{ mb: 2.5 }}>
                  <Typography sx={{ fontSize: 13, color: d.sub }}>{headline.label}</Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap', mt: 0.5 }}>
                    <Typography sx={{ fontSize: { xs: 32, md: 40 }, fontWeight: 600, letterSpacing: -1.5, lineHeight: 1.1 }}>
                      {headline.value}
                    </Typography>
                    <DeltaChip value={headline.delta} />
                  </Box>
                  <Typography sx={{ fontSize: 12, color: d.sub, mt: 0.25 }}>{headline.note}</Typography>
                </Box>
              )}
              {tiles.length > 0 && (
                <Box
                  sx={{
                    display: 'grid', gap: 1.25, mt: 'auto',
                    gridTemplateColumns: { xs: '1fr 1fr', sm: canGold ? '1fr 1fr' : 'repeat(4, 1fr)', lg: canGold ? '1fr 1fr' : 'repeat(4, 1fr)' },
                  }}
                >
                  {tiles.map((t, i) => <MiniTile key={t.key} {...t} color={TILE_COLORS[i]} />)}
                </Box>
              )}
            </Grid>
          )}
          {canGold && (
            <Grid size={{ xs: 12, lg: showHeroLeft ? 8 : 12 }} sx={{ minWidth: 0 }}>
              <GoldTrendPanel
                rows={history}
                loading={historyLoading && !history.length}
                prices={prices}
                karatId={karatId}
                onKaratChange={setKaratId}
                range={range}
                onRangeChange={setRange}
              />
            </Grid>
          )}
        </Grid>
      </Panel>

      {missingToday.length > 0 && (
        <Alert
          severity="warning"
          sx={{ borderRadius: '18px' }}
          action={can('gold_prices.update') && <Button color="inherit" size="small" onClick={() => navigate('/gold-prices')}>Update prices</Button>}
        >
          Today's price is not entered yet for {missingToday.map((p) => `${p.karat} ${unitShort(p.metal)}`).join(', ')}.
        </Alert>
      )}

      {/* ---------- Gold rate strip ---------- */}
      <RateStrip items={rateItems} />

      {/* ---------- Bottom row ---------- */}
      <Grid container spacing={2} sx={{ alignItems: 'stretch' }}>
        {sales && (
          <Grid size={{ xs: 12, md: 6, lg: 5 }}>
            <WeekSalesCard daily={daily} />
          </Grid>
        )}
        {sales && (
          <Grid size={{ xs: 12, md: 6, lg: 3.5 }}>
            <CollectionGaugeCard paid={sales.today_paid} amount={sales.today_amount} bills={sales.today_bills} />
          </Grid>
        )}
        {(insightLines.length > 0 || insightLinks.length > 0) && (
          <Grid size={{ xs: 12, lg: sales ? 3.5 : 12 }}>
            <InsightsCard lines={insightLines} links={insightLinks} />
          </Grid>
        )}
      </Grid>
    </Box>
  );
}
