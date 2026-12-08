import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config.js';
import { ah, HttpError, badRequest } from '../lib/http.js';
import { validate, attachClinic } from '../middleware/index.js';
import { notifyPatient, intl } from '../services/notify.js';
import { logActivity } from '../services/activity.js';

/**
 * Patient portal on the clinic's own website. A patient signs in with their mobile number and a
 * one-time code sent by WhatsApp/SMS, then sees every patient record registered under that number
 * at this clinic (a parent sees their children): appointments, prescriptions, verified lab
 * reports and bills. Read-only. Off by default; the Super Admin switches it on per clinic.
 */
const r = Router();
const COOKIE = 'hms_portal';
const HOURS = 12;
const OTP_MINUTES = 10;
const MAX_ATTEMPTS = 5;

const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many codes requested. Please wait 15 minutes or call the clinic.' } });
const verifyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many tries. Please wait 15 minutes.' } });

const phone = z.string().trim().transform((v) => v.replace(/[^\d+]/g, '')).pipe(z.string().regex(/^(\+92|0092|92|0)?3\d{9}$/, 'Enter a valid mobile number'));
/** Every way the same Pakistani mobile may have been typed at registration. */
const variants = (p) => {
  const n = intl(p); // 923001234567
  const local = `0${n.slice(2)}`;
  return [n, `+${n}`, local, `${local.slice(0, 4)}-${local.slice(4)}`, `${local.slice(0, 4)} ${local.slice(4)}`];
};

r.use(
  ah(async (req, _res, next) => {
    if (!req.site || req.site.clinic.status === 'deleted') throw new HttpError(404, 'Clinic not found');
    if (req.site.clinic.status !== 'active') throw new HttpError(503, 'This clinic’s website is temporarily unavailable.');
    await attachClinic(req, req.site.clinic._id);
    if (!req.settings.modules.portal) throw new HttpError(403, 'The patient portal is not available at this clinic.', { code: 'module' });
    next();
  }),
);

r.post(
  '/otp',
  otpLimiter,
  validate({ body: z.object({ phone }) }),
  ah(async (req, res) => {
    const n = intl(req.body.phone);
    const patients = await req.db.Patient.find({ phone: { $in: variants(n) } }).sort({ createdAt: 1 }).lean();
    const code = String(globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
    // The same answer whether or not the number is registered, so the form can't be used to find patients.
    if (patients.length) {
      await req.db.PortalOtp.create({ phone: n, codeHash: await bcrypt.hash(code, 8), expiresAt: new Date(Date.now() + OTP_MINUTES * 60000) });
      await notifyPatient(req, patients[0], 'portal_otp', { code }, { force: true });
    }
    res.json({ ok: true, minutes: OTP_MINUTES, ...(config.isProd || !patients.length ? {} : { devCode: code }) });
  }),
);

r.post(
  '/verify',
  verifyLimiter,
  validate({ body: z.object({ phone, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }) }),
  ah(async (req, res) => {
    const n = intl(req.body.phone);
    const otp = await req.db.PortalOtp.findOne({ phone: n, used: false }).sort({ createdAt: -1 });
    const wrong = () => badRequest('That code is wrong or has expired. Ask for a new one.', { code: 'Wrong or expired code' });
    if (!otp || otp.expiresAt < new Date() || otp.attempts >= MAX_ATTEMPTS) throw wrong();
    // Count the try before checking, so parallel guesses can't get round the limit.
    const counted = await req.db.PortalOtp.updateOne({ _id: otp._id, attempts: { $lt: MAX_ATTEMPTS }, used: false }, { $inc: { attempts: 1 } });
    if (!counted.modifiedCount) throw wrong();
    if (!(await bcrypt.compare(req.body.code, otp.codeHash))) throw wrong();
    const taken = await req.db.PortalOtp.updateOne({ _id: otp._id, used: false }, { $set: { used: true } });
    if (!taken.modifiedCount) throw wrong();
    const token = jwt.sign({ portal: 'patient', clinic: req.clinicId, phone: n }, config.JWT_SECRET, { expiresIn: `${HOURS}h` });
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: HOURS * 3600 * 1000, path: '/' });
    const first = await req.db.Patient.findOne({ phone: { $in: variants(n) } }).lean();
    await logActivity(req, { actorName: first?.name ?? 'Patient', action: 'portal.signin', label: 'Patient signed in to the portal', detail: `…${n.slice(-4)}` });
    res.json({ ok: true });
  }),
);

