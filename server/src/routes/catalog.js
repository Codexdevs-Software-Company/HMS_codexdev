import { Router } from 'express';
import express from 'express';
import { checkImage } from '../services/images.js';
import { saveAsset, removeAsset } from '../services/storage.js';
import { z } from 'zod';
import { ACTIVE_STATUSES } from '../models/index.js';
import { ah, notFound, conflict, badRequest, money } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { toDoctor, toTreatment } from '../lib/serialize.js';
import { hoursSummary } from '../services/slots.js';
import { logActivity } from '../services/activity.js';

const r = Router();
// Ids from another clinic get 403 (and are logged); see middleware guardClinicId.
r.param('id', guardClinicId);
const id = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') });
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

/* ---------- doctors ---------- */
const doctorBody = z.object({
  name: z.string().trim().min(2, 'Enter the doctor’s name').max(80),
  title: z.string().trim().max(80).optional(),
  department: z.string().trim().max(60).optional(),
  qualifications: z.string().trim().max(200).optional(),
  registrationNo: z.string().trim().max(40).optional(),
  bio: z.string().trim().max(2000).optional(),
  onlineBooking: z.boolean().optional(),
  active: z.boolean().optional(),
  treatments: z.array(z.string().regex(/^[a-f\d]{24}$/i)).optional(),
  slotMinutes: z.coerce.number().int().min(5).max(120).optional(),
});


/** Treatments listed on a doctor must belong to the same clinic. */
async function checkTreatments(req) {
  const ids = req.body.treatments;
  if (ids?.length && (await req.db.Treatment.countDocuments({ _id: { $in: ids } })) !== new Set(ids).size) throw badRequest('Choose treatments from this clinic’s list');
}

r.get(
  '/doctors',
  requirePermission('doctors.view'),
  ah(async (req, res) => {
    const list = await req.db.Doctor.find().sort({ active: -1, name: 1 }).lean();
    res.json(list.map((d) => ({ ...toDoctor(d), hoursSummary: hoursSummary(d.hours) })));
  }),
);
r.post(
  '/doctors',
  requirePermission('doctors.create'),
  validate({ body: doctorBody }),
  ah(async (req, res) => {
    await checkTreatments(req);
    const d = await req.db.Doctor.create(req.body);
    await logActivity(req, { action: 'doctor.add', label: 'Added doctor', detail: d.name });
    res.status(201).json(toDoctor(d));
  }),
);
r.patch(
  '/doctors/:id',
  requirePermission('doctors.edit'),
  validate({ params: id, body: doctorBody.partial() }),
  ah(async (req, res) => {
    await checkTreatments(req);
    const d = await req.db.Doctor.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!d) throw notFound('Doctor not found');
    await logActivity(req, { action: 'doctor.edit', label: 'Edited doctor', detail: d.name });
    res.json(toDoctor(d));
  }),
);
// Staff can change working hours; profiles are admin-only.
r.put(
  '/doctors/:id/hours',
  requirePermission('doctors.edit'),
  validate({
    params: id,
    body: z.object({
      hours: z.array(z.object({ day: z.number().int().min(0).max(6), start: hm, end: hm }).refine((h) => h.start < h.end, 'End must be after start')).max(21),
      slotMinutes: z.coerce.number().int().min(5).max(120).optional(),
      breaks: z.array(z.object({ start: hm, end: hm })).max(5).optional(),
    }),
  }),
  ah(async (req, res) => {
    const d = await req.db.Doctor.findById(req.params.id);
    if (!d) throw notFound('Doctor not found');
    d.hours = req.body.hours;
    if (req.body.slotMinutes) d.slotMinutes = req.body.slotMinutes;
    if (req.body.breaks) d.breaks = req.body.breaks;
    await d.save();
    await logActivity(req, { action: 'doctor.hours', label: 'Changed hours', detail: `${d.name} · ${hoursSummary(d.hours)}` });
    res.json({ ...toDoctor(d), hoursSummary: hoursSummary(d.hours) });
  }),
);
/* ---------- leave: days a doctor is away; no bookings on those days ---------- */
const ymdRe = /^\d{4}-\d{2}-\d{2}$/;
r.post(
  '/doctors/:id/leaves',
  requirePermission('doctors.edit'),
  validate({ params: id, body: z.object({ from: z.string().regex(ymdRe, 'Pick a start date'), to: z.string().regex(ymdRe, 'Pick an end date'), reason: z.string().trim().max(120).optional() }).refine((b) => b.from <= b.to, { message: 'End date must be on or after the start date', path: ['to'] }) }),
  ah(async (req, res) => {
    const d = await req.db.Doctor.findById(req.params.id);
    if (!d) throw notFound('Doctor not found');
    if (req.body.to < req.today) throw badRequest('That leave is already over');
    if (d.leaves.some((l) => l.from <= req.body.to && req.body.from <= l.to)) throw conflict('This overlaps leave that is already added');
    const booked = await req.db.Appointment.countDocuments({ doctor: d._id, date: { $gte: req.body.from, $lte: req.body.to }, status: { $in: ['await', 'conf'] } });
    d.leaves.push(req.body);
    d.leaves.sort((a, b) => a.from.localeCompare(b.from));
    await d.save();
    await logActivity(req, { action: 'doctor.leave', label: 'Added leave', detail: `${d.name} · ${req.body.from} to ${req.body.to}${req.body.reason ? ` · ${req.body.reason}` : ''}` });
    res.status(201).json({ doctor: { ...toDoctor(d), hoursSummary: hoursSummary(d.hours) }, affected: booked });
  }),
);
r.delete(
  '/doctors/:id/leaves/:from',
  requirePermission('doctors.edit'),
  validate({ params: id.extend({ from: z.string().regex(ymdRe) }) }),
  ah(async (req, res) => {
    const d = await req.db.Doctor.findById(req.params.id);
    if (!d) throw notFound('Doctor not found');
    const before = d.leaves.length;
    d.leaves = d.leaves.filter((l) => l.from !== req.params.from);
    if (d.leaves.length === before) throw notFound('Leave not found');
    await d.save();
    await logActivity(req, { action: 'doctor.leave.remove', label: 'Removed leave', detail: `${d.name} · from ${req.params.from}` });
    res.json({ doctor: { ...toDoctor(d), hoursSummary: hoursSummary(d.hours) } });
  }),
);

