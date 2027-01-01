// Same rules as the server (backend/src/utils/validation.js), checked before sending.
export const PASSWORD_HINT = 'At least 8 characters, with a letter and a number';

export function passwordProblem(password) {
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Za-z]/.test(password)) return 'Password must contain a letter';
  if (!/[0-9]/.test(password)) return 'Password must contain a number';
  return null;
}

export function emailProblem(email) {
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'Enter a valid email, e.g. name@example.com';
  return null;
}

// ---- Phone and NIC (Sri Lanka). Same rules as the server; the server also saves them in the tidy form below. ----
// `typing` = the person is still typing: hold back "too short" until they leave the field.

export const PHONE_HINT = 'e.g. 077 123 4567 or +94 77 123 4567';
export const NIC_HINT = 'Old: 901234567V · New: 199012345678';

// Sri Lankan numbers become 10 digits (0771234567); other countries keep + and the country code.
export function normalizePhone(value) {
  let p = String(value ?? '').replace(/[\s().-]/g, '');
  if (p.startsWith('0094')) p = `+94${p.slice(4)}`;
  else if (p.startsWith('00')) p = `+${p.slice(2)}`;
  if (p.startsWith('+94')) p = `0${p.slice(3)}`;
  else if (/^94\d{9}$/.test(p)) p = `0${p.slice(2)}`;
  return p;
}

export function phoneProblem(value, typing = false) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (!/^\+?[0-9\s().-]+$/.test(raw)) return 'Use digits only, e.g. 077 123 4567';
  const p = normalizePhone(raw);
  if (p.startsWith('+')) {
    const digits = p.length - 1;
    if (digits > 15 || (!typing && digits < 8)) return 'International number: + country code, then 8 to 15 digits in all';
    return null;
  }
  if (typing && /^9(4\d{0,8})?$/.test(p)) return null; // may be the start of 94 77 123 4567
  if (!p.startsWith('0')) return 'Start with 0 (e.g. 077 123 4567), or + and the country code';
  if (p[1] === '0') return null; // 00... is the international prefix; wait for more
  if (p.length > 10) return `Too long: phone numbers have 10 digits (this has ${p.length})`;
  if (p.length < 10 && !typing) return `Too short: phone numbers have 10 digits (this has ${p.length})`;
  return null;
}

export function normalizeNic(value) {
  return String(value ?? '').replace(/[\s-]/g, '').toUpperCase();
}

export function nicProblem(value, typing = false) {
  const n = normalizeNic(value);
  if (!n) return null;
  if (!/^\d*[VX]?$/.test(n)) return 'Use digits only, with V or X at the end of an old NIC';
  let day;
  if (/^\d{9}[VX]$/.test(n)) {
    day = Number(n.slice(2, 5));
  } else if (/^\d{12}$/.test(n)) {
    const year = Number(n.slice(0, 4));
    if (year < 1900 || year > new Date().getFullYear()) return 'New NIC must start with the birth year (e.g. 1990...)';
    day = Number(n.slice(4, 7));
  } else if (/[VX]$/.test(n)) {
    return `Old NIC has 9 digits before ${n.slice(-1)} (this has ${n.length - 1})`;
  } else if (n.length > 12) {
    return `Too long: new NIC has 12 digits (this has ${n.length})`;
  } else {
    if (typing) return null;
    return n.length === 9 ? 'Add V or X at the end (old NIC), or enter the 12-digit new NIC'
      : 'Enter an old NIC (9 digits + V or X) or a new NIC (12 digits)';
  }
  if (day > 500) day -= 500; // women: day of the year + 500
  if (day < 1 || day > 366) return 'Not a valid NIC: the birth-day digits are wrong';
  return null;
}

// Strip characters that can never be part of the value, as they are typed.
export const cleanPhoneInput = (v) => v.replace(/[^0-9+\s().-]/g, '');
export const cleanNicInput = (v) => v.replace(/[^0-9vVxX\s-]/g, '').toUpperCase();
