import { ListSubheader, MenuItem } from '@mui/material';

export const METALS = [{ value: 'gold', label: 'Gold' }, { value: 'silver', label: 'Silver' }];
export const metalLabel = (metal) => metal === 'silver' ? 'Silver' : 'Gold';
export const unitLabel = (metal) => metal === 'silver' ? 'per gram' : 'per pound';
export const unitShort = (metal) => metal === 'silver' ? '/ g' : '/ pound';

export function metalGroups(rows) {
  return METALS.map((m) => ({
    ...m, rows: rows.filter((r) => (r.metal || 'gold') === m.value),
  })).filter((group) => group.rows.length);
}

export function karatMenuItems(karats, { keepId, idKey = 'id', nameKey = 'name', showMissing = false } = {}) {
  const active = karats.filter((k) => k.is_active !== false || k[idKey] === keepId);
  return metalGroups(active).flatMap(({ value, label, rows }) => [
    <ListSubheader key={value}>{label}</ListSubheader>,
    ...rows.map((k) => (
      <MenuItem key={k[idKey]} value={k[idKey]}>
        {k[nameKey]}{showMissing && !k.gram_price ? ' (no price)' : ''}
      </MenuItem>
    )),
  ]);
}

export function metalSubtotals(rows, fields = ['pieces', 'weight_g', 'amount']) {
  return metalGroups(rows).flatMap(({ value, label, rows: group }) => {
    const subtotal = { key: value, metal: value, metalSubtotal: true, label };
    for (const field of fields) {
      subtotal[field] = Number(group.reduce((sum, r) => sum + Number(r[field] || 0), 0).toFixed(3));
    }
    return [subtotal, ...group];
  });
}
