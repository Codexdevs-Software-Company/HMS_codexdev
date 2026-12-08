/** Laboratory rules. Pure and unit-tested. */

/** Flag for one result: L / H outside a numeric range, A for an abnormal choice, '' when normal or unknown. */
export function flagFor(param, value) {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  if (param.kind === 'choice') return param.normalChoice && String(value) !== param.normalChoice ? 'A' : '';
  if (param.kind === 'text') return '';
  const n = Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(n)) return '';
  if (param.refLow != null && n < param.refLow) return 'L';
  if (param.refHigh != null && n > param.refHigh) return 'H';
  return '';
}

/** Printed reference range for a parameter. */
export function refTextFor(p) {
  if (p.refText) return p.refText;
  if (p.kind === 'choice') return p.normalChoice || '';
  if (p.refLow != null && p.refHigh != null) return `${p.refLow}–${p.refHigh}`;
  if (p.refLow != null) return `≥ ${p.refLow}`;
  if (p.refHigh != null) return `≤ ${p.refHigh}`;
  return '';
}

/** Order status from its tests: ordered → collected → in progress → resulted → verified. */
export function orderStatus(order) {
  const live = order.items.filter((i) => i.status !== 'cancelled');
  if (!live.length) return 'cancelled';
  if (live.every((i) => i.status === 'verified')) return 'verified';
  if (live.every((i) => ['resulted', 'verified'].includes(i.status))) return 'resulted';
  if (live.some((i) => ['resulted', 'verified'].includes(i.status))) return 'in_progress';
  return order.collectedAt ? 'collected' : 'ordered';
}

/** A random token for the QR on a report; anyone holding the report can check it is genuine. */
export function token(len = 24) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => abc[b % abc.length]).join('');
}

/** "Hassan Ali" → "H. A." for public verification pages. */
export const initialsOf = (name = '') => name.split(/\s+/).filter(Boolean).map((w) => `${w[0].toUpperCase()}.`).join(' ');
