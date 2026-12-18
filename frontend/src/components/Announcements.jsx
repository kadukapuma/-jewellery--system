import { useEffect, useRef } from 'react';
import {
  Alert, Badge, Box, Button, ButtonBase, CircularProgress, Collapse, Grow,
  IconButton, Paper, Tab, Tabs, useMediaQuery,
} from '@mui/material';
import Bell from '@mui/icons-material/NotificationsRounded';
import Campaign from '@mui/icons-material/CampaignRounded';
import Close from '@mui/icons-material/CloseRounded';
import Expand from '@mui/icons-material/ExpandMoreRounded';
import Chat from '@mui/icons-material/ChatBubbleOutlineRounded';
import Done from '@mui/icons-material/DoneAllRounded';

const gradient = 'linear-gradient(125deg, #4338ca, #7c3aed)';
const date = item => new Date(item.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const small = { fontSize: 12, color: '#635e7a' };
const focus = { '&:focus-visible': { outline: '3px solid #818cf8', outlineOffset: -3 } };

export function UpdateBell({ count, onClick }) {
  return (
    <IconButton aria-label={`Open updates, ${count} unread`} onClick={onClick} sx={{
      ...focus, position: 'absolute', top: 3, left: 0, zIndex: 11, width: 36, height: 36,
      background: gradient, color: 'white', boxShadow: '0 4px 16px #5b21b655',
      '@media (prefers-reduced-motion: no-preference)': {
        '& svg': { transformOrigin: '50% 10%', animation: 'beeboRing 6s infinite' },
        '& .MuiBadge-badge': { animation: 'beeboBounce 6s infinite' },
      },
      '@keyframes beeboRing': {
        '3%,9%': { transform: 'rotate(22deg)' }, '6%,12%': { transform: 'rotate(-22deg)' },
        '0%,15%,100%': { transform: 'rotate(0)' },
      },
      '@keyframes beeboBounce': { '6%': { translate: '0 -4px' }, '0%,12%,100%': { translate: '0 0' } },
    }}>
      <Badge badgeContent={count} max={9} sx={{ '& .MuiBadge-badge': {
        background: '#be185d', color: '#fff', border: '2px solid white', fontWeight: 800,
      } }}><Bell fontSize="small" /></Badge>
    </IconButton>
  );
}

export function UpdateBubble({ updates, visible, onRead, onDismiss }) {
  const reduce = useMediaQuery('(prefers-reduced-motion: reduce)');
  const { latest, count, showBubble } = updates;
  if (!latest) return null;
  const preview = latest.message.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 3).join('\n');
  return (
    <Grow in={Boolean(visible && showBubble)} timeout={reduce ? 0 : 220} unmountOnExit>
      <Paper role="region" aria-label="System Update" onKeyDown={e => {
        if (e.key === 'Escape') onDismiss();
      }} sx={{
        position: 'relative', pointerEvents: visible && showBubble ? 'auto' : 'none', mb: 2, width: 'min(338px, calc(100vw - 32px))',
        borderRadius: '20px', transformOrigin: '85% bottom', color: '#211c44',
        boxShadow: '0 14px 45px #312e8130, 0 2px 8px #312e8115',
        '&:after': { content: '""', position: 'absolute', right: 48, bottom: -7, width: 16, height: 16,
          bgcolor: 'white', transform: 'rotate(45deg)' },
      }}>
        <Box sx={{ maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto', borderRadius: 'inherit', bgcolor: 'white' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, background: gradient, color: 'white', px: 2, py: 1, fontWeight: 700 }}>
            <Campaign /> System Update
            <IconButton aria-label="Dismiss update" onClick={onDismiss} size="small" sx={{ ml: 'auto', color: 'inherit' }}><Close fontSize="small" /></IconButton>
          </Box>
          <Box sx={{ p: 2, overflowWrap: 'anywhere' }}>
            <Box aria-live="polite" sx={{ fontSize: 16, fontWeight: 750 }}>{latest.title}</Box>
            <Box sx={{ whiteSpace: 'pre-wrap', fontSize: 14, my: 1, color: '#494562' }}>{preview}</Box>
            <Box sx={{ ...small, display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {date(latest)}
              {count > 1 && <Box sx={{ ml: 'auto', color: '#5b21b6', fontWeight: 700 }}>+{count - 1} more</Box>}
            </Box>
            <Box sx={{ display: 'flex', mt: 2, gap: 1 }}>
              <Button variant="contained" onClick={onRead} sx={{ ...focus, background: gradient, flex: 1, borderRadius: 5 }}>Read Now</Button>
              <Button onClick={onDismiss} sx={{ ...focus, color: '#514999' }}>Later</Button>
            </Box>
          </Box>
        </Box>
      </Paper>
    </Grow>
  );
}

export function DeskTabs({ active, onChange, count }) {
  return (
    <Tabs aria-label="Help desk" value={active} onChange={(_, value) => onChange(value)} variant="fullWidth"
      sx={{ flexShrink: 0, borderBottom: '1px solid #ede9fe', '& .MuiTabs-indicator': { background: gradient },
        '& .MuiTab-root': { minHeight: 46, ...focus }, '& .MuiTab-root.Mui-selected': { color: '#5b21b6' } }}>
      <Tab value="chat" icon={<Chat fontSize="small" />} iconPosition="start" label="Chat" />
      <Tab value="updates" icon={<Bell fontSize="small" />} iconPosition="start"
        label={<Badge badgeContent={count} max={9} sx={{ '& .MuiBadge-badge': { right: -12, bgcolor: '#6d28d9', color: 'white' } }}>Updates</Badge>} />
    </Tabs>
  );
}

export function UpdatesPanel({ updates, focusId }) {
  const { count, items, expanded, collapse, expand, loading, error, refresh, markAll } = updates;
  const reduce = useMediaQuery('(prefers-reduced-motion: reduce)');
  const target = useRef(null);
  useEffect(() => {
    if (focusId) {
      target.current?.focus({ preventScroll: true });
      target.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [focusId]);

  return (
    <Box role="tabpanel" aria-label="Updates" sx={{ flex: 1, overflowY: 'auto', bgcolor: '#f7f7ff', p: 1.5, color: '#28224f' }}>
      {loading && <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress aria-label="Loading updates" size={24} /></Box>}
      {error && <Alert severity="error" action={<Button size="small" onClick={refresh}>Refresh</Button>}>{error}</Alert>}
      {!loading && !error && !items.length && <Box sx={{ textAlign: 'center', py: 5 }}>No system updates yet.</Box>}
      {!!items.length && (
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5, mb: 1.5 }}>
          <Box role="status" sx={{ fontWeight: 700, fontSize: 14 }}>
            {count ? `You have ${count} new update${count === 1 ? '' : 's'}` : "You're all caught up"}
          </Box>
          {!!count && <Button size="small" startIcon={<Done />} onClick={markAll} sx={{ ...focus, ml: 'auto', color: '#5b21b6' }}>Mark All as Read</Button>}
        </Box>
      )}
      {items.map(item => {
        const open = expanded === item.id;
        return (
          <Box key={item.id} sx={{
            mb: 1.25, borderRadius: '16px', overflow: 'hidden', overflowWrap: 'anywhere',
            background: item.is_read ? 'white' : 'linear-gradient(110deg,#ede9fe,#fff)',
            border: '1px solid', borderColor: item.is_read ? '#e5e7eb' : '#c4b5fd',
            boxShadow: '0 3px 10px #312e8109',
          }}>
            <ButtonBase ref={focusId === item.id ? target : null} aria-expanded={open}
              onClick={() => open ? collapse() : expand(item)} sx={{ ...focus, width: '100%', textAlign: 'left', p: 1.75, gap: 1 }}>
              {!item.is_read && <Box component="span" role="img" aria-label="Unread" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: '#7c3aed', flexShrink: 0 }} />}
              <Box component="span" sx={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: item.is_read ? 500 : 750 }}>
                {item.title}
                <Box component="span" sx={{ ...small, display: 'block', mt: 0.5, fontWeight: 400 }}>{date(item)}</Box>
              </Box>
              <Expand sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: reduce ? 'none' : 'transform .2s' }} />
            </ButtonBase>
            <Collapse in={open} timeout={reduce ? 0 : 200} unmountOnExit>
              <Box sx={{ whiteSpace: 'pre-wrap', px: 1.75, pb: 2, fontSize: 14, lineHeight: 1.65 }}>{item.message}</Box>
            </Collapse>
          </Box>
        );
      })}
    </Box>
  );
}
