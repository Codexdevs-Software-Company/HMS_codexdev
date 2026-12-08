/**
 * Image storage. Kept in MongoDB (base64) so a clinic deploy needs nothing else; to move to
 * S3 or Cloudinary, replace save/read here and keep the Asset documents as the index.
 */
import { Asset } from '../models/index.js';

function toB64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s) => (typeof Buffer !== 'undefined' ? Buffer.from(s, 'base64') : Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

export async function saveAsset(db, { kind, mime, bytes, userId }) {
  const a = await db.Asset.create({ kind, mime, size: bytes.length, data: toB64(bytes), uploadedBy: userId });
  return a;
}

/** Image kinds that may be served without signing in (website and print branding). */
export const PUBLIC_KINDS = ['logo', 'favicon', 'banner', 'doctor', 'signature'];

/** Reads an asset. With { publicOnly: true }, private kinds (patient photos, documents) read as missing. */
export async function readAsset(id, { publicOnly = false } = {}) {
  const a = await Asset.findById(id).select('+data').lean();
  if (!a || (publicOnly && !PUBLIC_KINDS.includes(a.kind))) return null;
  return { mime: a.mime, bytes: fromB64(a.data), updatedAt: a.updatedAt, kind: a.kind };
}

export async function removeAsset(db, id) {
  if (id) await db.Asset.deleteOne({ _id: id });
}
