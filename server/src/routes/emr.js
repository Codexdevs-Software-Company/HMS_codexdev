import { Router } from 'express';
import { z } from 'zod';
import { ah, notFound, badRequest, conflict, escapeRegex, HttpError } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { toAppointment, toPatient, toEncounter, APPT_POPULATE } from '../lib/serialize.js';
import { logActivity, nextRef } from '../services/activity.js';
import { ICD10 } from '../data/icd10.js';
import { MEDICINES, FREQUENCIES, TIMINGS } from '../data/medicines.js';

/**
 * Consultations (EMR): vitals, notes, diagnosis and e-prescriptions.
 * emr.view reads, emr.edit records vitals (nurses), emr.create writes and signs consultations (doctors).
 * A doctor's login works only on their own patients. A signed consultation can't be changed.
 */
const r = Router();
r.param('apptId', guardClinicId);
r.param('id', guardClinicId);
const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');
const num = (min, max, label) => z.union([z.literal(''), z.null(), z.coerce.number().min(min, `Check ${label}`).max(max, `Check ${label}`)]).optional();

const vitals = z.object({
  bpSys: num(40, 300, 'the blood pressure'),
  bpDia: num(20, 200, 'the blood pressure'),
  pulse: num(20, 250, 'the pulse'),
  tempC: num(30, 45, 'the temperature (°C)'),
  weightKg: num(0.3, 400, 'the weight'),
  heightCm: num(20, 260, 'the height'),
  spo2: num(40, 100, 'SpO₂'),
  sugarMgDl: num(10, 1500, 'the blood sugar'),
  sugarType: z.enum(['', 'Random', 'Fasting', '2 hr after meal']).optional(),
});
const medLine = z.object({
  name: z.string().trim().min(1, 'Enter the medicine').max(120),
  strength: z.string().trim().max(40).optional(),
  form: z.string().trim().max(30).optional(),
  dose: z.string().trim().max(40).optional(),
  frequency: z.string().trim().max(60).optional(),
  timing: z.string().trim().max(40).optional(),
  durationDays: z.union([z.literal(''), z.null(), z.coerce.number().int().min(0).max(365)]).optional(),
  route: z.string().trim().max(30).optional(),
  instructionsEn: z.string().trim().max(300).optional(),
  instructionsUr: z.string().trim().max(300).optional(),
  quantity: z.string().trim().max(30).optional(),
});
const consultBody = z.object({
  vitals: vitals.optional(),
  complaint: z.string().trim().max(2000).optional(),
  history: z.string().trim().max(4000).optional(),
  examination: z.string().trim().max(4000).optional(),
  diagnoses: z.array(z.object({ code: z.string().trim().max(10).optional().default(''), text: z.string().trim().min(1).max(200) })).max(10).optional(),
  investigations: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  notes: z.string().trim().max(4000).optional(),
  rx: z.object({ items: z.array(medLine).max(30).optional(), advice: z.string().trim().max(2000).optional(), adviceUr: z.string().trim().max(2000).optional() }).optional(),
  followUpDate: z.union([z.literal(''), ymd]).optional(),
});

/** Empty strings and nulls in vitals become "not recorded". */
const cleanVitals = (v = {}) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== null && x !== undefined));
const cleanLine = (l) => ({ ...l, durationDays: l.durationDays === '' || l.durationDays === null ? undefined : l.durationDays });

/** Loads the appointment and checks this user may work on it. */
async function visit(req, apptId, { write = false } = {}) {
  const a = await req.db.Appointment.findById(apptId).populate(APPT_POPULATE);
  if (!a) throw notFound('Appointment not found');
  if (req.user.doctorId && String(a.doctor._id ?? a.doctor) !== req.user.doctorId) throw new HttpError(403, 'This patient is with another doctor.', { code: 'not_yours' });
  if (write && !['arrived', 'consult', 'done'].includes(a.status)) throw conflict('Check the patient in before starting the consultation');
  return a;
}

