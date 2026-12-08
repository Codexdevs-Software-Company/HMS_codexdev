import { Router } from 'express';
import { z } from 'zod';
import { ah, notFound, badRequest, conflict, HttpError } from '../lib/http.js';
import { requirePermission, validate } from '../middleware/index.js';
import { toAppointment, APPT_POPULATE } from '../lib/serialize.js';
import { createWithRef, logActivity, nextToken } from '../services/activity.js';
import { onLeave } from '../services/slots.js';

/**
 * OPD: today's queue per doctor (tokens), walk-ins and the waiting-room screen.
 * A doctor's login sees only their own queue.
 */
const r = Router();
const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const QUEUE_STATUSES = ['conf', 'arrived', 'consult', 'done', 'noshow'];
const ORDER = { consult: 0, arrived: 1, conf: 2, done: 3, noshow: 4 };

/** A doctor may only look at their own queue; everyone else picks a doctor or "all". */
function doctorFilter(req, wanted) {
  if (req.user.doctorId) return req.user.doctorId;
  return wanted && wanted !== 'all' ? wanted : null;
}

r.get(
  '/queue',
  requirePermission('appointments.view'),
  validate({ query: z.object({ doctor: z.union([z.literal('all'), oid]).default('all') }) }),
  ah(async (req, res) => {
    const doctor = doctorFilter(req, req.q.doctor);
    const filter = { date: req.today, status: { $in: QUEUE_STATUSES }, ...(doctor ? { doctor } : {}) };
    const [items, doctors] = await Promise.all([
      req.db.Appointment.find(filter).populate(APPT_POPULATE).lean(),
      req.db.Doctor.find({ active: true, ...(req.user.doctorId ? { _id: req.user.doctorId } : {}) }).select('name department leaves').sort({ name: 1 }).lean(),
    ]);
    // In consultation first, then waiting by token, then booked-not-arrived by time, then finished.
    items.sort((a, b) => ORDER[a.status] - ORDER[b.status] || (a.token ?? 999) - (b.token ?? 999) || a.time.localeCompare(b.time));
    const count = (s) => items.filter((a) => a.status === s).length;
    res.json({
      date: req.today,
      mine: Boolean(req.user.doctorId),
      doctors: doctors.map((d) => ({ id: String(d._id), name: d.name, department: d.department || '', onLeave: Boolean(onLeave(d, req.today)) })),
      counts: { booked: count('conf'), waiting: count('arrived'), inConsultation: count('consult'), done: count('done'), noshow: count('noshow') },
      items: items.map(toAppointment),
    });
  }),
);

/** Walk-in: register at the desk and join the doctor's queue now, without taking a booking slot. */
r.post(
  '/walkin',
  requirePermission('appointments.create'),
  validate({ body: z.object({ patientId: oid, doctorId: z.string().regex(/^[a-f\d]{24}$/i, 'Choose a doctor'), treatmentId: z.string().regex(/^[a-f\d]{24}$/i, 'Choose a service'), note: z.string().trim().max(500).optional() }) }),
  ah(async (req, res) => {
    const b = req.body;
    const [patient, doctor, treatment] = await Promise.all([
      req.db.Patient.findOne({ _id: b.patientId, deletedAt: { $exists: false }, erasedAt: { $exists: false } }).lean(),
      req.db.Doctor.findById(b.doctorId).lean(),
      req.db.Treatment.findById(b.treatmentId).lean(),
    ]);
    if (!patient) throw notFound('Patient not found');
    if (!doctor?.active) throw badRequest('Choose an active doctor');
    if (!treatment?.active) throw badRequest('Choose an available service');
    const away = onLeave(doctor, req.today);
    if (away) throw conflict(`${doctor.name} is on leave today${away.reason ? ` (${away.reason})` : ''}. Choose another doctor.`);
    const already = await req.db.Appointment.findOne({ patient: patient._id, doctor: doctor._id, date: req.today, status: { $in: ['arrived', 'consult'] } }).lean();
    if (already) throw conflict(`${patient.name} is already in ${doctor.name}’s queue (token ${already.token}).`);
    const hm = `${String(req.now.getHours()).padStart(2, '0')}:${String(req.now.getMinutes()).padStart(2, '0')}`;
    const appt = await createWithRef(req.db, {
      patient: patient._id,
      doctor: doctor._id,
      treatment: treatment._id,
      treatmentName: treatment.name,
      date: req.today,
      time: hm,
      status: 'arrived',
      source: 'Walk-in',
      walkIn: true,
      slotBooked: false,
      checkedInAt: new Date(),
      token: await nextToken(req.clinicId, doctor._id, req.today),
      fee: treatment.fee,
      payment: { status: 'due' },
      staffNotes: b.note ? [{ text: b.note, by: req.user.name }] : [],
    });
    await logActivity(req, { action: 'opd.walkin', label: 'Walk-in added to queue', ref: appt.ref, detail: `${patient.name} · ${doctor.name} · token ${appt.token}` });
    res.status(201).json(toAppointment(await appt.populate(APPT_POPULATE)));
  }),
);

/** Call the next waiting patient (doctor's "Next patient" button). */
r.post(
  '/next',
  requirePermission('emr.create'),
  validate({ body: z.object({ doctorId: oid.optional() }) }),
  ah(async (req, res) => {
    const doctor = req.user.doctorId ?? req.body.doctorId;
    if (!doctor) throw badRequest('Choose a doctor');
    const busy = await req.db.Appointment.findOne({ doctor, date: req.today, status: 'consult' }).lean();
    if (busy) throw conflict('Finish the current consultation first');
    const next = await req.db.Appointment.findOne({ doctor, date: req.today, status: 'arrived' }).sort({ token: 1 });
    if (!next) throw notFound('No one is waiting');
    next.status = 'consult';
    next.startedAt = new Date();
    await next.save();
    await next.populate(APPT_POPULATE);
    await logActivity(req, { action: 'appointment.start', label: 'Consultation started', ref: next.ref, detail: `${next.patient?.name} · token ${next.token}` });
    res.json(toAppointment(next.toObject()));
  }),
);

/**
 * Waiting-room screen: who is with each doctor now and who is next.
 * Shows token numbers and first names only, so it can face the waiting room.
 */
r.get(
  '/display',
  requirePermission('appointments.view'),
  ah(async (req, res) => {
    const [items, doctors] = await Promise.all([
      req.db.Appointment.find({ date: req.today, status: { $in: ['arrived', 'consult'] } }).populate({ path: 'patient', select: 'name' }).sort({ token: 1 }).lean(),
      req.db.Doctor.find({ active: true }).select('name department leaves').sort({ name: 1 }).lean(),
    ]);
    const short = (n = '') => {
      const [first, last] = n.trim().split(/\s+/);
      return last ? `${first} ${last[0]}.` : first || '';
    };
    const board = doctors
      .filter((d) => !onLeave(d, req.today))
      .map((d) => {
        const mine = items.filter((a) => String(a.doctor) === String(d._id));
        const now = mine.find((a) => a.status === 'consult');
        return {
          id: String(d._id),
          name: d.name,
          department: d.department || '',
          now: now ? { token: now.token, name: short(now.patient?.name) } : null,
          next: mine.filter((a) => a.status === 'arrived').slice(0, 5).map((a) => ({ token: a.token, name: short(a.patient?.name) })),
          waiting: mine.filter((a) => a.status === 'arrived').length,
        };
      })
      .filter((d) => d.now || d.waiting);
    res.json({ date: req.today, time: req.now.toTimeString().slice(0, 5), clinic: req.user.clinic.name, board });
  }),
);

export default r;
