import { Router } from 'express';
import express from 'express';
import { z } from 'zod';
import { Clinic, ClinicSettings } from '../models/index.js';
import { MODULES as MODULE_INFO } from '../auth/permissions.js';
import { ah, badRequest, conflict } from '../lib/http.js';
import { requirePermission, validate } from '../middleware/index.js';
import { logActivity } from '../services/activity.js';
import { checkImage } from '../services/images.js';
import { saveAsset, removeAsset } from '../services/storage.js';
import { HEX, paletteWarnings } from '../services/theme.js';
import { assetUrl, mapEmbedUrl } from '../services/site.js';
import { isValidTimeZone } from '../lib/time.js';
import { invalidateClinic, loadSettings } from '../tenancy/resolve.js';
import { config } from '../config.js';

/**
 * Clinic Settings: Profile, Branding, Contact, Operations, Regional, Documents, Website.
 * Modules are switched on/off by the Super Admin; clinics can only see them.
 */
const r = Router();

const s = (max) => z.string().trim().max(max);
const opt = (max) => s(max).optional().default('');
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const phoneish = z.union([z.literal(''), z.string().trim().regex(/^\+?[\d\s-]{7,20}$/, 'Enter a phone number, e.g. 0300 1234567')]);
const urlOn = (hosts, label) =>
  z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .url(`Paste the full ${label} link`)
      .refine((u) => {
        const h = new URL(u).hostname.replace(/^www\./, '');
        return u.startsWith('https://') && hosts.some((x) => h === x || h.endsWith(`.${x}`));
      }, `Paste a https link from ${label}`),
  ]);
const domain = z.union([
  z.literal(''),
  z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^(?=.{4,120}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, 'Enter a domain like www.yourclinic.pk')
    .refine((d) => !d.endsWith(config.PLATFORM_DOMAIN), 'Use your own domain; the platform address is set by support'),
]);

/** Section validators. Each PUT replaces just that section. */
const SECTIONS = {
  profile: z.object({ name: s(80).min(2, 'Enter the clinic name'), tagline: opt(120), description: opt(1000), ownerName: opt(80), ownerQualifications: opt(200) }),
  branding: z.object({
    primary: z.string().regex(HEX, 'Pick a colour'),
    secondary: z.string().regex(HEX, 'Pick a colour'),
    accent: z.string().regex(HEX, 'Pick a colour'),
    mode: z.enum(['light', 'dark', 'system']),
  }),
  contact: z.object({
    whatsapp: phoneish.optional().default(''),
    phones: z.array(z.string().trim().regex(/^\+?[\d\s-]{7,20}$/, 'Enter a phone number')).max(4).default([]),
    email: z.union([z.literal(''), z.string().trim().toLowerCase().email('Check the email')]).default(''),
    address: opt(300),
    mapUrl: urlOn(['google.com', 'maps.google.com', 'goo.gl', 'maps.app.goo.gl'], 'Google Maps').default(''),
    social: z.object({
      facebook: urlOn(['facebook.com', 'fb.com'], 'Facebook').default(''),
      instagram: urlOn(['instagram.com'], 'Instagram').default(''),
      tiktok: urlOn(['tiktok.com'], 'TikTok').default(''),
      youtube: urlOn(['youtube.com', 'youtu.be'], 'YouTube').default(''),
    }),
  }),
  operations: z.object({
    hours: z.array(z.object({ day: z.number().int().min(0).max(6), start: hm, end: hm }).refine((h) => h.start < h.end, 'Closing time must be after opening time')).max(14),
    holidays: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date'), label: s(60).min(1, 'Name the holiday') })).max(60),
    slotMinutes: z.coerce.number().int().min(5).max(120),
    bookingEnabled: z.boolean(),
  }),
  regional: z.object({
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code, e.g. PKR'),
    timezone: z.string().refine(isValidTimeZone, 'Choose a time zone from the list'),
    language: z.enum(['en', 'ur']),
  }),
  documents: z.object({ header: opt(300), footer: opt(300), showLogo: z.boolean(), signatoryName: opt(80) }),
  website: z.object({ seoTitle: opt(70), seoDescription: opt(160), bannerHeading: opt(100), bannerText: opt(300), showPrices: z.boolean(), customDomain: domain.default('') }),
};