/** Everything the consultation screen needs: patient with alerts, this visit, and past visits. */
r.get(
  '/visit/:apptId',
  requirePermission('emr.view'),
  validate({ params: z.object({ apptId: oid }) }),
  ah(async (req, res) => {
    const a = await visit(req, req.params.apptId);
    const [patient, enc, past] = await Promise.all([
      req.db.Patient.findById(a.patient._id).lean(),
      req.db.Encounter.findOne({ appointment: a._id }).populate({ path: 'doctor', select: 'name title qualifications registrationNo' }).lean(),
      req.db.Encounter.find({ patient: a.patient._id, appointment: { $ne: a._id }, status: 'signed' }).sort({ date: -1 }).limit(10).populate({ path: 'doctor', select: 'name title qualifications registrationNo' }).lean(),
    ]);
    res.json({ appointment: toAppointment(a.toObject()), patient: toPatient(patient), encounter: toEncounter(enc), past: past.map(toEncounter) });
  }),
);

/** The visit's consultation record, created on first save. Signed records can't be changed. */
async function draftFor(req, a, { create = true } = {}) {
  let e = await req.db.Encounter.findOne({ appointment: a._id });
  if (e?.status === 'signed') throw conflict('This consultation is signed and can’t be changed');
  if (!e && create) e = await req.db.Encounter.create({ patient: a.patient._id, doctor: a.doctor._id ?? a.doctor, appointment: a._id, date: a.date });
  return e;
}

/** Saves the consultation as a draft. Opening it moves a waiting patient into consultation. */
r.put(
  '/visit/:apptId',
  requirePermission('emr.create'),
  validate({ params: z.object({ apptId: oid }), body: consultBody }),
  ah(async (req, res) => {
    const a = await visit(req, req.params.apptId, { write: true });
    const e = await draftFor(req, a);
    const b = req.body;
    for (const k of ['complaint', 'history', 'examination', 'diagnoses', 'investigations', 'notes', 'followUpDate']) if (b[k] !== undefined) e[k] = b[k];
    if (b.vitals) e.vitals = { ...(e.vitals?.toObject?.() ?? e.vitals ?? {}), ...cleanVitals(b.vitals) };
    if (b.rx) {
      if (b.rx.items) e.rx.items = b.rx.items.map(cleanLine);
      if (b.rx.advice !== undefined) e.rx.advice = b.rx.advice;
      if (b.rx.adviceUr !== undefined) e.rx.adviceUr = b.rx.adviceUr;
    }
    if (b.followUpDate && b.followUpDate <= a.date) throw badRequest('The follow-up date must be after today’s visit');
    await e.save();
    if (a.status === 'arrived') {
      a.status = 'consult';
      a.startedAt = new Date();
      await a.save();
    }
    await e.populate({ path: 'doctor', select: 'name title qualifications registrationNo' });
    res.json({ encounter: toEncounter(e.toObject()), appointmentStatus: a.status });
  }),
);

/** Vitals only, e.g. taken by a nurse before the doctor sees the patient. */
r.put(
  '/visit/:apptId/vitals',
  requirePermission('emr.edit'),
  validate({ params: z.object({ apptId: oid }), body: z.object({ vitals }) }),
  ah(async (req, res) => {
    const a = await visit(req, req.params.apptId, { write: true });
    const e = await draftFor(req, a);
    e.vitals = { ...(e.vitals?.toObject?.() ?? e.vitals ?? {}), ...cleanVitals(req.body.vitals) };
    await e.save();
    await logActivity(req, { action: 'emr.vitals', label: 'Recorded vitals', ref: a.ref, detail: a.patient?.name });
    res.json({ encounter: toEncounter(e.toObject()) });
  }),
);

