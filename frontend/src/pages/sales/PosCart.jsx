import { useEffect, useRef } from 'react';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutlined';
import TextField from '../../components/TextField';
import { formatMoney } from '../../utils/format';
import { formatWeight } from '../../utils/pricing';
import { freeQty } from '../../utils/stock';
import { gold, stone } from '../../theme';

const numberInput = { inputMode: 'decimal', step: 'any', style: { textAlign: 'right' } };

export default function PosCart({ lines, canEditPrice, setQty, setLineDiscount, setUnitPrice, remove }) {
  const list = useRef(null);
  const lastId = lines.at(-1)?.item.id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [lastId]);

  if (!lines.length) return (
    <Box sx={{ m: 'auto', p: 3, textAlign: 'center', color: 'text.secondary' }}>
      <ShoppingBagOutlinedIcon sx={{ fontSize: 44, color: gold[600], mb: 1 }} />
      <Typography sx={{ fontWeight: 600, color: 'text.primary' }}>Your cart is empty</Typography>
      <Typography variant="body2" sx={{ mt: 0.5 }}>Scan a barcode or select an item to begin.</Typography>
    </Box>
  );

  return (
    <Box ref={list} sx={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
      {lines.map((line) => {
        const { item, price, problem, qty } = line;
        const editable = canEditPrice(line);
        const limit = freeQty(item);
        const discounted = price.valid && price.sold < price.range.max;
        return (
          <Box key={item.id} sx={{ p: 2, borderBottom: `1px solid ${stone[200]}` }}>
            <Box sx={{ display: 'flex', alignItems: 'start', gap: 1 }}>
              <Box sx={{ flex: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{item.name}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {item.item_code} · {item.karat_name} · {formatMoney(item.current_gram_price)} / g
                </Typography>
              </Box>
              <Tooltip title="Remove item">
                <IconButton size="small" aria-label={`Remove ${item.name}`} onClick={() => remove(item.id)}><DeleteIcon fontSize="small" /></IconButton>
              </Tooltip>
            </Box>
            <Box sx={{
              display: 'grid', gap: 1, mt: 1.5, alignItems: 'center',
              gridTemplateColumns: editable ? '66px minmax(0, 1fr) minmax(0, 1.3fr)' : '66px 1fr',
              '@container (max-width: 345px)': { gridTemplateColumns: '66px minmax(0, 1fr)' },
            }}>
              {limit > 1 ? (
                <TextField label="Qty" type="number" value={qty} onChange={(e) => setQty(item.id, Number(e.target.value))}
                  slotProps={{ htmlInput: { min: 1, max: limit } }} />
              ) : <Typography variant="body2">Qty {qty}</Typography>}
              {editable ? (
                <>
                  <TextField label="Discount" type="number" placeholder="0"
                    value={line.discountText ?? (discounted ? String(Math.round((price.range.max - price.sold) * 100) / 100) : '')}
                    onChange={(e) => setLineDiscount(item.id, e.target.value)} error={problem?.level === 'error'}
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: { ...numberInput, min: 0 } }} />
                  <TextField label="Unit price" type="number" value={line.unitPrice}
                    onChange={(e) => setUnitPrice(item.id, e.target.value)} error={problem?.level === 'error'}
                    slotProps={{ htmlInput: numberInput }}
                    sx={{ '@container (max-width: 345px)': { gridColumn: '1 / -1' }, '& .MuiOutlinedInput-root': problem?.level === 'warning' ? { bgcolor: 'rgba(237,108,2,.12)' } : {} }} />
                </>
              ) : <Typography variant="body2" align="right">{formatMoney(price.range.max)} each</Typography>}
            </Box>
            <Typography variant="caption" sx={{ display: 'block', textAlign: 'right', mt: 0.5, color: problem ? `${problem.level}.main` : 'text.secondary' }}>
              {problem ? problem.text : price.range.min < price.range.max
                ? `${formatMoney(price.range.min)} – ${formatMoney(price.range.max)}` : 'Fixed price'}
            </Typography>
            <Box sx={{ mt: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Box>
                <Typography variant="body2">{formatWeight(price.billed)}</Typography>
                {price.wastage > 0 && <Typography variant="caption" color="text.secondary">{price.net.toFixed(3)} + {price.wastage.toFixed(3)} wastage</Typography>}
              </Box>
              <Box sx={{ ml: 'auto', textAlign: 'right' }}>
                <Typography sx={{ fontWeight: 700 }}>{formatMoney(price.total)}</Typography>
                {price.total < price.max && <Typography variant="caption" color="success.main">− {formatMoney(price.max - price.total)}</Typography>}
              </Box>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