r.delete(
  '/doctors/:id',
  requirePermission('doctors.delete'),
  validate({ params: id }),
  ah(async (req, res) => {
    const upcoming = await req.db.Appointment.countDocuments({ doctor: req.params.id, date: { $gte: req.today }, status: { $in: ACTIVE_STATUSES } });
    if (upcoming) throw conflict(`This doctor has ${upcoming} upcoming appointments. Move or cancel them first, or mark the doctor inactive.`);
    const d = await req.db.Doctor.findByIdAndUpdate(req.params.id, { active: false, onlineBooking: false }, { new: true });
    if (!d) throw notFound('Doctor not found');
    await logActivity(req, { action: 'doctor.remove', label: 'Removed doctor', detail: d.name });
    res.json({ ok: true });
  }),
);

/* ---------- doctor photo (shown on the clinic website) ---------- */
r.post(
  '/doctors/:id/photo',
  requirePermission('doctors.edit'),
  validate({ params: id }),
  express.raw({ type: () => true, limit: '2mb' }),
  ah(async (req, res) => {
    const d = await req.db.Doctor.findById(req.params.id);
    if (!d) throw notFound('Doctor not found');
    const check = checkImage(req.body instanceof Uint8Array ? req.body : null, 'doctor');
    if (!check.ok) throw badRequest(check.error);
    const a = await saveAsset(req.db, { kind: 'doctor', mime: check.mime, bytes: req.body, userId: req.user.id });
    const old = d.photo;
    d.photo = a._id;
    await d.save();
    await removeAsset(req.db, old);
    await logActivity(req, { action: 'doctor.photo', label: 'Changed doctor photo', detail: d.name });
    res.status(201).json({ ...toDoctor(d.toObject()), hoursSummary: hoursSummary(d.hours) });
  }),
);
r.delete(
  '/doctors/:id/photo',
  requirePermission('doctors.edit'),
  validate({ params: id }),
  ah(async (req, res) => {
    const d = await req.db.Doctor.findById(req.params.id);
    if (!d) throw notFound('Doctor not found');
    const old = d.photo;
    d.photo = undefined;
    await d.save();
    await removeAsset(req.db, old);
    res.json({ ...toDoctor(d.toObject()), hoursSummary: hoursSummary(d.hours) });
  }),
);

/* ---------- treatments ---------- */
const treatmentBody = z.object({
  name: z.string().trim().min(2, 'Enter a name').max(80),
  department: z.string().trim().max(60).optional(),
  minutes: z.coerce.number().int().min(5).max(480),
  fee: z.coerce.number().min(0).max(10_000_000),
  description: z.string().trim().max(300).optional(),
  video: z.boolean().optional(),
  active: z.boolean().optional(),
});
r.get(
  '/treatments',
  requirePermission('doctors.view'),
  ah(async (req, res) => res.json((await req.db.Treatment.find().sort({ active: -1, name: 1 }).lean()).map(toTreatment))),
);
r.post(
  '/treatments',
  requirePermission('doctors.create'),
  validate({ body: treatmentBody }),
  ah(async (req, res) => {
    const t = await req.db.Treatment.create(req.body);
    await logActivity(req, { action: 'treatment.add', label: 'Added treatment', detail: t.name });
    res.status(201).json(toTreatment(t));
  }),
);
r.patch(
  '/treatments/:id',
  requirePermission('doctors.edit'),
  validate({ params: id, body: treatmentBody.partial() }),
  ah(async (req, res) => {
    const t = await req.db.Treatment.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!t) throw notFound('Treatment not found');
    await logActivity(req, { action: 'treatment.edit', label: 'Edited treatment', detail: `${t.name} · ${money(t.fee, req.settings.regional.currency)}` });
    res.json(toTreatment(t));
  }),
);

export default r;
