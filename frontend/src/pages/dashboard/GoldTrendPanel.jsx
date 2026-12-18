import { unitShort } from '../../utils/metal';
import { useMemo, useRef, useState } from 'react';
import { Box, ButtonBase, Skeleton, Typography } from '@mui/material';
import { formatAmount, formatDateTime, formatMoney } from '../../utils/format';
import { DeltaChip, OpenButton, compact, useDash } from './dashKit';

export const RANGES = [
  { key: '7D', days: 7 },
  { key: '1M', days: 30 },
  { key: '3M', days: 90 },
  { key: '1Y', days: 365 },
];

const H = 230;
const W = 1000;
const PAD = { top: 18, bottom: 6 };

const toTime = (value) => new Date(String(value).replace(' ', 'T')).getTime();

function shortDate(t, days) {
  const opts = days > 90 ? { month: 'short' } : { day: 'numeric', month: 'short' };
  return new Date(t).toLocaleDateString(undefined, opts);
}

// Price history for the selected grade in its original unit.
// Step line (a price holds until the next update) on a striped fill, hover card like a ticker.
export default function GoldTrendPanel({ rows, loading, prices, karatId, onKaratChange, range, onRangeChange }) {
  const d = useDash();
  const boxRef = useRef(null);
  const [hover, setHover] = useState(null);
  const current = prices.find((p) => p.karat_id === karatId);
  const days = RANGES.find((r) => r.key === range)?.days || 30;

  const points = useMemo(
    () => rows
      .filter((r) => r.karat_id === karatId && r.pound_price !== null)
      .map((r) => ({ ...r, t: toTime(r.effective_at), v: Number(r.pound_price) }))
      .sort((a, b) => a.t - b.t || a.id - b.id),
    [rows, karatId],
  );

  const enough = points.length >= 2;
  const first = points[0];
  const latest = points[points.length - 1];
  const headline = current?.pound_price ?? latest?.v ?? null;
  const rangeChange = enough && first.v ? ((latest.v - first.v) / first.v) * 100 : null;

  let chart = null;
  if (enough) {
    const values = points.map((p) => p.v);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || max * 0.01 || 1;
    const yMin = min - span * 0.35;
    const yMax = max + span * 0.2;
    const t0 = points[0].t;
    const t1 = Math.max(latest.t, Date.now());
    const x = (t) => ((t - t0) / (t1 - t0 || 1)) * W;
    const y = (v) => PAD.top + (1 - (v - yMin) / (yMax - yMin)) * (H - PAD.top - PAD.bottom);

    let line = `M 0 ${y(points[0].v)}`;
    for (let i = 1; i < points.length; i++) line += ` H ${x(points[i].t)} V ${y(points[i].v)}`;
    line += ` H ${W}`;
    const area = `${line} V ${H} H 0 Z`;
    const ticks = Array.from({ length: 6 }, (_, i) => t0 + ((t1 - t0) * i) / 5);
    const gridValues = [yMax - (yMax - yMin) * 0.15, yMin + (yMax - yMin) * 0.45];

    chart = { x, y, t0, t1, line, area, ticks, gridValues, min, max };
  }

  const onMove = (e) => {
    if (!chart) return;
    const rect = boxRef.current.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const t = chart.t0 + frac * (chart.t1 - chart.t0);
    let point = points[0];
    for (const p of points) if (p.t <= t) point = p;
    setHover({ point, px: frac * 100 });
  };

  const hoverChange = hover && first?.v ? ((hover.point.v - first.v) / first.v) * 100 : null;

  return (
    <Box
      sx={{
        background: d.accent, color: '#fff', borderRadius: '24px', p: { xs: 2, md: 2.5 }, height: '100%',
        display: 'flex', flexDirection: 'column', minWidth: 0, position: 'relative', overflow: 'hidden',
        boxShadow: d.dark ? '0 18px 40px -18px rgba(0,0,0,.8)' : '0 18px 40px -20px rgba(110,68,14,.6)',
      }}
    >
      {/* Header: karat picker + range tabs */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, flexWrap: 'wrap' }}>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 13, opacity: 0.9 }}>
            Price trend · {current?.karat || 'Gold'} {unitShort(current?.metal)}
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mt: 0.5, flexWrap: 'wrap' }}>
            <Typography sx={{ fontSize: { xs: 30, md: 36 }, fontWeight: 600, letterSpacing: -1, lineHeight: 1.1 }}>
              {headline !== null ? formatAmount(headline) : '—'}
            </Typography>
            <DeltaChip value={rangeChange ?? current?.change_percent ?? null} onAccent />
          </Box>
          {current?.metal !== 'silver' && current?.gram_price !== undefined && current?.gram_price !== null && (
            <Typography sx={{ fontSize: 12.5, opacity: 0.85, mt: 0.25 }}>1 gram {formatMoney(current.gram_price)}</Typography>
          )}
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            {RANGES.map((r) => (
              <ButtonBase
                key={r.key}
                onClick={() => onRangeChange(r.key)}
                aria-pressed={range === r.key}
                sx={{
                  px: 1, py: 0.5, fontSize: 12.5, fontWeight: 600, borderRadius: '8px', color: '#fff',
                  opacity: range === r.key ? 1 : 0.7,
                  borderBottom: `2px solid ${range === r.key ? '#fff' : 'transparent'}`,
                  '&:hover': { opacity: 1 },
                }}
              >
                {r.key}
              </ButtonBase>
            ))}
            <OpenButton to="/gold-prices" label="Open prices" onDark sx={{ ml: 0.5, width: 34, height: 34 }} />
          </Box>
          {prices.length > 1 && (
            <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {prices.map((p) => (
                <ButtonBase
                  key={p.karat_id}
                  onClick={() => onKaratChange(p.karat_id)}
                  aria-pressed={p.karat_id === karatId}
                  sx={{
                    px: 1.25, py: 0.25, borderRadius: 999, fontSize: 12, fontWeight: 600,
                    bgcolor: p.karat_id === karatId ? '#fff' : 'rgba(255,255,255,.12)',
                    color: p.karat_id === karatId ? '#5A380B' : '#fff',
                  }}
                >
                  {p.karat}
                </ButtonBase>
              ))}
            </Box>
          )}
        </Box>
      </Box>

      {/* Chart */}
      <Box sx={{ flexGrow: 1, minHeight: H, mt: 2, position: 'relative' }}>
        {loading && <Skeleton variant="rounded" height={H} sx={{ bgcolor: 'rgba(255,255,255,.12)', borderRadius: '16px' }} />}
        {!loading && !chart && (
          <Box sx={{ height: H, display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.08)', borderRadius: '16px', textAlign: 'center', px: 2 }}>
            <Typography variant="body2" sx={{ opacity: 0.9 }}>
              {points.length ? 'Only one price in this period — pick a longer range to see the trend.' : 'No prices entered in this period.'}
            </Typography>
          </Box>
        )}
        {!loading && chart && (
          <Box
            ref={boxRef}
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
            role="img"
            aria-label={`${current?.karat || 'Gold'} ${unitShort(current?.metal)} over ${range}: low ${formatAmount(chart.min)}, high ${formatAmount(chart.max)}, latest ${formatAmount(latest.v)}`}
            sx={{ position: 'relative', height: H, cursor: 'crosshair' }}
          >
            {/* y labels */}
            {chart.gridValues.map((v) => (
              <Typography key={v} sx={{ position: 'absolute', left: 0, top: chart.y(v) - 18, fontSize: 11, opacity: 0.75 }}>
                {compact(v)} {unitShort(current?.metal)}
              </Typography>
            ))}
            <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ display: 'block' }}>
              <defs>
                <pattern id="gold-stripes" width="6" height="10" patternUnits="userSpaceOnUse">
                  <rect width="1.5" height="10" fill="rgba(255,255,255,.22)" />
                </pattern>
                <linearGradient id="gold-fade" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#fff" stopOpacity=".22" />
                  <stop offset="1" stopColor="#fff" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="gold-band" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#fff" stopOpacity="0" />
                  <stop offset=".5" stopColor="#fff" stopOpacity=".35" />
                  <stop offset="1" stopColor="#fff" stopOpacity=".05" />
                </linearGradient>
              </defs>
              {chart.gridValues.map((v) => (
                <line key={v} x1={0} x2={W} y1={chart.y(v)} y2={chart.y(v)} stroke="rgba(255,255,255,.2)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              ))}
              <path d={chart.area} fill="url(#gold-fade)" />
              <path d={chart.area} fill="url(#gold-stripes)" />
              {hover && (
                <rect x={(hover.px / 100) * W - 9} y={0} width={18} height={H} fill="url(#gold-band)" />
              )}
              <path d={chart.line} fill="none" stroke={d.accentLine} strokeWidth={2.25} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
            {/* End-point dot (HTML so it stays round when the svg stretches) */}
            {[hover ? { px: hover.px, v: hover.point.v } : { px: 100, v: latest.v }].map((pt) => (
              <Box
                key="dot"
                sx={{
                  position: 'absolute', width: 12, height: 12, borderRadius: '50%', bgcolor: '#fff',
                  boxShadow: `0 0 0 4px rgba(255,224,138,.35)`, pointerEvents: 'none',
                  left: `calc(${pt.px}% - 6px)`, top: chart.y(pt.v) - 6,
                }}
              />
            ))}
            {hover && (
              <Box
                sx={{
                  position: 'absolute', top: 8, pointerEvents: 'none', zIndex: 1,
                  left: `${hover.px}%`, transform: hover.px > 60 ? 'translateX(calc(-100% - 16px))' : 'translateX(16px)',
                  bgcolor: '#14100E', color: '#fff', borderRadius: '14px', p: 1.25, minWidth: 170,
                  boxShadow: '0 12px 28px rgba(0,0,0,.35)',
                }}
              >
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, fontSize: 12 }}>
                  <Box sx={{ opacity: 0.7 }}>From</Box>
                  <Box sx={{ fontWeight: 600 }}>{formatAmount(first.v)}</Box>
                </Box>
                <Box sx={{ my: 0.75, textAlign: 'center', bgcolor: 'rgba(255,255,255,.1)', borderRadius: 999, fontSize: 12, fontWeight: 700, py: 0.25 }}>
                  {hoverChange >= 0 ? '+' : ''}{hoverChange.toFixed(2)}%
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, fontSize: 12 }}>
                  <Box sx={{ opacity: 0.7 }}>{formatDateTime(hover.point.effective_at)}</Box>
                  <Box sx={{ fontWeight: 700 }}>{formatAmount(hover.point.v)} {unitShort(current?.metal)}</Box>
                </Box>
              </Box>
            )}
          </Box>
        )}
      </Box>
      {!loading && chart && (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 1 }}>
          {chart.ticks.map((t, i) => (
            <Typography key={t} sx={{ fontSize: 11, opacity: 0.8, display: { xs: i % 2 ? 'none' : 'block', sm: 'block' } }}>
              {i === chart.ticks.length - 1 ? 'Now' : shortDate(t, days)}
            </Typography>
          ))}
        </Box>
      )}
    </Box>
  );
}
