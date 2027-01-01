import { useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, IconButton, LinearProgress, Tab, Tabs, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import RefreshIcon from '@mui/icons-material/Refresh';
import api, { errorMessage } from '../../api/client';
import { gold, stone } from '../../theme';
import { formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { freeQty, sellBlock } from '../../utils/stock';

const pageSize = 24;
const between = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 };

export default function PosCatalog({ search, cart, onAdd, onReset }) {
  const [categories, setCategories] = useState([]);
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState({ total: 0, items: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const grid = useRef(null);

  useEffect(() => {
    api.get('/categories').then(({ data }) => setCategories(data)).catch(() => setCategories([]));
  }, [revision]);

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(0); }, search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.get('/items', {
      params: { status: 'in_stock', stock: 'available', page, page_size: pageSize, category_id: category || undefined, search: query || undefined },
      signal: controller.signal,
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (page && !data.items.length) { setPage(0); return; }
      setData(data);
      grid.current?.scrollTo(0, 0);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(errorMessage(err));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [category, query, page, revision]);

  const pending = loading || query !== search.trim();
  const quantities = new Map(cart.map(({ item, qty }) => [item.id, qty]));
  return (
    <>
      <Box sx={{ ...between, px: 1.5, borderBottom: `1px solid ${stone[200]}` }}>
        <Tabs value={category} onChange={(_, id) => { setCategory(id); setPage(0); }}
          variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile aria-label="Item categories"
          sx={{ minWidth: 0, minHeight: 44,
            '& .MuiTab-root': { minWidth: 0, minHeight: 44, px: 1.5, border: 0, borderRadius: 0 },
            '& .MuiTab-root.Mui-selected': { bgcolor: 'transparent', color: gold[800] },
            '& .MuiTabs-indicator': { display: 'block', bgcolor: gold[600], height: 3 },
            '& .MuiTabs-scrollButtons': { width: 25 },
            '& .MuiTabs-scrollButtons.Mui-disabled': { width: 0 }, }}>
          <Tab label="All items" value="" />
          {categories.map((c) => <Tab key={c.id} value={c.id} label={c.name} />)}
        </Tabs>
        <Tooltip title="Refresh stock">
          <IconButton size="small" aria-label="Refresh stock" onClick={() => setRevision((v) => v + 1)}><RefreshIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Box>
      <Box sx={{ height: 3 }}>{pending && <LinearProgress sx={{ height: 3 }} />}</Box>
      <Box ref={grid} aria-busy={pending} sx={{ overflowY: 'auto', flex: 1, minHeight: 0, bgcolor: stone[50], p: 1.5 }}>
        {error ? <Alert severity="error" action={<Button onClick={() => setRevision((v) => v + 1)}>Retry</Button>}>{error}</Alert> :
          !pending && !data.items.length ? (
            <Box sx={{ textAlign: 'center', py: 4 }}>
              <Typography color="text.secondary">No matching items in stock</Typography>
              {(category || query) && <Button onClick={() => { setCategory(''); setPage(0); onReset(); }}>Clear filters</Button>}
            </Box>
          ) : (
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 164px), 1fr))', gap: 1.25 }}>
              {data.items.map((item) => {
                const qty = quantities.get(item.id) || 0;
                const available = freeQty(item);
                const reason = sellBlock(item) || (qty >= available ? 'All available pieces are in the cart' : '');
                return (
                  <Tooltip describeChild key={item.id} title={reason || `Add ${item.name} · ${available} available`} enterDelay={600}>
                    <ButtonBase aria-disabled={!!reason || pending} onClick={() => { if (!reason && !pending) onAdd(item); }}
                      sx={{
                        display: 'flex', flexDirection: 'column', alignItems: 'stretch', textAlign: 'left', p: 1.5,
                        bgcolor: qty ? gold[50] : 'background.paper', borderRadius: '14px', minWidth: 0, overflowWrap: 'anywhere',
                        border: `1px solid ${qty ? gold[500] : stone[200]}`, cursor: reason ? 'default' : 'pointer',
                        opacity: reason && !qty ? 0.65 : 1, '&:hover, &.Mui-focusVisible': { borderColor: gold[600], boxShadow: `0 0 0 1px ${gold[300]}` },
                      }}>
                      <Box component="span" sx={between}>
                        <Typography variant="caption" color="text.secondary">{item.item_code}</Typography>
                        <Typography variant="caption" sx={{ color: gold[800], bgcolor: gold[100], px: 0.75, borderRadius: '5px', fontWeight: 700 }}>{item.karat_name}</Typography>
                      </Box>
                      <Typography component="span" variant="body2" sx={{ fontWeight: 600, mt: 1, flex: 1 }}>{item.name}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ mb: 1 }}>{formatWeight(item.net_weight_g)} · {qty ? `${qty} in cart` : `${available} available`}</Typography>
                      <Box component="span" sx={{ ...between, borderTop: `1px solid ${stone[200]}`, pt: 1, color: gold[800] }}>
                        <Typography component="span" variant="body2" sx={{ fontWeight: 700 }}>{item.price_max_now == null ? 'No price' : formatMoney(item.price_max_now)}</Typography>
                        {(!reason || qty > 0) && <Box component="span" sx={{ display: 'grid', placeItems: 'center', borderRadius: '50%', width: 24, height: 24, flexShrink: 0, bgcolor: qty ? gold[700] : gold[100], color: qty ? '#fff' : gold[800] }}>
                          {reason ? <CheckIcon sx={{ fontSize: 16 }} /> : <AddIcon sx={{ fontSize: 16 }} />}
                        </Box>}
                      </Box>
                    </ButtonBase>
                  </Tooltip>
                );
              })}
            </Box>
          )}
      </Box>
      <Box sx={{ ...between, px: 2, py: 0.75, borderTop: `1px solid ${stone[200]}` }}>
        <Typography variant="caption" color="text.secondary">
          {data.total ? `${page * pageSize + 1}–${page * pageSize + data.items.length} of ${data.total} items` : '0 items'}
        </Typography>
        <Box>
          <IconButton size="small" aria-label="Previous items" disabled={pending || !page} onClick={() => setPage(page - 1)}><ChevronLeftIcon /></IconButton>
          <IconButton size="small" aria-label="Next items" disabled={pending || (page + 1) * pageSize >= data.total} onClick={() => setPage(page + 1)}><ChevronRightIcon /></IconButton>
        </Box>
      </Box>
    </>
  );
}
