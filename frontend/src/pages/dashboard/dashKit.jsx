import { useNavigate } from 'react-router-dom';
import { Box, IconButton, Tooltip, Typography, useTheme } from '@mui/material';
import NorthEastIcon from '@mui/icons-material/NorthEast';
import SouthEastIcon from '@mui/icons-material/SouthEast';
import { gold, ink, night, stone } from '../../theme';

// Colour tokens for the dashboard, one set per mode.
export function useDash() {
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  return {
    dark,
    page: theme.palette.background.default,
    panel: dark ? night.surface : '#F7F5F1',
    panelBorder: dark ? night.line : stone[100],
    tile: dark ? night.raised : '#FFFFFF',
    tileBorder: dark ? 'rgba(255,255,255,.06)' : stone[100],
    text: theme.palette.text.primary,
    sub: theme.palette.text.secondary,
    // Gold "hero" panel (stays the same in both modes; white text passes 4.5:1).
    accent: 'linear-gradient(160deg, #A36A1C 0%, #8A5715 55%, #6E440E 100%)',
    accentLine: '#FFE08A',
    up: dark ? '#6FDB8F' : '#1B7F3B',
    upBg: dark ? 'rgba(111,219,143,.14)' : '#E3F4E8',
    down: dark ? '#FF8A80' : '#B3261E',
    downBg: dark ? 'rgba(255,138,128,.14)' : '#FBE4E2',
    hatch: `repeating-linear-gradient(135deg, ${dark ? 'rgba(255,255,255,.07)' : 'rgba(30,26,20,.07)'} 0 2px, transparent 2px 9px)`,
    insight: dark ? '#2A2320' : gold[100],
    pop: dark ? '#2A2320' : ink, // tooltip background
    gold,
  };
}

export const compact = (value) => (value === null || value === undefined
  ? '—'
  : Number(value).toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 }));

// Rounded panel, the base surface of every dashboard block.
export function Panel({ children, sx }) {
  const d = useDash();
  return (
    <Box
      sx={{
        bgcolor: d.panel, border: `1px solid ${d.panelBorder}`, borderRadius: '28px',
        p: { xs: 2, md: 2.5 }, minWidth: 0, transition: 'background-color .2s ease, border-color .2s ease', ...sx,
      }}
    >
      {children}
    </Box>
  );
}

// Round outlined button that opens a page (the ↗ in each panel corner).
export function OpenButton({ to, label, onDark = false, sx }) {
  const navigate = useNavigate();
  const d = useDash();
  if (!to) return null;
  return (
    <Tooltip title={label}>
      <IconButton
        aria-label={label}
        onClick={() => navigate(to)}
        sx={{
          width: 40, height: 40, flexShrink: 0,
          color: onDark ? '#fff' : d.text,
          border: `1px solid ${onDark ? 'rgba(255,255,255,.35)' : (d.dark ? 'rgba(255,255,255,.14)' : stone[200])}`,
          bgcolor: onDark ? 'rgba(255,255,255,.08)' : d.tile,
          '&:hover': { bgcolor: onDark ? 'rgba(255,255,255,.18)' : (d.dark ? '#2E2622' : stone[50]) },
          ...sx,
        }}
      >
        <NorthEastIcon sx={{ fontSize: 18 }} />
      </IconButton>
    </Tooltip>
  );
}

// Small pill with an arrow and a signed percentage. Arrow + sign carry the meaning.
export function DeltaChip({ value, onAccent = false }) {
  const d = useDash();
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const up = value >= 0;
  const Icon = up ? NorthEastIcon : SouthEastIcon;
  const colors = onAccent
    ? { color: ink, bgcolor: '#fff' }
    : { color: up ? d.up : d.down, bgcolor: up ? d.upBg : d.downBg };
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex', alignItems: 'center', gap: 0.4, px: 1, py: 0.25, borderRadius: 999,
        fontSize: 12.5, fontWeight: 700, lineHeight: 1.6, ...colors,
      }}
    >
      <Icon sx={{ fontSize: 14 }} />
      {up ? '+' : ''}{value.toFixed(1)}%
    </Box>
  );
}

export function PanelTitle({ children, sx }) {
  return <Typography sx={{ fontWeight: 600, fontSize: 15, ...sx }}>{children}</Typography>;
}
