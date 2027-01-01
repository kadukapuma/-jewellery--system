import api from '../api/client';
import { normalizeNic, normalizePhone } from './validation';

// Finds other records that already use this phone / NIC, so the form can ask "Save anyway?".
// path: '/customers' or '/salesmen'; pick: turns the list response into an array.
// Returns lines like 'Phone 0771234567 is already saved for Nimal Perera'. Never throws: a failed lookup just skips the warning.
export async function findSameContact({ path, pick, selfId, phone, nic, what }) {
  const wanted = [
    phone && { key: 'phone', label: 'Phone', value: normalizePhone(phone), norm: normalizePhone },
    nic && { key: 'nic', label: 'NIC', value: normalizeNic(nic), norm: normalizeNic },
  ].filter(Boolean);
  const notes = [];
  for (const w of wanted) {
    try {
      const res = await api.get(path, { params: { search: w.value } });
      const same = pick(res.data).filter((r) => r.id !== selfId && r[w.key] && w.norm(r[w.key]) === w.value);
      if (same.length) notes.push(`${w.label} ${w.value} is already saved for ${what} ${same.map((r) => r.name).join(', ')}`);
    } catch {
      // ignore: the duplicate warning is a convenience, not a rule
    }
  }
  return notes;
}
