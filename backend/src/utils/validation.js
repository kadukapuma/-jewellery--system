import { z } from 'zod';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Optional text: '' / undefined / null all become null.
export const optionalText = (max) =>
  z.string().trim().max(max).nullish().transform((v) => v || null);

export const optionalEmail = z
  .string()
  .trim()
  .max(150)
  .refine((v) => v === '' || EMAIL_RE.test(v), 'Enter a valid email')
  .nullish()
  .transform((v) => v || null);

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(100)
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

export const idSchema = z.coerce.number().int().positive();

// Grams, stored with 3 decimals.
export const gramsSchema = (label) =>
  z.coerce.number({ error: `Enter the ${label}` }).max(100000, 'Too large').transform((v) => Math.round(v * 1000) / 1000);

export const dateSchema = z
  .string({ error: 'Enter a date' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date')
  .refine((v) => !Number.isNaN(new Date(v).getTime()), 'Use a valid date');

export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'cheque'];

// Selling range of an item, as % above its final price (gold value + making). 0% = the final price.
export const priceRangeFields = {
  price_min_percent: z.coerce.number().min(0, 'Min price cannot be below the final price (0%)').max(1000, 'At most 1000%').default(0),
  price_max_percent: z.coerce.number().min(0, 'Max price cannot be below the final price (0%)').max(1000, 'At most 1000%').default(0),
};

export function checkPriceRange(data, ctx, path = []) {
  if (data.price_max_percent < data.price_min_percent) {
    ctx.addIssue({ code: 'custom', path: [...path, 'price_max_percent'], message: 'Max price cannot be below the min price' });
  }
}

// ---- Phone and NIC (Sri Lanka). The frontend has the same rules in frontend/src/utils/validation.js. ----

// Sri Lankan numbers are kept as 10 digits (0771234567); +94 / 0094 / 94 are turned into the leading 0.
// Other countries keep their + and country code (+971501234567).
export function normalizePhone(value) {
  let p = String(value ?? '').replace(/[\s().-]/g, '');
  if (p.startsWith('0094')) p = `+94${p.slice(4)}`;
  else if (p.startsWith('00')) p = `+${p.slice(2)}`;
  if (p.startsWith('+94')) p = `0${p.slice(3)}`;
  else if (/^94\d{9}$/.test(p)) p = `0${p.slice(2)}`;
  return p;
}

export function phoneProblem(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (!/^\+?[0-9\s().-]+$/.test(raw)) return 'Use digits only, e.g. 077 123 4567';
  const p = normalizePhone(raw);
  if (p.startsWith('+')) {
    const digits = p.length - 1;
    if (digits < 8 || digits > 15) return 'International number: + country code, then 8 to 15 digits in all';
    return null;
  }
  if (!p.startsWith('0')) return 'Start with 0 (e.g. 077 123 4567), or + and the country code';
  if (p.length !== 10) return `Phone number must have 10 digits (this has ${p.length})`;
  if (p[1] === '0') return 'Not a valid phone number: the code after 0 cannot start with 0';
  return null;
}

// Old NIC: 9 digits + V or X (901234567V). New NIC: 12 digits (199012345678).
export function normalizeNic(value) {
  return String(value ?? '').replace(/[\s-]/g, '').toUpperCase();
}

export function nicProblem(value) {
  const n = normalizeNic(value);
  if (!n) return null;
  let day;
  if (/^\d{9}[VX]$/.test(n)) {
    day = Number(n.slice(2, 5));
  } else if (/^\d{12}$/.test(n)) {
    const year = Number(n.slice(0, 4));
    if (year < 1900 || year > new Date().getFullYear()) return 'New NIC must start with the birth year (e.g. 1990...)';
    day = Number(n.slice(4, 7));
  } else {
    return 'Enter an old NIC (9 digits + V or X) or a new NIC (12 digits)';
  }
  if (day > 500) day -= 500; // women: day of the year + 500
  if (day < 1 || day > 366) return 'Not a valid NIC: the birth-day digits are wrong';
  return null;
}

export const optionalPhone = z
  .string()
  .trim()
  .max(30)
  .nullish()
  .superRefine((v, ctx) => {
    const problem = phoneProblem(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  })
  .transform((v) => (v ? normalizePhone(v) : null));

export const optionalNic = z
  .string()
  .trim()
  .max(20)
  .nullish()
  .superRefine((v, ctx) => {
    const problem = nicProblem(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  })
  .transform((v) => (v ? normalizeNic(v) : null));
