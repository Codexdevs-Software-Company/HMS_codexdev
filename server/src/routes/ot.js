import { Router } from 'express';
import { z } from 'zod';
import { ah, notFound, badRequest, conflict, addDays, newId } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { toPatient } from '../lib/serialize.js';
import { logActivity, nextRef } from '../services/activity.js';
import { createInvoice } from '../services/billing.js';

/**
 * Operation theatre bookings (with the safety checklist that must be complete before starting)
 * and the emergency room board (triage 1–5, notes, disposition). Module "ot".
 */
const r = Router();
for (const p of ['id', 'erId']) r.param(p, guardClinicId);
const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const hhmm = z.string().regex(/^\d{2}:\d{2}$/, 'Choose a time');
const ymdS = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date');
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const PPOP = { path: 'patient', select: 'name mrNumber phone gender dob ageYears allergies conditions bloodGroup' };

/** Before the first cut: what the WHO-style checklist requires. */
export const CHECKLIST = { consent: 'Consent signed', fasting: 'Fasting confirmed', siteMarked: 'Site marked', bloodArranged: 'Blood arranged (if needed)', allergiesChecked: 'Allergies checked' };
const REQUIRED = ['consent', 'siteMarked', 'allergiesChecked'];
export const missingChecks = (c = {}) => REQUIRED.filter((k) => !c[k]).map((k) => CHECKLIST[k]);

/** Two bookings clash when they share a theatre or a surgeon and their times overlap. */
export function clashes(list, b, skipId) {
  const s = mins(b.start);
  const e = s + b.durationMin;
  return list.filter((x) => String(x._id) !== String(skipId) && x.status !== 'cancelled' && x.date === b.date && (x.theatre === b.theatre || (b.surgeon && String(x.surgeon) === String(b.surgeon))) && mins(x.start) < e && s < mins(x.start) + x.durationMin);
}

const toOt = (b) => ({
  id: String(b._id),
  ref: b.ref,
  patient: b.patient?._id ? toPatient(b.patient) : null,
  surgeon: b.surgeon?._id ? { id: String(b.surgeon._id), name: b.surgeon.name } : null,
  anaesthetist: b.anaesthetist ?? '',
  procedure: b.procedure,
  theatre: b.theatre,
  date: b.date,
  start: b.start,
  durationMin: b.durationMin,
  anaesthesia: b.anaesthesia,
  status: b.status,
  checklist: { consent: false, fasting: false, siteMarked: false, bloodArranged: false, allergiesChecked: false, ...(b.checklist ?? {}) },
  missing: missingChecks(b.checklist),
  notes: b.notes ?? '',
  fee: b.fee ?? 0,
  admissionId: b.admission ? String(b.admission) : null,
});
const loadOt = async (req, id) => {
  const b = await req.db.OtBooking.findById(id).populate([PPOP, { path: 'surgeon', select: 'name' }]);
  if (!b) throw notFound('Booking not found');
  return b;
};

/* ---------- operation theatre ---------- */
r.get(
  '/bookings',
  requirePermission('ot.view'),
  validate({ query: z.object({ from: ymdS.optional(), days: z.coerce.number().int().min(1).max(31).default(7) }) }),
  ah(async (req, res) => {
    const from = req.q.from ?? req.today;
    const list = await req.db.OtBooking.find({ date: { $gte: from, $lte: addDays(from, req.q.days - 1) } }).sort({ date: 1, start: 1 }).populate([PPOP, { path: 'surgeon', select: 'name' }]).lean();
    res.json({ from, checklist: CHECKLIST, required: REQUIRED.map((k) => CHECKLIST[k]), items: list.map(toOt) });
  }),
);

