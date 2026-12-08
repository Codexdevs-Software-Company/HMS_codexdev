import { Clinic, ClinicSettings } from '../models/index.js';
import { withDefaults } from '../models/settings-defaults.js';
import { config } from '../config.js';

/** Subdomains that can never be a clinic. */
export const RESERVED_SLUGS = new Set(['www', 'admin', 'api', 'app', 'platform', 'mail', 'static', 'assets', 'help', 'support', 'status', 'dashboard']);
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

/**
 * Works out what a hostname points at:
 *   clinic subdomain → { slug }, a clinic's own domain → { domain }, the platform itself → {}.
 */
export function parseHost(hostname, platformDomain = config.PLATFORM_DOMAIN) {
  const host = String(hostname || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!host || host === platformDomain || host === '127.0.0.1' || host === '[::1]') return {};
  if (host.endsWith(`.${platformDomain}`)) {
    const sub = host.slice(0, -platformDomain.length - 1);
    if (sub.includes('.') || RESERVED_SLUGS.has(sub)) return {};
    return { slug: sub };
  }
  return { domain: host };
}

/* Small cache: the website and every API call look the clinic up by host. */
const cache = new Map();
const TTL = 30_000;
export function invalidateClinic(clinicId) {
  for (const [k, v] of cache) if (!v.clinic || String(v.clinic._id) === String(clinicId)) cache.delete(k);
}

export async function loadSettings(clinicId) {
  const stored = await ClinicSettings.findOne({ clinic: clinicId }).lean();
  return { ...withDefaults(stored), rolePermissions: stored?.rolePermissions ?? {} };
}

/** Clinic + merged settings for a slug, a custom domain or an id. Null when none matches. */
export async function findClinic({ slug, domain, id }) {
  const key = slug ? `s:${slug}` : domain ? `d:${domain}` : id ? `i:${id}` : null;
  if (!key) return null;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const clinic = await Clinic.findOne(slug ? { slug } : domain ? { customDomain: domain } : { _id: id }).lean();
  const value = clinic ? { clinic, settings: await loadSettings(clinic._id) } : null;
  cache.set(key, { at: Date.now(), value, clinic });
  return value;
}

/**
 * Sets req.site to the clinic the request's address points at (or null for the platform).
 * During development, and in the demo, ?clinic=<slug> or an X-Clinic header can choose the clinic.
 */
export async function resolveSite(req, _res, next) {
  try {
    let target = parseHost(req.hostname);
    const override = config.ALLOW_CLINIC_OVERRIDE ? (req.get('X-Clinic') || req.query?.clinic || '').toString().toLowerCase() : '';
    if (override && SLUG_RE.test(override)) target = { slug: override };
    req.site = target.slug || target.domain ? await findClinic(target) : null;
    req.siteRequested = Boolean(target.slug || target.domain);
    next();
  } catch (e) {
    next(e);
  }
}
