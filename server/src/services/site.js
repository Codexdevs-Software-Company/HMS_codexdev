/** Shapes clinic settings for the public website and the dashboard theme. */
import { hoursSummary } from './slots.js';

export const assetUrl = (id) => (id ? `/api/assets/${id}` : null);

/** International WhatsApp number for wa.me links: 0300… → 92300… */
export function waNumber(phone = '') {
  const d = String(phone).replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith('0')) return `92${d.slice(1)}`;
  return d;
}

/** Google Maps embed address: a pasted embed link, or one built from the clinic address. */
export function mapEmbedUrl(contact = {}) {
  if (/^https:\/\/www\.google\.com\/maps\/embed\?/.test(contact.mapUrl || '')) return contact.mapUrl;
  const q = contact.address?.trim();
  return q ? `https://www.google.com/maps?q=${encodeURIComponent(q)}&output=embed` : '';
}
export function mapLink(contact = {}) {
  if (contact.mapUrl && !/\/maps\/embed\?/.test(contact.mapUrl)) return contact.mapUrl;
  const q = contact.address?.trim();
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : '';
}

/** Branding + identity the dashboard needs to theme itself (sent with /auth/me). */
export function brandFor(clinic, s) {
  return {
    name: clinic.name,
    slug: clinic.slug,
    logoUrl: assetUrl(s.branding.logo),
    faviconUrl: assetUrl(s.branding.favicon),
    colors: { primary: s.branding.primary, secondary: s.branding.secondary, accent: s.branding.accent },
    mode: s.branding.mode,
    currency: s.regional.currency,
    timezone: s.regional.timezone,
    language: s.regional.language,
    modules: s.modules,
    contact: { phone: s.contact.phones?.[0] || '', whatsapp: s.contact.whatsapp || '', address: s.contact.address || '' }, // for printouts
    documents: { header: s.documents.header, footer: s.documents.footer, showLogo: s.documents.showLogo, signatoryName: s.documents.signatoryName, signatureUrl: assetUrl(s.documents.signature) },
  };
}

/** Everything the public website shows. Leaves out anything internal. */
export function publicSite(clinic, s, { doctors = [], treatments = [], today } = {}) {
  const name = clinic.name;
  const bookingOpen = s.modules.appointments && s.operations.bookingEnabled;
  return {
    clinic: { name, slug: clinic.slug },
    brand: brandFor(clinic, s),
    profile: s.profile,
    contact: {
      ...s.contact,
      whatsappLink: s.contact.whatsapp ? `https://wa.me/${waNumber(s.contact.whatsapp)}` : '',
      mapEmbed: mapEmbedUrl(s.contact),
      mapLink: mapLink(s.contact),
    },
    hours: s.operations.hours,
    hoursSummary: hoursSummary(s.operations.hours),
    holidays: s.operations.holidays.filter((h) => !today || h.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6),
    booking: { open: bookingOpen },
    portal: s.modules?.portal === true,
    contactForm: s.modules.inbox,
    website: {
      enabled: s.modules.website,
      title: s.website.seoTitle || `${name}${s.profile.tagline ? ` · ${s.profile.tagline}` : ''}`,
      description: s.website.seoDescription || s.profile.description?.slice(0, 160) || s.profile.tagline,
      bannerUrl: assetUrl(s.website.bannerImage),
      heading: s.website.bannerHeading || s.profile.tagline || name,
      text: s.website.bannerText || s.profile.description || '',
      showPrices: s.website.showPrices && s.modules.billing !== false ? s.website.showPrices : false,
    },
    doctors: doctors.map((d) => ({
      id: String(d._id),
      name: d.name,
      title: d.title || '',
      department: d.department || '',
      qualifications: d.qualifications || '',
      bio: d.bio || '',
      photoUrl: assetUrl(d.photo),
      hoursSummary: hoursSummary(d.hours),
      days: [...new Set((d.hours || []).map((h) => h.day))],
      onlineBooking: d.onlineBooking && bookingOpen,
      treatments: (d.treatments || []).map(String),
    })),
    treatments: treatments.map((t) => ({
      id: String(t._id),
      name: t.name,
      department: t.department || '',
      description: t.description || '',
      minutes: t.minutes,
      video: t.video,
      fee: s.website.showPrices ? t.fee : null,
    })),
  };
}