const otBody = z.object({
  patientId: oid,
  surgeonId: oid.optional(),
  anaesthetist: z.string().trim().max(80).optional(),
  procedure: z.string().trim().min(3, 'Name the procedure').max(200),
  theatre: z.string().trim().min(1).max(40).default('OT 1'),
  date: ymdS,
  start: hhmm,
  durationMin: z.coerce.number().int().min(10, 'At least 10 minutes').max(720, 'At most 12 hours').default(60),
  anaesthesia: z.enum(['General', 'Spinal', 'Local', 'Sedation', 'Other']).default('General'),
  fee: z.coerce.number().min(0).max(10_000_000).default(0),
  admissionId: oid.optional(),
});
r.post(
  '/bookings',
  requirePermission('ot.create'),
  validate({ body: otBody }),
  ah(async (req, res) => {
    const b = req.body;
    if (b.date < req.today) throw badRequest('Choose today or a later date', { date: 'In the past' });
    const patient = await req.db.Patient.findOne({ _id: b.patientId, deletedAt: { $exists: false } }).lean();
    if (!patient) throw notFound('Patient not found');
    if (b.surgeonId && !(await req.db.Doctor.findById(b.surgeonId).lean())) throw badRequest('Choose a surgeon from the clinic');
    if (b.admissionId && !(await req.db.Admission.findOne({ _id: b.admissionId, patient: patient._id, status: 'admitted' }).lean())) throw badRequest('The patient is not admitted');
    const day = await req.db.OtBooking.find({ date: b.date }).lean();
    const hit = clashes(day, { ...b, surgeon: b.surgeonId })[0];
    if (hit) throw conflict(`${hit.theatre === b.theatre ? hit.theatre : 'The surgeon'} is booked ${hit.start}–${String(Math.floor((mins(hit.start) + hit.durationMin) / 60)).padStart(2, '0')}:${String((mins(hit.start) + hit.durationMin) % 60).padStart(2, '0')} (${hit.ref})`, { start: 'Clashes with another booking' });
    const doc = await req.db.OtBooking.create({ ref: await nextRef(req.clinicId, 'OT'), patient: patient._id, surgeon: b.surgeonId, anaesthetist: b.anaesthetist, procedure: b.procedure, theatre: b.theatre, date: b.date, start: b.start, durationMin: b.durationMin, anaesthesia: b.anaesthesia, fee: b.fee, admission: b.admissionId });
    await logActivity(req, { action: 'ot.book', label: 'Booked theatre', ref: doc.ref, detail: `${patient.name} · ${b.procedure} · ${b.date} ${b.start}` });
    res.status(201).json(toOt((await loadOt(req, doc._id)).toObject()));
  }),
);
r.patch(
  '/bookings/:id/checklist',
  requirePermission('ot.edit'),
  validate({ params: z.object({ id: oid }), body: z.object(Object.fromEntries(Object.keys(CHECKLIST).map((k) => [k, z.boolean().optional()]))) }),
  ah(async (req, res) => {
    const set = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined).map(([k, v]) => [`checklist.${k}`, v]));
    const cur = await req.db.OtBooking.findById(req.params.id).lean();
    if (!cur) throw notFound('Booking not found');
    if (cur.status !== 'scheduled') throw conflict('The checklist is locked once the operation has started');
    await req.db.OtBooking.updateOne({ _id: cur._id, status: 'scheduled' }, { $set: set });
    const b = await loadOt(req, req.params.id);
    await logActivity(req, { action: 'ot.checklist', label: 'Updated theatre checklist', ref: b.ref, detail: Object.entries(req.body).map(([k, v]) => `${CHECKLIST[k]}: ${v ? 'yes' : 'no'}`).join(', ') });
    res.json(toOt(b.toObject()));
  }),
);
r.post(
  '/bookings/:id/start',
  requirePermission('ot.edit'),
  validate({ params: z.object({ id: oid }) }),
  ah(async (req, res) => {
    const b = await req.db.OtBooking.findById(req.params.id).lean();
    if (!b) throw notFound('Booking not found');
    if (b.status !== 'scheduled') throw conflict(`This operation is ${b.status.replace('_', ' ')}`);
    const miss = missingChecks(b.checklist);
    if (miss.length) throw conflict(`Complete the checklist first: ${miss.join(', ')}`);
    const ok = await req.db.OtBooking.updateOne({ _id: b._id, status: 'scheduled' }, { $set: { status: 'in_progress' } });
    if (!ok.modifiedCount) throw conflict('Someone else just changed this booking');
    await logActivity(req, { action: 'ot.start', label: 'Operation started', ref: b.ref, detail: b.procedure });
    res.json(toOt((await loadOt(req, b._id)).toObject()));
  }),
);
r.post(
  '/bookings/:id/finish',
  requirePermission('ot.edit'),
  validate({ params: z.object({ id: oid }), body: z.object({ notes: z.string().trim().min(5, 'Write the operation notes').max(4000) }) }),
  ah(async (req, res) => {
    const ok = await req.db.OtBooking.updateOne({ _id: req.params.id, status: 'in_progress' }, { $set: { status: 'done', notes: req.body.notes } });
    if (!ok.modifiedCount) throw conflict('Only an operation in progress can be finished');
    const b = await req.db.OtBooking.findById(req.params.id).lean();
    // Theatre fee: to the stay for inpatients, otherwise a bill.
    if (b.fee > 0) {
      const adm = b.admission && (await req.db.Admission.findOne({ _id: b.admission, status: 'admitted' }).lean());
      if (adm) await req.db.Admission.updateOne({ _id: adm._id }, { $push: { charges: { _id: newId(), date: req.today, kind: 'ot', description: `Theatre ${b.ref}: ${b.procedure}`, amount: b.fee, byName: req.user.name } } });
      else await createInvoice(req, { patient: b.patient, items: [{ kind: 'ot', refId: b._id, description: `Theatre ${b.ref}: ${b.procedure}`, qty: 1, unitPrice: b.fee }] });
    }
    await logActivity(req, { action: 'ot.finish', label: 'Operation finished', ref: b.ref, detail: b.procedure });
    res.json(toOt((await loadOt(req, b._id)).toObject()));
  }),
);
r.post(
  '/bookings/:id/cancel',
  requirePermission('ot.edit'),
  validate({ params: z.object({ id: oid }), body: z.object({ reason: z.string().trim().min(3, 'Give a reason').max(200) }) }),
  ah(async (req, res) => {
    const ok = await req.db.OtBooking.updateOne({ _id: req.params.id, status: 'scheduled' }, { $set: { status: 'cancelled', notes: `Cancelled: ${req.body.reason}` } });
    if (!ok.modifiedCount) throw conflict('Only a scheduled operation can be cancelled');
    const b = await loadOt(req, req.params.id);
    await logActivity(req, { action: 'ot.cancel', label: 'Cancelled theatre booking', ref: b.ref, detail: req.body.reason });
    res.json(toOt(b.toObject()));
  }),
);