/** Sign: gives the prescription its RX number, completes the visit, and locks the record. */
r.post(
  '/visit/:apptId/sign',
  requirePermission('emr.create'),
  validate({ params: z.object({ apptId: oid }) }),
  ah(async (req, res) => {
    const a = await visit(req, req.params.apptId, { write: true });
    const e = await draftFor(req, a, { create: false });
    if (!e) throw badRequest('Write the consultation before signing it');
    if (!e.diagnoses?.length && !e.complaint) throw badRequest('Add the complaint or a diagnosis before signing');
    if ((e.rx?.items || []).some((l) => !l.dose && !l.frequency)) throw badRequest('Each medicine needs a dose or how often to take it');
    e.status = 'signed';
    e.signedAt = new Date();
    e.signedBy = req.user.id;
    if (e.rx?.items?.length) e.rx.number = await nextRef(req.clinicId, 'RX');
    await e.save();
    if (a.status !== 'done') {
      a.status = 'done';
      a.completedAt = new Date();
      if (!a.startedAt) a.startedAt = e.createdAt;
      await a.save();
    }
    await logActivity(req, { action: 'emr.sign', label: 'Signed consultation', ref: e.rx.number || a.ref, detail: `${a.patient?.name} · ${(e.diagnoses || []).map((d) => d.text).join(', ') || e.complaint}` });
    await e.populate({ path: 'doctor', select: 'name title qualifications registrationNo' });
    res.json({ encounter: toEncounter(e.toObject()), appointment: toAppointment((await a.populate(APPT_POPULATE)).toObject()) });
  }),
);

/** One consultation with its patient, for printing or sharing the prescription. */
r.get(
  '/encounters/:id',
  requirePermission('emr.view'),
  validate({ params: z.object({ id: oid }) }),
  ah(async (req, res) => {
    const e = await req.db.Encounter.findById(req.params.id).populate({ path: 'doctor', select: 'name title qualifications registrationNo' }).lean();
    if (!e) throw notFound('Consultation not found');
    if (req.user.doctorId && String(e.doctor._id) !== req.user.doctorId && !req.user.permissions.includes('patients.view')) throw new HttpError(403, 'Not your patient');
    const p = await req.db.Patient.findById(e.patient).lean();
    res.json({ encounter: toEncounter(e), patient: toPatient(p) });
  }),
);
r.post(
  '/encounters/:id/printed',
  requirePermission('emr.view'),
  validate({ params: z.object({ id: oid }), body: z.object({ via: z.enum(['print', 'whatsapp']).default('print') }) }),
  ah(async (req, res) => {
    const e = await req.db.Encounter.findById(req.params.id);
    if (!e) throw notFound('Consultation not found');
    if (e.status !== 'signed') throw conflict('Sign the consultation before sharing the prescription');
    e.printedAt = new Date();
    await e.save();
    await logActivity(req, { action: `emr.${req.body.via}`, label: req.body.via === 'print' ? 'Printed prescription' : 'Shared prescription on WhatsApp', ref: e.rx?.number || '' });
    res.json({ ok: true });
  }),
);

/* ---------- lookups ---------- */
r.get(
  '/icd',
  requirePermission('emr.view'),
  validate({ query: z.object({ q: z.string().trim().max(60).default('') }) }),
  ah(async (req, res) => {
    const q = req.q.q.toLowerCase();
    if (!q) return res.json({ items: ICD10.slice(0, 15) });
    const words = q.split(/\s+/);
    const hits = ICD10.filter((d) => d.code.toLowerCase().startsWith(q) || words.every((w) => d.text.toLowerCase().includes(w)));
    res.json({ items: hits.slice(0, 15) });
  }),
);

