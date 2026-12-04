import { z } from 'zod';
import { AppError, notFound } from './errors.js';

// ---- reusable field types -------------------------------------------------
const emptyToNull = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);

// NUL and other control characters (everything below 0x20 except tab, LF, CR, plus DEL and the
// Unicode line/paragraph separators and bidi override characters) never belong in a name, note or address.
export const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u0080-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;
export const noControl = (s) => !CONTROL_CHARS.test(s);
const NO_CONTROL_MSG = 'Remove control characters from this text';

// Single-line fields (names, cities, titles, tags): truly invisible characters (ZWSP, LRM, RLM,
// soft hyphen, BOM, word joiner) are stripped and tab/newline are rejected, so a pasted multiline or
// invisible string can never slip into a one-line field. ZWNJ and ZWJ are real parts of Devanagari,
// Persian, Malayalam and Bengali words and of emoji sequences, so they stay between two visible
// characters and are removed only at the start or end, next to a space, or when repeated.
const INVISIBLE = /[\u200B\u200E\u200F\u00AD\uFEFF\u2060]/g;
const NEWLINES = /[\t\n\r]/;
// Viramas of the Indic scripts: a joiner right after one is part of the spelling (legacy Malayalam
// chillu "ന്\u200d", Hindi half-forms) and is kept even at the end of a word.
const VIRAMAS = new Set(['\u094D', '\u09CD', '\u0A4D', '\u0ACD', '\u0B4D', '\u0BCD', '\u0C4D', '\u0CCD', '\u0D4D', '\u0DCA']);
const PLAIN = /^[\x21-\x7E]$/; // ASCII letter, digit or punctuation: no joiner can mean anything here
const tidyJoiners = (s) => s.replace(/[\u200C\u200D]+/g, (run, i) => {
  const prev = s[i - 1] ?? '';
  const next = s[i + run.length] ?? '';
  if (VIRAMAS.has(prev)) return run[0]; // keep one
  if (run.length > 1) return '';
  if (!prev || !next || /\s/.test(prev) || /\s/.test(next)) return '';
  if (PLAIN.test(prev) && PLAIN.test(next)) return '';
  return run;
});
// Search compares without joiners on both sides, so "क्ष" finds "क्\u200cष".
export const stripJoiners = (s) => String(s).replace(/[\u200C\u200D]/g, '');
const singleLine = (min, max) =>
  z.string()
    .transform((s) => s.replace(INVISIBLE, ''))
    .refine((s) => !NEWLINES.test(s), 'This field is a single line')
    .transform((s) => tidyJoiners(s.replace(/\s+/g, ' ').trim()).replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(min).max(max).refine(noControl, NO_CONTROL_MSG));

export const singleText = singleLine;
export const optSingle = (max) => z.preprocess(emptyToNull, singleLine(1, max).nullable().optional());

export const optText = (max) =>
  z.preprocess(emptyToNull, z.string().trim().max(max).refine(noControl, NO_CONTROL_MSG).nullable().optional());

export const requiredText = (min, max) => z.string().trim().min(min).max(max).refine(noControl, NO_CONTROL_MSG);

export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const optEmail = z.preprocess(emptyToNull, email.nullable().optional());

// Phone: strip common separators, then require 7-15 digits with an optional leading +.
export const optPhone = z.preprocess(
  (v) => {
    v = emptyToNull(v);
    return typeof v === 'string' ? v.replace(/[\s().-]/g, '') : v;
  },
  z.string().regex(/^\+?\d{7,15}$/, 'Enter a valid phone number (7-15 digits)').nullable().optional(),
);

// Comparison key for the shared-phone check: digits only, then the last 10, so
// 9333333333, +919333333333, 919333333333 and 09333333333 are the same number.
export const phoneKey = (p) => {
  if (!p) return null;
  const d = String(p).replace(/\D/g, '');
  if (!d) return null;
  return d.length >= 10 ? d.slice(-10) : d;
};