/* ---------- emergency ---------- */
export const TRIAGE = { 1: 'Immediate', 2: 'Very urgent', 3: 'Urgent', 4: 'Standard', 5: 'Non-urgent' };
const vitals = z.object({ bpSys: z.coerce.number().min(30).max(300).optional(), bpDia: z.coerce.number().min(10).max(200).optional(), pulse: z.coerce.number().min(10).max(300).optional(), spo2: z.coerce.number().min(30).max(100).optional(), tempC: z.coerce.number().min(25).max(45).optional(), gcs: z.coerce.number().int().min(3).max(15).optional() });
const toEr = (v) => ({
  id: String(v._id),
  ref: v.ref,
  patient: v.patient?._id ? toPatient(v.patient) : null,
  name: v.patient?.name ?? v.unknownName ?? 'Unknown',
  identified: Boolean(v.patient),
  arrivedAt: v.arrivedAt,
  triage: v.triage,
  triageLabel: TRIAGE[v.triage],
  complaint: v.complaint,
  vitals: v.vitals ?? {},
  notes: v.notes ?? [],
  doctor: v.doctor?._id ? { id: String(v.doctor._id), name: v.doctor.name } : null,
  status: v.status,
  disposition: v.disposition ?? '',
  closedAt: v.closedAt ?? null,
  fee: v.fee ?? 0,
});
const loadEr = async (req, id) => {
  const v = await req.db.ErVisit.findById(id).populate([PPOP, { path: 'doctor', select: 'name' }]);
  if (!v) throw notFound('Emergency visit not found');
  return v;
};

