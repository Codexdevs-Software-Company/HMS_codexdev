import { Router } from 'express';
import { notifyPatient } from '../services/notify.js';
import { z } from 'zod';
import { STATUSES, SOURCES, PAY_METHODS, ACTIVE_STATUSES } from '../models/index.js';
import { ah, notFound, badRequest, conflict, escapeRegex, addDays, money, HttpError } from '../lib/http.js';
import { guardClinicId, requireModule, requirePermission, validate } from '../middleware/index.js';
import { toAppointment, APPT_POPULATE } from '../lib/serialize.js';
import { planAction, planRevert, paymentAfter } from '../services/transitions.js';
import { clinicFreeSlots } from '../services/slots.js';
import { createWithRef, logActivity, nextMr, nextToken } from '../services/activity.js';
import { sendCsv } from '../services/csv.js';

const r = Router();
// Ids from another clinic get 403 (and are logged); see middleware guardClinicId.
r.param('id', guardClinicId);
const id = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') });
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeStr = z.string().regex(/^\d{2}:\d{2}$/);
const phone = z.string().trim().transform((v) => v.replace(/[^\d+]/g, '')).pipe(z.string().regex(/^(\+92|0092|92|0)?3\d{9}$/, 'Enter a valid mobile number, e.g. 0300 1234567'));

