import { useNavigate } from 'react-router-dom';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import { Panel, useDash } from './dashKit';

// Short written summaries plus a row of round shortcuts (like the publisher logos in a news card).
export default function InsightsCard({ lines, links }) {
  const d = useDash();
  const navigate = useNavigate();
  return (
    <Panel sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: d.insight, borderColor: d.dark ? 'rgba(255,255,255,.08)' : '#EADFC4' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <AutoAwesomeIcon sx={{ fontSize: 18, color: d.dark ? d.gold[300] : d.gold[700] }} />
        <Typography sx={{ fontWeight: 600, fontSize: 15, flexGrow: 1 }}>Business insights</Typography>
      </Box>
      <Box sx={{ mt: 2, display: 'grid', gap: 1.25, flexGrow: 1, alignContent: 'start' }}>
        {lines.length === 0 && (
          <Typography sx={{ fontSize: 13.5, color: d.sub }}>Nothing to report yet.</Typography>
        )}
        {lines.map((line) => (
          <Typography key={line.key} sx={{ fontSize: 13.5, lineHeight: 1.55, color: d.sub, '& b': { color: d.text, fontWeight: 700 } }}>
            {line.node}
          </Typography>
        ))}
      </Box>
      {links.length > 0 && (
        <Box
          sx={{
            mt: 2, display: 'flex', gap: 1, p: 0.75, borderRadius: 999, justifyContent: 'space-between',
            bgcolor: d.dark ? 'rgba(0,0,0,.25)' : 'rgba(255,255,255,.7)',
            border: `1px solid ${d.dark ? 'rgba(255,255,255,.06)' : '#EADFC4'}`,
          }}
        >
          {links.map((l, i) => (
            <Tooltip key={l.to} title={l.label}>
              <IconButton
                aria-label={l.label}
                onClick={() => navigate(l.to)}
                sx={{
                  width: 42, height: 42,
                  bgcolor: i === 0 ? '#A36A1C' : (d.dark ? '#14100E' : '#1E1A14'),
                  color: '#fff',
                  border: d.dark ? '1px solid rgba(255,255,255,.12)' : 'none',
                  '&:hover': { bgcolor: i === 0 ? '#8A5715' : '#000' },
                }}
              >
                {l.icon}
              </IconButton>
            </Tooltip>
          ))}
        </Box>
      )}
    </Panel>
  );
}