r.get(
  '/er',
  requirePermission('ot.view'),
  validate({ query: z.object({ status: z.enum(['open', 'closed']).default('open') }) }),
  ah(async (req, res) => {
    const open = req.q.status === 'open';
    const list = await req.db.ErVisit.find(open ? { status: { $in: ['waiting', 'in_treatment'] } } : { status: 'closed', closedAt: { $gte: new Date(Date.now() - 7 * 86400000) } })
      .sort(open ? { triage: 1, arrivedAt: 1 } : { closedAt: -1 })
      .limit(200)
      .populate([PPOP, { path: 'doctor', select: 'name' }])
      .lean();
    res.json({ triage: TRIAGE, items: list.map(toEr) });
  }),
);
r.post(
  '/er',
  requirePermission('ot.create'),
  validate({ body: z.object({ patientId: oid.optional(), unknownName: z.string().trim().max(80).optional(), triage: z.coerce.number().int().min(1, 'Choose a triage level').max(5), complaint: z.string().trim().min(2, 'What brought them in?').max(300), vitals: vitals.optional(), doctorId: oid.optional() }).refine((b) => b.patientId || b.unknownName, { message: 'Find the patient or describe them (e.g. “Unknown male, about 40”)', path: ['patientId'] }) }),
  ah(async (req, res) => {
    const b = req.body;
    const patient = b.patientId ? await req.db.Patient.findOne({ _id: b.patientId, deletedAt: { $exists: false } }).lean() : null;
    if (b.patientId && !patient) throw notFound('Patient not found');
    if (b.doctorId && !(await req.db.Doctor.findById(b.doctorId).lean())) throw badRequest('Choose a doctor from the clinic');
    const v = await req.db.ErVisit.create({ ref: await nextRef(req.clinicId, 'ER'), patient: patient?._id, unknownName: patient ? undefined : b.unknownName, triage: b.triage, complaint: b.complaint, vitals: b.vitals, doctor: b.doctorId, status: b.doctorId ? 'in_treatment' : 'waiting' });
    await logActivity(req, { action: 'er.arrive', label: 'Emergency arrival', ref: v.ref, detail: `${patient?.name ?? b.unknownName} · triage ${b.triage} · ${b.complaint}` });
    res.status(201).json(toEr((await loadEr(req, v._id)).toObject()));
  }),
);
r.patch(
  '/er/:erId',
  requirePermission('ot.edit'),
  validate({ params: z.object({ erId: oid }), body: z.object({ triage: z.coerce.number().int().min(1).max(5).optional(), vitals: vitals.optional(), doctorId: oid.optional(), patientId: oid.optional() }) }),
  ah(async (req, res) => {
    const v = await req.db.ErVisit.findById(req.params.erId);
    if (!v) throw notFound('Emergency visit not found');
    if (v.status === 'closed') throw conflict('This visit is closed');
    const b = req.body;
    if (b.triage) v.triage = b.triage;
    if (b.vitals) v.vitals = { ...(v.vitals?.toObject?.() ?? v.vitals ?? {}), ...b.vitals };
    if (b.doctorId) {
      if (!(await req.db.Doctor.findById(b.doctorId).lean())) throw badRequest('Choose a doctor from the clinic');
      v.doctor = b.doctorId;
      v.status = 'in_treatment';
    }
    if (b.patientId) {
      if (!(await req.db.Patient.findOne({ _id: b.patientId, deletedAt: { $exists: false } }).lean())) throw notFound('Patient not found');
      v.patient = b.patientId; // identified: the registered record replaces "Unknown…"
    }
    await v.save();
    await logActivity(req, { action: 'er.update', label: 'Updated emergency visit', ref: v.ref, detail: Object.keys(b).join(', ') });
    res.json(toEr((await loadEr(req, v._id)).toObject()));
  }),
);
r.post(
  '/er/:erId/notes',
  requirePermission('ot.edit'),
  validate({ params: z.object({ erId: oid }), body: z.object({ text: z.string().trim().min(2, 'Write the note').max(1000) }) }),
  ah(async (req, res) => {
    const ok = await req.db.ErVisit.updateOne({ _id: req.params.erId, status: { $ne: 'closed' } }, { $push: { notes: { _id: newId(), at: new Date(), byName: req.user.name, text: req.body.text } } });
    if (!ok.modifiedCount) throw conflict('This visit is closed');
    res.status(201).json(toEr((await loadEr(req, req.params.erId)).toObject()));
  }),
);
r.post(
  '/er/:erId/close',
  requirePermission('ot.edit'),
  validate({ params: z.object({ erId: oid }), body: z.object({ disposition: z.enum(['Discharged', 'Admitted', 'Referred', 'LAMA', 'Expired']), fee: z.coerce.number().min(0).max(10_000_000).default(0), note: z.string().trim().max(1000).optional() }) }),
  ah(async (req, res) => {
    const v = await req.db.ErVisit.findById(req.params.erId).lean();
    if (!v) throw notFound('Emergency visit not found');
    if (v.status === 'closed') throw conflict('This visit is already closed');
    if (req.body.fee > 0 && !v.patient) throw badRequest('Register the patient before charging a fee', { fee: 'Identify the patient first' });
    if (req.body.disposition === 'Admitted' && !v.patient) throw badRequest('Register the patient before admitting', { disposition: 'Identify the patient first' });
    const ok = await req.db.ErVisit.updateOne({ _id: v._id, status: { $ne: 'closed' } }, { $set: { status: 'closed', disposition: req.body.disposition, closedAt: new Date(), fee: req.body.fee }, ...(req.body.note ? { $push: { notes: { _id: newId(), at: new Date(), byName: req.user.name, text: req.body.note } } } : {}) });
    if (!ok.modifiedCount) throw conflict('This visit is already closed');
    if (req.body.fee > 0) await createInvoice(req, { patient: v.patient, items: [{ kind: 'emergency', refId: v._id, description: `Emergency ${v.ref}: ${v.complaint}`, qty: 1, unitPrice: req.body.fee }] });
    await logActivity(req, { action: 'er.close', label: 'Closed emergency visit', ref: v.ref, detail: req.body.disposition });
    res.json(toEr((await loadEr(req, v._id)).toObject()));
  }),
);

export default r;