/* ---------- list + filters ---------- */
const listQuery = z.object({
  q: z.string().trim().max(80).optional().default(''),
  range: z.enum(['today', 'upcoming', 'past30', 'all', 'custom']).default('upcoming'),
  from: dateStr.optional(),
  to: dateStr.optional(),
  status: z.enum(['any', 'decide', ...STATUSES]).default('any'),
  doctor: z.string().optional().default('all'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
});

async function buildFilter(req, { q, range, from, to, status, doctor }) {
  const today = req.today;
  const f = {};
  if (range === 'today') f.date = today;
  if (range === 'upcoming') f.date = { $gte: today };
  if (range === 'past30') f.date = { $gte: addDays(today, -30), $lt: today };
  if (range === 'custom') f.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  if (status === 'decide') f.$or = [{ status: 'await' }, { 'moveRequest.date': { $exists: true, $ne: null } }];
  else if (status !== 'any') f.status = status;
  if (req.user.doctorId) f.doctor = req.user.doctorId; // a doctor's login sees only their own patients
  else if (doctor !== 'all') f.doctor = doctor;
  if (q) {
    if (/^bk-?\d+$/i.test(q)) f.ref = q.toUpperCase().replace(/^BK-?/, 'BK-');
    else {
      const rx = new RegExp(escapeRegex(q), 'i');
      const digits = q.replace(/\D/g, '');
      const pats = await req.db.Patient.find({ $or: [{ name: rx }, { email: rx }, ...(digits.length >= 4 ? [{ phone: new RegExp(escapeRegex(digits)) }] : [])] }).select('_id').limit(500).lean();
      f.patient = { $in: pats.map((p) => p._id) };
    }
  }
  return f;
}

r.get(
  '/',
  requirePermission('appointments.view'),
  validate({ query: listQuery }),
  ah(async (req, res) => {
    const filter = await buildFilter(req, req.q);
    const sort = req.q.range === 'past30' ? { date: -1, time: -1 } : { date: 1, time: 1 };
    const [items, total] = await Promise.all([
      req.db.Appointment.find(filter).sort(sort).skip((req.q.page - 1) * req.q.limit).limit(req.q.limit).populate(APPT_POPULATE).lean(),
      req.db.Appointment.countDocuments(filter),
    ]);
    res.json({ items: items.map(toAppointment), total, page: req.q.page, pages: Math.max(1, Math.ceil(total / req.q.limit)) });
  }),
);

r.get(
  '/export.csv',
  requirePermission('appointments.view'),
  validate({ query: listQuery }),
  ah(async (req, res) => {
    const items = await req.db.Appointment.find(await buildFilter(req, req.q)).sort({ date: 1, time: 1 }).limit(10000).populate(APPT_POPULATE).lean();
    await logActivity(req, { action: 'report.export', label: 'Exported CSV', detail: `Appointments · ${items.length} rows` });
    sendCsv(res, `appointments-${req.today}.csv`, [
      ['Ref', 'Date', 'Time', 'Patient', 'Phone', 'Treatment', 'Doctor', 'Source', 'Status', 'Fee', 'Payment', 'Method'],
      ...items.map((a) => [a.ref, a.date, a.time, a.patient?.name, a.patient?.phone, a.treatmentName, a.doctor?.name, a.source, a.status, a.fee, a.payment?.status, a.payment?.method ?? '']),
    ]);
  }),
);

/** Requests that need a decision (new bookings and move requests), oldest first. */
r.get(
  '/requests',
  requirePermission('appointments.view'),
  ah(async (req, res) => {
    const today = req.today;
    const [fresh, moves] = await Promise.all([
      req.db.Appointment.find({ status: 'await', date: { $gte: today } }).sort({ requestedAt: 1 }).populate(APPT_POPULATE).lean(),
      req.db.Appointment.find({ 'moveRequest.date': { $exists: true, $ne: null }, status: { $in: ['conf', 'await'] } }).sort({ 'moveRequest.requestedAt': 1 }).populate(APPT_POPULATE).lean(),
    ]);
    // Flag returning patients (have a completed visit before).
    const ids = [...new Set([...fresh, ...moves].map((a) => a.patient?._id))];
    const returning = new Set((await req.db.Appointment.distinct('patient', { patient: { $in: ids }, status: 'done' })).map(String));
    const map = (a) => ({ ...toAppointment(a), returningPatient: returning.has(String(a.patient?._id)) });
    res.json({ new: fresh.map(map), moves: moves.map(map) });
  }),
);

r.get(
  '/:id',
  requirePermission('appointments.view'),
  validate({ params: id }),
  ah(async (req, res) => {
    const a = await req.db.Appointment.findOne({ _id: req.params.id, ...(req.user.doctorId ? { doctor: req.user.doctorId } : {}) }).populate(APPT_POPULATE).lean();
    if (!a) throw notFound('Appointment not found');
    res.json(toAppointment(a));
  }),
);

/* ---------- create (desk / phone booking) ---------- */
const createBody = z
  .object({
    patientId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    newPatient: z.object({ name: z.string().trim().min(2, 'Enter the patient’s full name').max(80), phone }).optional(),
    doctorId: z.string().regex(/^[a-f\d]{24}$/i, 'Choose a doctor'),
    treatmentId: z.string().regex(/^[a-f\d]{24}$/i, 'Choose a treatment'),
    date: dateStr,
    time: timeStr,
    source: z.enum(SOURCES).default('Phone'),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.patientId || v.newPatient, { message: 'Find the patient, or add a new one', path: ['patient'] });

r.post(
  '/',
  requirePermission('appointments.create'),
  validate({ body: createBody }),
  ah(async (req, res) => {
    const b = req.body;
    const [doctor, treatment] = await Promise.all([req.db.Doctor.findById(b.doctorId).lean(), req.db.Treatment.findById(b.treatmentId).lean()]);
    if (!doctor?.active) throw badRequest('Choose an active doctor');
    if (!treatment?.active) throw badRequest('Choose an available treatment');
    const booked = await req.db.Appointment.find({ doctor: doctor._id, date: b.date, status: { $in: ACTIVE_STATUSES } }).distinct('time');
    if (!clinicFreeSlots(req, doctor, b.date, booked).includes(b.time)) throw conflict('That time is not free. Choose another time.');

    let patient = b.patientId ? await req.db.Patient.findById(b.patientId) : null;
    if (!patient && b.newPatient) {
      patient = await req.db.Patient.create({ name: b.newPatient.name, phone: b.newPatient.phone, firstContact: b.source, mrNumber: await nextMr(req.clinicId) });
      await logActivity(req, { action: 'patient.add', label: 'Added patient', detail: patient.name });
    }
    if (!patient) throw badRequest('Patient not found');

    const appt = await createWithRef(req.db, {
      patient: patient._id,
      doctor: doctor._id,
      treatment: treatment._id,
      treatmentName: treatment.name,
      date: b.date,
      time: b.time,
      status: 'conf',
      source: b.source,
      video: treatment.video,
      fee: treatment.fee,
      payment: { status: 'due' },
      staffNotes: b.note ? [{ text: b.note, by: req.user.name }] : [],
    });
    await logActivity(req, { action: 'appointment.book', label: 'Booked', ref: appt.ref, detail: `${patient.name} · ${treatment.name}` });
    res.status(201).json(toAppointment(await appt.populate(APPT_POPULATE)));
  }),
);

/* ---------- status actions + undo ---------- */
async function load(req, idStr) {
  const a = await req.db.Appointment.findById(idStr).populate(APPT_POPULATE);
  if (!a) throw notFound('Appointment not found');
  return a;
}
const detail = (a) => `${a.patient?.name} · ${a.treatmentName}`;

r.post(
  '/:id/actions/:action',
  requirePermission('appointments.edit'),
  validate({ params: id.extend({ action: z.enum(['approve', 'reject', 'arrive', 'start', 'complete', 'noshow', 'cancel']) }), body: z.object({ reason: z.string().trim().max(200).optional() }) }),
  ah(async (req, res) => {
    const a = await load(req, req.params.id);
    const plan = planAction(a.status, req.params.action);
    if (!plan.ok) throw conflict(plan.error);
    if (plan.to === 'arrived' && a.date > req.today) throw conflict('Patients can be checked in on the day of their visit');
    if (plan.to === 'consult' && req.user.doctorId && String(a.doctor._id ?? a.doctor) !== req.user.doctorId) throw new HttpError(403, 'This patient is in another doctor’s queue.');
    const previous = a.status;
    a.status = plan.to;
    a.payment = paymentAfter(plan.to, a.payment?.toObject?.() ?? a.payment);
    if (plan.to === 'rej') a.rejectReason = req.body.reason || '';
    // OPD: a queue token at check-in, and times for the waiting list and reports.
    if (plan.to === 'arrived') {
      a.checkedInAt = new Date();
      if (!a.token) a.token = await nextToken(req.clinicId, a.doctor._id ?? a.doctor, a.date);
    }
    if (plan.to === 'consult') a.startedAt = new Date();
    if (plan.to === 'done') a.completedAt = new Date();
    await a.save();
    await logActivity(req, { action: plan.code, label: plan.label, ref: a.ref, detail: `${detail(a)}${req.body.reason ? ` · ${req.body.reason}` : ''}` });
    // WhatsApp/SMS confirmation; never blocks the approval (notifyPatient does not throw).
    if (plan.to === 'conf' && a.patient?.phone) await notifyPatient(req, a.patient, 'appointment_confirmed', { date: a.date, time: a.time, doctor: a.doctor?.name ?? 'the doctor', ref: a.ref });
    res.json({ appointment: toAppointment(a.toObject()), previous });
  }),
);

r.post(
  '/:id/revert',
  requirePermission('appointments.edit'),
  validate({ params: id, body: z.object({ to: z.enum(STATUSES) }) }),
  ah(async (req, res) => {
    const a = await load(req, req.params.id);
    const plan = planRevert(a.status, req.body.to);
    if (!plan.ok) throw conflict(plan.error);
    const from = a.status;
    a.status = plan.to;
    a.payment = paymentAfter(plan.to, a.payment?.toObject?.() ?? a.payment);
    await a.save();
    await logActivity(req, { action: plan.code, label: plan.label, ref: a.ref, detail: `${from} → ${plan.to} · ${detail(a)}` });
    res.json({ appointment: toAppointment(a.toObject()) });
  }),
);

/* ---------- move requests ---------- */
r.post(
  '/:id/move/:decision',
  requirePermission('appointments.edit'),
  validate({ params: id.extend({ decision: z.enum(['approve', 'decline', 'undo']) }), body: z.object({ previous: z.object({ date: dateStr, time: timeStr, move: z.object({ date: dateStr, time: timeStr }) }).optional() }) }),
  ah(async (req, res) => {
    const a = await load(req, req.params.id);
    if (req.params.decision === 'undo') {
      const p = req.body.previous;
      if (!p) throw badRequest('Nothing to undo');
      a.date = p.date;
      a.time = p.time;
      a.moveRequest = { date: p.move.date, time: p.move.time, requestedAt: new Date() };
      await a.save();
      await logActivity(req, { action: 'appointment.revert', label: 'Undid change', ref: a.ref, detail: `Move request restored · ${detail(a)}` });
      return res.json({ appointment: toAppointment(a.toObject()) });
    }
    if (!a.moveRequest?.date) throw conflict('There is no move request on this appointment');
    const previous = { date: a.date, time: a.time, move: { date: a.moveRequest.date, time: a.moveRequest.time } };
    if (req.params.decision === 'approve') {
      const clash = await req.db.Appointment.exists({ _id: { $ne: a._id }, doctor: a.doctor._id, date: a.moveRequest.date, time: a.moveRequest.time, status: { $in: ACTIVE_STATUSES } });
      if (clash) throw conflict('The requested time has been taken. Decline, or call the patient.');
      a.date = a.moveRequest.date;
      a.time = a.moveRequest.time;
    }
    a.moveRequest = undefined;
    await a.save();
    await logActivity(req, {
      action: req.params.decision === 'approve' ? 'appointment.move' : 'appointment.move.decline',
      label: req.params.decision === 'approve' ? 'Approved move' : 'Declined move',
      ref: a.ref,
      detail: detail(a),
    });
    res.json({ appointment: toAppointment(a.toObject()), previous });
  }),
);

/* ---------- payments ---------- */
r.post(
  '/:id/payment',
  requirePermission('billing.create'),
  requireModule('billing'),
  validate({ params: id, body: z.object({ amount: z.coerce.number().positive('Enter the amount received').max(10_000_000), method: z.enum(PAY_METHODS) }) }),
  ah(async (req, res) => {
    const a = await load(req, req.params.id);
    if (!['done', 'arrived', 'conf'].includes(a.status)) throw conflict('Payments can be recorded for confirmed, arrived or completed visits');
    if (a.payment?.status === 'paid') throw conflict('This visit is already paid');
    if (a.status !== 'done') a.status = 'done';
    a.payment = { status: 'paid', amount: req.body.amount, method: req.body.method, paidAt: new Date(), recordedBy: req.user.id };
    await a.save();
    await logActivity(req, { action: 'payment.record', label: 'Recorded payment', ref: a.ref, detail: `${a.patient?.name} · ${money(req.body.amount, req.settings.regional.currency)} · ${req.body.method}` });
    res.json({ appointment: toAppointment(a.toObject()) });
  }),
);

r.post(
  '/:id/payment/waive',
  requirePermission('billing.edit'),
  requireModule('billing'),
  validate({ params: id, body: z.object({ reason: z.string().trim().min(3, 'Give a reason').max(200) }) }),
  ah(async (req, res) => {
    const a = await load(req, req.params.id);
    if (a.status !== 'done' || a.payment?.status !== 'pending') throw conflict('Only unpaid completed visits can be waived');
    a.payment = { ...a.payment.toObject(), status: 'waived' };
    await a.save();
    await logActivity(req, { action: 'payment.waive', label: 'Waived fee', ref: a.ref, detail: `${a.patient?.name} · ${req.body.reason}` });
    res.json({ appointment: toAppointment(a.toObject()) });
  }),
);

// Voiding a recorded payment is an admin-only correction.
r.post(
  '/:id/payment/void',
  requirePermission('billing.delete'),
  requireModule('billing'),
  validate({ params: id, body: z.object({ reason: z.string().trim().min(3, 'Give a reason').max(200) }) }),
  ah(async (req, res) => {
    const a = await load(req, req.params.id);
    if (a.payment?.status !== 'paid') throw conflict('There is no payment to void');
    const old = a.payment.amount;
    a.payment = { status: 'pending' };
    await a.save();
    await logActivity(req, { action: 'payment.void', label: 'Voided payment', ref: a.ref, detail: `${money(old, req.settings.regional.currency)} · ${req.body.reason}` });
    res.json({ appointment: toAppointment(a.toObject()) });
  }),
);

/* ---------- staff note ---------- */
r.post(
  '/:id/notes',
  requirePermission('appointments.edit'),
  validate({ params: id, body: z.object({ text: z.string().trim().min(1, 'Write a note first').max(1000) }) }),
  ah(async (req, res) => {
    const a = await load(req, req.params.id);
    a.staffNotes.push({ text: req.body.text, by: req.user.name });
    await a.save();
    await logActivity(req, { action: 'appointment.note', label: 'Staff note', ref: a.ref, detail: req.body.text.slice(0, 80) });
    res.json({ appointment: toAppointment(a.toObject()) });
  }),
);

export default r;