r.post('/logout', (req, res) => {
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

/** The signed-in phone number, checked against this clinic. */
function portalPhone(req) {
  const t = req.cookies?.[COOKIE];
  if (!t) return null;
  try {
    const p = jwt.verify(t, config.JWT_SECRET);
    return p.portal === 'patient' && p.clinic === req.clinicId ? p.phone : null;
  } catch {
    return null;
  }
}

r.get(
  '/me',
  ah(async (req, res) => {
    const n = portalPhone(req);
    if (!n) throw new HttpError(401, 'Please sign in', { code: 'portal' });
    const patients = await req.db.Patient.find({ phone: { $in: variants(n) } }).sort({ createdAt: 1 }).lean();
    if (!patients.length) throw new HttpError(401, 'Please sign in', { code: 'portal' });
    const ids = patients.map((p) => p._id);
    const mods = req.settings.modules;
    const [appts, encounters, labs, invoices] = await Promise.all([
      req.db.Appointment.find({ patient: { $in: ids }, status: { $nin: ['rej'] } }).sort({ date: -1, time: -1 }).limit(60).populate({ path: 'doctor', select: 'name' }).lean(),
      mods.emr === false ? [] : req.db.Encounter.find({ patient: { $in: ids }, status: 'signed' }).sort({ date: -1 }).limit(30).populate({ path: 'doctor', select: 'name' }).lean(),
      mods.lab === false ? [] : req.db.LabOrder.find({ patient: { $in: ids }, status: { $in: ['in_progress', 'resulted', 'verified'] } }).sort({ date: -1 }).limit(30).lean(),
      mods.billing === false ? [] : req.db.Invoice.find({ patient: { $in: ids }, status: { $ne: 'void' } }).sort({ date: -1 }).limit(30).lean(),
    ]);
    const mine = (list, pid) => list.filter((x) => String(x.patient) === String(pid) || String(x.patient?._id) === String(pid));
    res.json({
      clinic: { name: req.clinic.name, phone: req.settings.contact?.phones?.[0] || req.settings.contact?.whatsapp || '' },
      phoneEnding: n.slice(-4),
      patients: patients.map((p) => ({
        id: String(p._id),
        name: p.name,
        mrNumber: p.mrNumber,
        dob: p.dob,
        gender: p.gender,
        allergies: p.allergies ?? [],
        appointments: mine(appts, p._id).map((a) => ({ ref: a.ref, date: a.date, time: a.time, doctor: a.doctor?.name, service: a.treatmentName, status: a.status, upcoming: a.date >= req.today && ['await', 'conf'].includes(a.status) })),
        prescriptions: mine(encounters, p._id).map((e) => ({ number: e.rx?.number, date: e.date, doctor: e.doctor?.name, diagnoses: (e.diagnoses ?? []).map((d) => d.text), items: (e.rx?.items ?? []).map((m) => ({ name: m.name, dose: m.dose, frequency: m.frequency, durationDays: m.durationDays, instructions: m.instructionsEn, instructionsUr: m.instructionsUr })), advice: e.rx?.advice, followUp: e.followUpDate })),
        labReports: mine(labs, p._id).map((o) => ({
          ref: o.ref,
          date: o.date,
          tests: o.items
            .filter((i) => i.status === 'verified')
            .map((i) => ({ name: i.name, verifiedAt: i.verifiedAt, comment: i.comment || '', results: (i.results ?? []).map((x) => ({ name: x.name, unit: x.unit, value: x.value, flag: x.flag, ref: x.refText })) })),
        })).filter((o) => o.tests.length),
        bills: mine(invoices, p._id).map((i) => ({ ref: i.ref, date: i.date, total: i.total, paid: i.paid - (i.refunded || 0), balance: i.balance, status: i.status, items: i.items.map((x) => x.description) })),
      })),
    });
  }),
);

export default r;
