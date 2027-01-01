import { Box, Typography } from '@mui/material';
import { formatAmount } from '../../utils/format';
import { OpenButton, Panel, useDash } from './dashKit';

// Tiny trend line with a glowing end dot.
function Sparkline({ values, color }) {
  if (values.length < 2) return <Box sx={{ width: 76, height: 32 }} />;
  const w = 76;
  const h = 32;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (w - 6) + 1, h - 5 - ((v - min) / span) * (h - 10)]);
  const last = pts[pts.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden style={{ flexShrink: 0, overflow: 'visible' }}>
      <polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r={6} fill={color} opacity={0.25} />
      <circle cx={last[0]} cy={last[1]} r={3} fill={color} />
    </svg>
  );
}

// "Watchlist" row: every karat's current pound price with its recent trend.
export default function RateStrip({ items }) {
  const d = useDash();
  if (!items.length) return null;
  return (
    <Panel sx={{ display: 'flex', alignItems: 'center', gap: 2, py: { xs: 1.5, md: 1.75 } }}>
      <Typography sx={{ fontSize: 13.5, color: d.sub, fontWeight: 500, flexShrink: 0, width: { md: 96 }, display: { xs: 'none', md: 'block' } }}>
        Metal rates
      </Typography>
      <Box
        sx={{
          display: 'flex', flexGrow: 1, minWidth: 0, overflowX: 'auto', gap: 0,
          scrollSnapType: 'x mandatory', '&::-webkit-scrollbar': { height: 6 },
        }}
      >
        {items.map((item, i) => {
          const up = (item.change ?? 0) >= 0;
          const color = item.change === null || item.change === undefined ? d.sub : up ? d.up : d.down;
          return (
            <Box
              key={item.key}
              sx={{
                flex: '1 0 230px', display: 'flex', alignItems: 'center', gap: 1.5, px: 2, py: 0.5, scrollSnapAlign: 'start',
                borderLeft: item.metal === 'silver' && items[i - 1]?.metal === 'gold' ? `3px solid ${d.panelBorder}` : i === 0 ? 'none' : `1px solid ${d.panelBorder}`,
              }}
            >
              <Box
                sx={{
                  width: 46, height: 46, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
                  fontWeight: 700, fontSize: 13, letterSpacing: -0.3,
                  color: item.live ? '#fff' : '#5A380B',
                  background: item.metal === 'silver' ? '#DDE3EC' : item.live ? d.accent : 'linear-gradient(145deg, #FBE7B0, #E3B85C)',
                  boxShadow: d.dark ? '0 0 0 3px rgba(255,255,255,.05)' : '0 0 0 3px #fff',
                }}
              >
                {item.badge}
              </Box>
              <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                <Typography sx={{ fontSize: 12.5, color: d.sub, whiteSpace: 'nowrap' }}>{item.name}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, flexWrap: 'wrap' }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 16 }}>{item.value !== null ? formatAmount(item.value) : '—'}</Typography>
                  {item.change !== null && item.change !== undefined && (
                    <Typography sx={{ fontSize: 12, fontWeight: 600, color }}>
                      {up ? '+' : ''}{Number(item.change).toFixed(2)}%
                    </Typography>
                  )}
                </Box>
              </Box>
              <Sparkline values={item.spark || []} color={color} />
            </Box>
          );
        })}
      </Box>
      <OpenButton to="/gold-prices" label="All prices" />
    </Panel>
  );
}
