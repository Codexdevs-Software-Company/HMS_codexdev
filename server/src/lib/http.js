import mongoose from 'mongoose';
/** Error with an HTTP status that the error handler turns into a JSON response. */
export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const notFound = (what = 'Not found') => new HttpError(404, what);
export const badRequest = (msg, details) => new HttpError(400, msg, details);
export const conflict = (msg) => new HttpError(409, msg);

/** Wraps async route handlers so rejected promises reach the error handler. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Escapes user text for use inside a RegExp (search boxes). */
export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Clinic-local yyyy-mm-dd for a Date (server runs in the clinic's time zone: set TZ). */
export function ymd(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

/** Money in the clinic's currency: "Rs 2,500" for PKR, otherwise e.g. "AED 150". */
export function money(n, currency = 'PKR') {
  const v = Math.round(Number(n) || 0).toLocaleString('en-US');
  return currency === 'PKR' ? `Rs ${v}` : `${currency} ${v}`;
}

/** An item of a sub-document array by its _id (works on plain arrays too). */
export const subById = (arr, id) => (arr || []).find((x) => String(x._id) === String(id)) || null;

/** A new id as a string (sub-documents get it before they are saved). */
export const newId = () => String(new mongoose.Types.ObjectId());
