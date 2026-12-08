import { useNavigate } from 'react-router-dom';
import { Box, IconButton, Typography, useTheme } from '@mui/material';
import NorthEastIcon from '@mui/icons-material/NorthEast';
import { ink, night, stone } from '../theme';

// Light card with a round icon, a title and a black arrow link (like "Sales by Product Category").
export default function SectionCard({ icon, title, to, children, sx }) {
  const navigate = useNavigate();
  const dark = useTheme().palette.mode === 'dark';
  return (
    <Box sx={{ bgcolor: dark ? night.surface : stone[50], border: dark ? `1px solid ${night.line}` : 'none', borderRadius: '28px', p: 1, ...sx }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 1 }}>
        <Box sx={{ width: 44, height: 44, borderRadius: '50%', bgcolor: dark ? night.raised : '#fff', display: 'grid', placeItems: 'center', border: `1px solid ${dark ? night.line : stone[200]}` }}>
          {icon}
        </Box>
        <Typography sx={{ fontWeight: 600, flexGrow: 1 }}>{title}</Typography>
        {to && (
          <IconButton
            aria-label={`Open ${title}`}
            onClick={() => navigate(to)}
            sx={dark ? { bgcolor: night.text, color: ink, width: 44, height: 44, '&:hover': { bgcolor: '#fff' } } : { bgcolor: ink, color: '#fff', width: 44, height: 44, '&:hover': { bgcolor: '#000' } }}
          >
            <NorthEastIcon fontSize="small" />
          </IconButton>
        )}
      </Box>
      <Box sx={{ bgcolor: dark ? night.raised : '#fff', borderRadius: '22px', p: 2, mt: 1 }}>{children}</Box>
    </Box>
  );
}