/** Settings as the Settings page sees them: merged defaults, image URLs, clinic identity. */
async function view(req) {
  const [clinic, st] = await Promise.all([Clinic.findById(req.clinicId).lean(), loadSettings(req.clinicId)]);
  return {
    clinic: { id: String(clinic._id), name: clinic.name, slug: clinic.slug, customDomain: clinic.customDomain || '', status: clinic.status, address: `${clinic.slug}.${config.PLATFORM_DOMAIN}` },
    settings: {
      ...st,
      profile: { ...st.profile, name: clinic.name },
      website: { ...st.website, customDomain: clinic.customDomain || '' },
    },
    images: {
      logo: assetUrl(st.branding.logo),
      favicon: assetUrl(st.branding.favicon),
      banner: assetUrl(st.website.bannerImage),
      signature: assetUrl(st.documents.signature),
    },
    mapEmbed: mapEmbedUrl(st.contact),
    modules: Object.entries(MODULE_INFO).filter(([, m]) => m.toggle).map(([key, m]) => ({ key, label: m.label, phase: m.phase, on: st.modules[key] !== false })),
    warnings: paletteWarnings(st.branding),
  };
}

r.get('/', requirePermission('settings.view'), ah(async (req, res) => res.json(await view(req))));

r.put(
  '/:section',
  requirePermission('settings.edit'),
  validate({ params: z.object({ section: z.enum(Object.keys(SECTIONS)) }) }),
  ah(async (req, res, next) => validate({ body: SECTIONS[req.params.section] })(req, res, next)),
  ah(async (req, res) => {
    const { section } = req.params;
    const body = { ...req.body };
    // Fields that live on the Clinic record rather than in settings.
    if (section === 'profile') {
      await Clinic.updateOne({ _id: req.clinicId }, { $set: { name: body.name } });
      delete body.name;
    }
    if (section === 'website') {
      const d = body.customDomain || undefined;
      if (d && (await Clinic.exists({ customDomain: d, _id: { $ne: req.clinicId } }))) throw conflict('Another clinic already uses this domain');
      await Clinic.updateOne({ _id: req.clinicId }, d ? { $set: { customDomain: d } } : { $unset: { customDomain: 1 } });
      delete body.customDomain;
    }
    if (section === 'operations') body.holidays = [...new Map(body.holidays.map((h) => [h.date, h])).values()].sort((a, b) => a.date.localeCompare(b.date));
    const $set = Object.fromEntries(Object.entries(body).map(([k, v]) => [`${section}.${k}`, v]));
    await ClinicSettings.findOneAndUpdate({ clinic: req.clinicId }, { $set }, { upsert: true, new: true });
    invalidateClinic(req.clinicId);
    await logActivity(req, { action: `settings.${section}`, label: 'Changed settings', detail: section[0].toUpperCase() + section.slice(1) });
    res.json(await view(req));
  }),
);

/* ---------- images ---------- */
const SLOT = { logo: 'branding.logo', favicon: 'branding.favicon', banner: 'website.bannerImage', signature: 'documents.signature' };
const raw = express.raw({ type: () => true, limit: '3mb' });

r.post(
  '/images/:kind',
  requirePermission('settings.edit'),
  validate({ params: z.object({ kind: z.enum(Object.keys(SLOT)) }) }),
  raw,
  ah(async (req, res) => {
    const bytes = req.body instanceof Uint8Array ? req.body : null;
    const check = checkImage(bytes, req.params.kind);
    if (!check.ok) throw badRequest(check.error);
    const before = await ClinicSettings.findOne({ clinic: req.clinicId }).lean();
    const old = SLOT[req.params.kind].split('.').reduce((o, k) => o?.[k], before);
    const a = await saveAsset(req.db, { kind: req.params.kind, mime: check.mime, bytes, userId: req.user.id });
    await ClinicSettings.findOneAndUpdate({ clinic: req.clinicId }, { $set: { [SLOT[req.params.kind]]: a._id } }, { upsert: true });
    await removeAsset(req.db, old);
    invalidateClinic(req.clinicId);
    await logActivity(req, { action: 'settings.image', label: 'Changed image', detail: req.params.kind });
    res.status(201).json(await view(req));
  }),
);

r.delete(
  '/images/:kind',
  requirePermission('settings.edit'),
  validate({ params: z.object({ kind: z.enum(Object.keys(SLOT)) }) }),
  ah(async (req, res) => {
    const before = await ClinicSettings.findOne({ clinic: req.clinicId }).lean();
    const old = SLOT[req.params.kind].split('.').reduce((o, k) => o?.[k], before);
    await ClinicSettings.findOneAndUpdate({ clinic: req.clinicId }, { $unset: { [SLOT[req.params.kind]]: 1 } });
    await removeAsset(req.db, old);
    invalidateClinic(req.clinicId);
    await logActivity(req, { action: 'settings.image', label: 'Removed image', detail: req.params.kind });
    res.json(await view(req));
  }),
);

export default r;
