// Display conventions (Core Contract v1.1, Section 21.6): currency to whole dollars, percentages to one decimal place.
// Every number shown in the final package is produced here from the stored value, never retyped by a model.
const US = 'en-US';
const round1 = (n) => Math.round(n * 10) / 10;

export const FORMATTERS = Object.freeze({
  money: (n) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString(US)}`,
  percent: (n) => `${round1(n).toFixed(1)}%`,
  percent_signed: (n) => `${n > 0 ? '+' : ''}${round1(n).toFixed(1)}%`,
  integer: (n) => Math.round(n).toLocaleString(US),
  hours: (n) => `${round1(n).toLocaleString(US, { minimumFractionDigits: 0, maximumFractionDigits: 1 })} hours`,
  minutes: (n) => `${Math.round(n).toLocaleString(US)} min`,
  weeks: (n) => `${Math.round(n).toLocaleString(US)} ${Math.round(n) === 1 ? 'week' : 'weeks'}`,
});

export function display(format, value) {
  const f = FORMATTERS[format];
  if (!f) throw new Error(`Unknown figure format: ${format}`);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Figure value is not a finite number: ${value}`);
  return f(value);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** ISO YYYY-MM-DD (or full ISO timestamp) -> "January 7, 2027" (UTC). Returns the input unchanged if it is not a date. */
export function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  if (!m) return String(iso ?? '');
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

/** ISO timestamp -> "November 26, 2026 19:13 UTC". */
export function formatDateTime(iso) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(iso ?? ''));
  return m ? `${formatDate(m[1])} ${m[2]}:${m[3]} UTC` : String(iso ?? '');
}
