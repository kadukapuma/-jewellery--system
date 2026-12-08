import { Box, Typography } from '@mui/material';
import { formatAmount } from '../../utils/format';
import { OpenButton, Panel, PanelTitle, useDash } from './dashKit';

const R = 80;
const CX = 100;
const CY = 100;

// Point on the semicircle for a 0..1 fraction (left → right over the top).
const pointAt = (f) => {
  const a = Math.PI * (1 - f);
  return [CX + R * Math.cos(a), CY - R * Math.sin(a)];
};

// How much of today's billed amount has been received, as a half-circle gauge.
export default function CollectionGaugeCard({ paid, amount, bills }) {
  const d = useDash();
  const hasSales = amount > 0;
  const pct = hasSales ? Math.min(100, Math.round((paid / amount) * 100)) : 0;
  const f = pct / 100;
  const [sx, sy] = pointAt(0);
  const [ex, ey] = pointAt(1);
  const [vx, vy] = pointAt(Math.max(f, 0.001));
  const green = d.dark ? '#5FD08A' : '#2EA864';
  const track = d.dark ? 'rgba(255,255,255,.08)' : 'rgba(30,26,20,.08)';

  return (
    <Panel sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <PanelTitle sx={{ flexGrow: 1 }}>Collected today</PanelTitle>
        <OpenButton to="/sales" label="Open sales" />
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, mt: 1 }}>
        <Typography sx={{ fontSize: 40, fontWeight: 600, letterSpacing: -1.5, lineHeight: 1 }}>{hasSales ? pct : '—'}</Typography>
        <Typography sx={{ fontSize: 18, color: d.sub }}>{hasSales ? '%' : ''}</Typography>
      </Box>
      <Typography sx={{ fontSize: 12.5, color: d.sub, mt: 0.5 }}>
        {hasSales ? `${formatAmount(Math.round(paid))} of ${formatAmount(Math.round(amount))} received` : 'No sales billed yet today'}
      </Typography>
      <Box sx={{ flexGrow: 1, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', mt: 1 }}>
        <Box sx={{ position: 'relative', width: '100%', maxWidth: 260 }}>
          <svg viewBox="0 0 200 112" width="100%" role="img" aria-label={hasSales ? `${pct}% of today's sales collected` : 'No sales today'}>
            <defs>
              <pattern id="gauge-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="2" height="6" fill={track} />
              </pattern>
            </defs>
            <path d={`M ${sx} ${sy} A ${R} ${R} 0 0 1 ${ex} ${ey}`} fill="none" stroke="url(#gauge-hatch)" strokeWidth={26} />
            <path d={`M ${sx} ${sy} A ${R} ${R} 0 0 1 ${ex} ${ey}`} fill="none" stroke={track} strokeWidth={26} />
            {hasSales && pct > 0 && (
              <path d={`M ${sx} ${sy} A ${R} ${R} 0 0 1 ${vx} ${vy}`} fill="none" stroke={green} strokeWidth={18} strokeLinecap="round" />
            )}
            {hasSales && (
              <>
                <circle cx={vx} cy={vy} r={11} fill="#fff" stroke={green} strokeWidth={4} />
                <line x1={vx} y1={vy + 12} x2={vx} y2={Math.min(112, vy + 40)} stroke={green} strokeWidth={1.5} strokeDasharray="2 3" opacity={0.7} />
              </>
            )}
          </svg>
          <Typography sx={{ position: 'absolute', left: 0, right: 0, bottom: 4, textAlign: 'center', fontSize: 12, color: d.sub }}>
            {bills} bill(s) today
          </Typography>
        </Box>
      </Box>
    </Panel>
  );
}
