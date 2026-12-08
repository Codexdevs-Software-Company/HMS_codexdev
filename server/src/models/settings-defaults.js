import { DEFAULT_MODULES } from '../auth/permissions.js';

/**
 * Defaults for every clinic setting. Used when a clinic is created, and merged into API
 * responses so screens never see an empty value for something the clinic hasn't set yet.
 */
const weekdays = (days, start, end) => days.map((day) => ({ day, start, end }));

export const DEFAULT_SETTINGS = Object.freeze({
  profile: { tagline: 'Caring for your family’s health', description: '', ownerName: '', ownerQualifications: '' },
  branding: { logo: null, favicon: null, primary: '#082F6B', secondary: '#061E46', accent: '#A6D92C', mode: 'system' },
  contact: { whatsapp: '', phones: [], email: '', address: '', mapUrl: '', social: { facebook: '', instagram: '', tiktok: '', youtube: '' } },
  operations: { hours: weekdays([1, 2, 3, 4, 5, 6], '09:00', '17:00'), holidays: [], slotMinutes: 20, bookingEnabled: true },
  regional: { currency: 'PKR', timezone: 'Asia/Karachi', language: 'en' },
  documents: { header: '', footer: 'Thank you for visiting.', showLogo: true, signature: null, signatoryName: '' },
  website: { seoTitle: '', seoDescription: '', bannerImage: null, bannerHeading: '', bannerText: '', showPrices: true },
  modules: DEFAULT_MODULES,
});

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

/** Deep-merges stored settings over the defaults. Empty strings fall back to the default only where one exists. */
export function withDefaults(stored = {}, defaults = DEFAULT_SETTINGS) {
  const out = {};
  for (const [k, def] of Object.entries(defaults)) {
    const v = stored?.[k];
    if (isObj(def)) out[k] = withDefaults(v, def);
    else if (v === undefined || v === null || (v === '' && def)) out[k] = Array.isArray(def) ? structuredClone(def) : def;
    else out[k] = v;
  }
  return out;
}
