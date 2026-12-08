/**
 * Clinic-local time. Each clinic has its own timezone, so "today" and "now" are worked out
 * per request instead of from the server clock.
 */
const fmtCache = new Map();
function parts(date, tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  }
  return Object.fromEntries(fmtCache.get(tz).formatToParts(date).map((p) => [p.type, p.value]));
}

/** A Date whose local fields (getHours, getDate, …) show the wall-clock time in `tz`. */
export function zonedNow(tz = 'Asia/Karachi', at = new Date()) {
  const p = parts(at, tz);
  return new Date(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
}

export const isValidTimeZone = (tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
