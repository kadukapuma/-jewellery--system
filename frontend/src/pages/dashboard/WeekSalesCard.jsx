import { useState } from 'react';
import { Box, Typography } from '@mui/material';
import { formatAmount } from '../../utils/format';
import { OpenButton, Panel, PanelTitle, compact, useDash } from './dashKit';

const H = 170;

// Last 7 days of sales as tall rounded blocks on striped tracks.
// Today is the gold accent, the best day is bright yellow, the rest are neutral.
export default function WeekSalesCard({ daily }) {
  const d = useDash();
  const [hover, setHover] = useState(null);
  const max = Math.max(...daily.map((x) => x.amount), 1);
  const best = daily.reduce((b, x, i) => (x.amount > (daily[b]?.amount ?? -1) ? i : b), 0);
  const total = daily.reduce((s, x) => s + x.amount, 0);
  const bills = daily.reduce((s, x) => s + x.bills, 0);

  const fill = (i) => {
    if (i === daily.length - 1) return { bg: d.accent, fg: '#fff' };
    if (i === best && daily[i].amount > 0) return { bg: '#F2C14E', fg: '#3B2A06' };
    return d.dark ? { bg: '#EDE6DA', fg: '#1E1A14' } : { bg: '#1E1A14', fg: '#fff' };
  };

  return (
    <Panel sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
        <PanelTitle sx={{ flexGrow: 1 }}>Sales · last 7 days</PanelTitle>
        <OpenButton to="/reports" label="Open reports" />
      </Box>
      <Typography sx={{ fontSize: 12.5, color: d.sub, mb: 2 }}>
        {formatAmount(Math.round(total))} from {bills} bill(s)
      </Typography>
      <Box sx={{ display: 'flex', gap: { xs: 0.75, sm: 1 }, flexGrow: 1, alignItems: 'stretch' }}>
        {daily.map((day, i) => {
          const pct = day.amount / max;
          const f = fill(i);
          const label = new Date(`${day.day}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
          return (
            <Box
              key={day.day}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}
            >
              <Box
                title={`${label}: ${formatAmount(Math.round(day.amount))} · ${day.bills} bill(s)`}
                sx={{
                  position: 'relative', height: H, borderRadius: '12px', backgroundImage: d.hatch,
                  bgcolor: d.dark ? 'rgba(255,255,255,.02)' : 'rgba(30,26,20,.02)', overflow: 'hidden',
                  outline: hover === i ? `2px solid ${d.dark ? 'rgba(255,255,255,.25)' : 'rgba(30,26,20,.2)'}` : 'none',
                }}
              >
                {day.amount > 0 && (
                  <Box
                    sx={{
                      position: 'absolute', left: 0, right: 0, bottom: 0, height: `${Math.max(14, pct * 100)}%`,
                      background: f.bg, color: f.fg, borderRadius: '12px', p: 0.75,
                      transition: 'height .4s cubic-bezier(.4,0,.2,1)',
                    }}
                  >
                    {pct * H >= 26 && (
                      <Typography sx={{ fontSize: 11, fontWeight: 700, lineHeight: 1.2 }}>{compact(day.amount)}</Typography>
                    )}
                  </Box>
                )}
              </Box>
              <Typography
                sx={{
                  fontSize: 11.5, textAlign: 'center', mt: 0.75,
                  color: i === daily.length - 1 ? d.text : d.sub, fontWeight: i === daily.length - 1 ? 700 : 500,
                }}
              >
                {i === daily.length - 1 ? 'Today' : label}
              </Typography>
            </Box>
          );
        })}
      </Box>
    </Panel>
  );
}