r.get(
  '/medicines',
  requirePermission('emr.view'),
  validate({ query: z.object({ q: z.string().trim().max(60).default('') }) }),
  ah(async (req, res) => {
    const q = req.q.q.toLowerCase();
    const rx = q ? new RegExp(escapeRegex(q), 'i') : null;
    // Medicines this clinic already prescribed come first; then the starter list.
    const recent = await req.db.Encounter.find({ status: 'signed', 'rx.items.0': { $exists: true } }).sort({ signedAt: -1 }).limit(500).select('rx.items').lean();
    const counts = new Map();
    for (const l of recent.flatMap((e) => e.rx?.items || [])) {
      const k = `${l.name}|${l.strength || ''}|${l.form || ''}`;
      counts.set(k, { name: l.name, strength: l.strength || '', form: l.form || '', used: (counts.get(k)?.used || 0) + 1 });
    }
    const used = [...counts.values()].sort((x, y) => y.used - x.used);
    const seen = new Set();
    const all = [...used, ...MEDICINES];
    const items = all.filter((m) => {
      const key = `${m.name}|${m.strength}|${m.form}`.toLowerCase();
      if (seen.has(key) || (rx && !rx.test(m.name))) return false;
      seen.add(key);
      return true;
    });
    res.json({ items: items.slice(0, q ? 15 : 250), frequencies: FREQUENCIES, timings: TIMINGS });
  }),
);

/* ---------- templates and favourites (per doctor) ---------- */
function myDoctor(req, given) {
  const d = req.user.doctorId ?? given;
  if (!d) throw badRequest('Choose a doctor');
  return d;
}

r.get(
  '/templates',
  requirePermission('emr.view'),
  validate({ query: z.object({ doctor: oid.optional() }) }),
  ah(async (req, res) => {
    const doctor = myDoctor(req, req.q.doctor);
    const [list, d] = await Promise.all([req.db.RxTemplate.find({ doctor }).sort({ name: 1 }).lean(), req.db.Doctor.findById(doctor).select('favouriteMeds').lean()]);
    res.json({ templates: list.map((t) => ({ id: String(t._id), name: t.name, items: t.items, advice: t.advice || '' })), favourites: d?.favouriteMeds || [] });
  }),
);
r.post(
  '/templates',
  requirePermission('emr.create'),
  validate({ body: z.object({ doctor: oid.optional(), name: z.string().trim().min(2, 'Name the template').max(80), items: z.array(medLine).min(1, 'Add at least one medicine').max(30), advice: z.string().trim().max(2000).optional() }) }),
  ah(async (req, res) => {
    const doctor = myDoctor(req, req.body.doctor);
    if (!(await req.db.Doctor.exists({ _id: doctor }))) throw notFound('Doctor not found');
    const t = await req.db.RxTemplate.findOneAndUpdate({ doctor, name: req.body.name }, { $set: { items: req.body.items.map(cleanLine), advice: req.body.advice || '' } }, { new: true, upsert: true });
    await logActivity(req, { action: 'emr.template', label: 'Saved prescription template', detail: t.name });
    res.status(201).json({ id: String(t._id), name: t.name, items: t.items, advice: t.advice || '' });
  }),
);
r.delete(
  '/templates/:id',
  requirePermission('emr.create'),
  validate({ params: z.object({ id: oid }) }),
  ah(async (req, res) => {
    const t = await req.db.RxTemplate.findById(req.params.id);
    if (!t) throw notFound('Template not found');
    if (req.user.doctorId && String(t.doctor) !== req.user.doctorId) throw new HttpError(403, 'This is another doctor’s template');
    await req.db.RxTemplate.deleteOne({ _id: t._id });
    res.json({ ok: true });
  }),
);
r.put(
  '/favourites',
  requirePermission('emr.create'),
  validate({ body: z.object({ doctor: oid.optional(), items: z.array(medLine).max(50) }) }),
  ah(async (req, res) => {
    const doctor = myDoctor(req, req.body.doctor);
    const d = await req.db.Doctor.findById(doctor);
    if (!d) throw notFound('Doctor not found');
    d.favouriteMeds = req.body.items.map(cleanLine);
    await d.save();
    res.json({ favourites: d.favouriteMeds });
  }),
);

export default r;