// Small deny-list of the passwords people actually pick. Matched case-insensitively as substrings.
const WEAK = ['password', 'passw0rd', 'qwerty', 'letmein', 'welcome', 'iloveyou', 'changeme', 'admin123', 'abc123', 'monkey', 'dragon', 'football', 'master123', 'login123', 'retailcrm', 'chain123'];
const isWeak = (p) => {
  const l = p.toLowerCase();
  return WEAK.some((w) => l.includes(w)) || /(.)\1{5,}/.test(l) || /0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef/.test(l) && !/[^a-z0-9]/i.test(l);
};
export const password = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[a-z]/, 'Password needs a lowercase letter')
  .regex(/[A-Z]/, 'Password needs an uppercase letter')
  .regex(/\d/, 'Password needs a digit')
  .refine((p) => !isWeak(p), 'That password is too common or predictable. Choose something less guessable');

// Ids are plain positive integers: no leading zeros, no signs, no exponents. JSON numbers pass as is.
export const id = z.preprocess(
  (v) => (typeof v === 'string' ? (/^[1-9]\d{0,14}$/.test(v) ? Number(v) : NaN) : v),
  z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function validDate(s) {
  const d = new Date(s.length === 10 ? `${s}T00:00:00Z` : s);
  return !Number.isNaN(d.getTime()) && (s.length !== 10 || d.toISOString().slice(0, 10) === s);
}
// Accepts YYYY-MM-DD or a full ISO timestamp, normalises to an ISO UTC string.
export const dateTime = z
  .string()
  .trim()
  .refine((s) => (ISO_DATE.test(s) || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) && validDate(s), 'Invalid date')
  .transform((s) => new Date(s.length === 10 ? `${s}T00:00:00Z` : s).toISOString());

export const pastDateTime = dateTime.refine(
  (iso) => new Date(iso).getTime() <= Date.now() + 5 * 60_000,
  'Date cannot be in the future',
);

export const optDateTime = z.preprocess(emptyToNull, dateTime.nullable().optional());
export const optPastDateTime = z.preprocess(emptyToNull, pastDateTime.nullable().optional());

export const dateOnly = z.string().trim().regex(ISO_DATE).refine(validDate, 'Invalid date');

// Amount arrives as a decimal number (e.g. 1499.50) and is stored as integer cents.
export const amount = z
  .number({ error: 'Amount must be a number' })
  .min(0.01, 'Minimum amount is 0.01')
  .max(10_000_000, 'Amount is too large')
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'At most 2 decimal places')
  .transform((n) => Math.round(n * 100));

// Price in decimal rupees -> integer cents. Like amount, but 0 is allowed (freebies exist).
export const price = z
  .number({ error: 'Price must be a number' })
  .min(0, 'Price cannot be negative')
  .max(10_000_000, 'Price is too large')
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'At most 2 decimal places')
  .transform((n) => Math.round(n * 100));

// 'YYYY-MM' calendar month.
export const month = z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must look like 2026-12');

export const tagColor = z.enum(['slate', 'red', 'amber', 'green', 'teal', 'blue', 'violet', 'pink']);

export const pagination = {
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};

export const nonEmptyPatch = (schema) =>
  schema.partial().refine((o) => Object.keys(o).length > 0, 'Provide at least one field to update');

// ---- middleware-ish helpers -----------------------------------------------
// Parses req[where] and returns the cleaned value. Unknown keys in bodies are rejected
// (z.strictObject), which is what stops mass-assignment such as sending branch_id or role.
export function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data;
  const fields = {};
  for (const issue of r.error.issues) {
    let key = issue.path.join('.') || '_';
    if (issue.code === 'unrecognized_keys') key = issue.keys.join(',');
    fields[key] ??= issue.code === 'unrecognized_keys' ? 'Field not allowed' : issue.message;
  }
  throw new AppError(400, 'VALIDATION', 'Please check the highlighted fields', fields);
}

export function idParam(value) {
  const n = Number(value);
  if (!/^[1-9]\d{0,14}$/.test(String(value)) || !Number.isSafeInteger(n) || n < 1) throw notFound();
  return n;
}
