/** Formatting helpers shared by every screen. */
export const STATUS = {
  await: ['Awaiting confirmation', 's-await'],
  conf: ['Confirmed', 's-conf'],
  arrived: ['Checked in', 's-arr'],
  consult: ['With doctor', 's-consult'],
  done: ['Completed', 's-done'],
  noshow: ['No-show', 's-noshow'],
  cancel: ['Cancelled', 's-cancel'],
  rej: ['Rejected', 's-rej'],
};
export const PAY = {
  paid: ['Paid', 's-done'],
  pending: ['Unpaid', 's-await'],
  waived: ['Waived', 's-cancel'],
  due: ['Due at visit', 's-conf'],
  none: ['No charge', 's-cancel'],
};
export const PAY_METHODS = ['Cash', 'Card', 'JazzCash / Easypaisa', 'Bank transfer', 'Panel / insurance'];
export const SOURCES = ['Phone', 'Walk-in', 'WhatsApp', 'Website'];

let currency = 'PKR';
/** Set from the clinic's Regional settings. */
export const setCurrency = (c) => (currency = c || 'PKR');
export const getCurrency = () => currency;
/** Money in the clinic's currency: "Rs 2,500" for PKR, otherwise "AED 150". */
export const pkr = (n) => (currency === 'PKR' ? `Rs ${Math.round(n || 0).toLocaleString('en-PK')}` : `${currency} ${Math.round(n || 0).toLocaleString('en-US')}`);

/** Local yyyy-mm-dd (never toISOString, which is UTC). */
export function ymd(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const parseDate = (s) => new Date(`${s}T00:00:00`);
export const addDays = (s, n) => {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
export const fmtDay = (s) => parseDate(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
export const fmtDateTime = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export function relTime(d) {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
/** "42 y · Male" from a patient. */
export const ageSex = (p) => [p?.age != null ? `${p.age} y` : null, p?.gender && p.gender !== 'Not stated' ? p.gender : null].filter(Boolean).join(' · ');
export const initials = (name = '') => name.split(' ').filter(Boolean).slice(-2).map((w) => w[0]).join('').toUpperCase();

/** Full address of a public page of this clinic's website (works in hash-routed demos too). */
export const siteUrl = (path) => (location.hash.startsWith('#/') ? `${location.origin}${location.pathname}${location.search}#${path}` : `${location.origin}${path}`);
