import { Router } from 'express';
import express from 'express';
import { z } from 'zod';
import { MODALITIES } from '../models/index.js';
import { ah, notFound, badRequest, conflict, HttpError, addDays, escapeRegex } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { toPatient } from '../lib/serialize.js';
import { logActivity, nextRef } from '../services/activity.js';
import { createInvoice, linkBilled } from '../services/billing.js';
import { token } from '../services/lab.js';
import { notifyPatient } from '../services/notify.js';
import { checkImage } from '../services/images.js';
import { saveAsset, readAsset } from '../services/storage.js';
import { STANDARD_EXAMS } from '../data/radiology.js';

/**
 * Radiology and imaging: exam list (X-ray, ultrasound, CT…), orders, scheduling, the report
 * (findings and impression) with attached images, and a printable report with a QR check.
 * Statuses: ordered → scheduled → done → reported; cancelled at any point before the report.
 */
const r = Router();
for (const p of ['id', 'examId', 'imageId']) r.param(p, guardClinicId);
const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const POP = [
  { path: 'patient', select: 'name mrNumber phone gender dob ageYears allergies conditions bloodGroup' },
  { path: 'doctor', select: 'name' },
];


const toOrder = (o, { withToken = false } = {}) => ({
  id: String(o._id),
  ref: o.ref,
  date: o.date,
  patient: o.patient?._id ? toPatient(o.patient) : null,
  doctor: o.doctor?._id ? { id: String(o.doctor._id), name: o.doctor.name } : null,
  admissionId: o.admission ? String(o.admission) : null,
  examId: o.exam ? String(o.exam) : null,
  name: o.name,
  modality: o.modality,
  price: o.price,
  priority: o.priority,
  clinicalNotes: o.clinicalNotes ?? '',
  status: o.status,
  scheduledFor: o.scheduledFor ?? '',
  performedAt: o.performedAt ?? null,
  findings: o.findings ?? '',
  impression: o.impression ?? '',
  images: (o.images ?? []).map(String),
  reportedBy: o.reportedBy ?? '',
  reportedAt: o.reportedAt ?? null,
  orderedBy: o.orderedBy ?? '',
  invoiceId: o.invoice ? String(o.invoice) : null,
  createdAt: o.createdAt,
  ...(withToken && o.status === 'reported' && o.verifyToken ? { verifyToken: o.verifyToken, verifyPath: `/verify/radiology/${o.verifyToken}` } : {}),
});
async function load(req, id, withToken = false) {
  const q = req.db.RadiologyOrder.findById(id);
  if (withToken) q.select('+verifyToken');
  const o = await q.populate(POP);
  if (!o) throw notFound('Imaging order not found');
  return o;
}

/* ---------- exam list ---------- */
const examBody = z.object({ name: z.string().trim().min(2, 'Enter the exam name').max(120), modality: z.enum(MODALITIES).default('X-ray'), price: z.coerce.number().min(0, 'Price can’t be negative').max(10_000_000), active: z.boolean().optional() });
r.get(
  '/exams',
  requirePermission('radiology.view'),
  ah(async (req, res) => res.json((await req.db.RadiologyExam.find({}).sort({ modality: 1, name: 1 }).lean()).map((e) => ({ id: String(e._id), name: e.name, modality: e.modality, price: e.price, active: e.active })))),
);
r.post(
  '/exams',
  requirePermission('radiology.edit'),
  validate({ body: examBody }),
  ah(async (req, res) => {
    if (await req.db.RadiologyExam.findOne({ name: new RegExp(`^${escapeRegex(req.body.name)}$`, 'i') }).lean()) throw conflict('That exam is already on the list', { name: 'Already on the list' });
    const e = await req.db.RadiologyExam.create(req.body);
    await logActivity(req, { action: 'radiology.exam', label: 'Added imaging exam', detail: `${e.modality} · ${e.name}` });
    res.status(201).json({ id: String(e._id), name: e.name, modality: e.modality, price: e.price, active: e.active });
  }),
);
r.patch(
  '/exams/:examId',
  requirePermission('radiology.edit'),
  validate({ params: z.object({ examId: oid }), body: examBody.partial() }),
  ah(async (req, res) => {
    const e = await req.db.RadiologyExam.findByIdAndUpdate(req.params.examId, { $set: req.body }, { new: true }).lean();
    if (!e) throw notFound('Exam not found');
    await logActivity(req, { action: 'radiology.exam', label: 'Changed imaging exam', detail: `${e.modality} · ${e.name}` });
    res.json({ id: String(e._id), name: e.name, modality: e.modality, price: e.price, active: e.active });
  }),
);
/** Adds the common exams the clinic doesn't have yet (one click on a new clinic). */
r.post(
  '/exams/standard',
  requirePermission('radiology.edit'),
  ah(async (req, res) => {
    const have = new Set((await req.db.RadiologyExam.find({}).select('name').lean()).map((e) => e.name.toLowerCase()));
    const add = STANDARD_EXAMS.filter(([n]) => !have.has(n.toLowerCase()));
    for (const [name, modality, price] of add) await req.db.RadiologyExam.create({ name, modality, price });
    if (add.length) await logActivity(req, { action: 'radiology.exam', label: 'Added standard imaging exams', detail: `${add.length} exams` });
    res.status(201).json({ added: add.length });
  }),
);

/* ---------- orders ---------- */
r.get(
  '/orders',
  requirePermission('radiology.view'),
  validate({ query: z.object({ status: z.enum(['active', 'all', 'ordered', 'scheduled', 'done', 'reported', 'cancelled']).default('active'), patient: oid.optional(), q: z.string().trim().max(80).default(''), days: z.coerce.number().int().min(1).max(365).default(30) }) }),
  ah(async (req, res) => {
    const { status, patient, q, days } = req.q;
    const f = {};
    if (status === 'active') f.status = { $in: ['ordered', 'scheduled', 'done'] };
    else if (status !== 'all') f.status = status;
    if (patient) f.patient = patient;
    else f.date = { $gte: addDays(req.today, -days) };
    if (q) {
      if (/^rad-?\d+$/i.test(q)) f.ref = q.toUpperCase().replace(/^RAD-?/, 'RAD-');
      else {
        const rx = new RegExp(escapeRegex(q), 'i');
        const pats = await req.db.Patient.find({ $or: [{ name: rx }, { mrNumber: rx }] }).select('_id').limit(200).lean();
        f.patient = { $in: pats.map((p) => p._id) };
      }
    }
    const [list, ...counts] = await Promise.all([req.db.RadiologyOrder.find(f).sort({ priority: -1, createdAt: -1 }).limit(200).populate(POP).lean(), ...['ordered', 'scheduled', 'done'].map((s) => req.db.RadiologyOrder.countDocuments({ status: s }))]);
    res.json({ items: list.map((o) => toOrder(o)), counts: { ordered: counts[0], scheduled: counts[1], done: counts[2] } });
  }),
);
r.get('/orders/:id', requirePermission('radiology.view'), validate({ params: z.object({ id: oid }) }), ah(async (req, res) => res.json(toOrder((await load(req, req.params.id, true)).toObject(), { withToken: true }))));

r.post(
  '/orders',
  requirePermission('radiology.create'),
  validate({ body: z.object({ patientId: oid, examIds: z.array(oid).min(1, 'Choose at least one exam').max(10), priority: z.enum(['routine', 'urgent']).default('routine'), clinicalNotes: z.string().trim().max(500).optional(), admissionId: oid.optional(), doctorId: oid.optional() }) }),
  ah(async (req, res) => {
    const b = req.body;
    const patient = await req.db.Patient.findOne({ _id: b.patientId, deletedAt: { $exists: false }, erasedAt: { $exists: false } }).lean();
    if (!patient) throw notFound('Patient not found');
    const exams = await req.db.RadiologyExam.find({ _id: { $in: b.examIds }, active: true }).lean();
    if (exams.length !== new Set(b.examIds).size) throw badRequest('Choose exams from the clinic’s list');
    let admission;
    if (b.admissionId) {
      admission = await req.db.Admission.findOne({ _id: b.admissionId, patient: patient._id, status: 'admitted' }).lean();
      if (!admission) throw badRequest('The patient is not admitted');
    }
    if (b.doctorId && !(await req.db.Doctor.findById(b.doctorId).lean())) throw badRequest('Choose a doctor from the clinic');
    // One order per exam: each is done, reported and printed on its own.
    const made = [];
    for (const e of exams) {
      const o = await req.db.RadiologyOrder.create({ ref: await nextRef(req.clinicId, 'RAD'), patient: patient._id, doctor: b.doctorId ?? req.user.doctorId ?? admission?.doctor, admission: admission?._id, exam: e._id, name: e.name, modality: e.modality, price: e.price, priority: b.priority, clinicalNotes: b.clinicalNotes, orderedBy: req.user.name, date: req.today, verifyToken: token() });
      made.push(o);
    }
    if (admission) {
      await req.db.Admission.updateOne({ _id: admission._id }, { $push: { charges: { $each: made.map((o) => ({ _id: String(o._id), date: req.today, kind: 'radiology', description: `Imaging ${o.ref}: ${o.name}`, amount: o.price, byName: req.user.name })) } } });
    } else {
      const inv = await createInvoice(req, { patient: patient._id, items: made.map((o) => ({ kind: 'radiology', refId: o._id, description: `Imaging ${o.ref}: ${o.name}`, qty: 1, unitPrice: o.price })) });
      await linkBilled(req, inv);
    }
    await logActivity(req, { action: 'radiology.order', label: 'Ordered imaging', ref: made.map((o) => o.ref).join(', '), detail: `${patient.name} · ${exams.map((e) => e.name).join(', ')}` });
    res.status(201).json(await Promise.all(made.map(async (o) => toOrder((await load(req, o._id)).toObject()))));
  }),
);

/** Moves an order one step, only from the status it is expected to be in (so two people can't both do it). */
async function step(req, from, set, label) {
  const ok = await req.db.RadiologyOrder.updateOne({ _id: req.params.id, status: { $in: from } }, { $set: set });
  if (!ok.modifiedCount) {
    const o = await req.db.RadiologyOrder.findById(req.params.id).lean();
    if (!o) throw notFound('Imaging order not found');
    throw conflict(o.status === 'cancelled' ? 'This order was cancelled' : o.status === 'reported' ? 'This exam is already reported' : `This exam is ${o.status}`);
  }
  const o = await load(req, req.params.id, true);
  await logActivity(req, { action: 'radiology.status', label, ref: o.ref, detail: `${o.patient?.name} · ${o.name}` });
  return toOrder(o.toObject(), { withToken: true });
}
r.post(
  '/orders/:id/schedule',
  requirePermission('radiology.edit'),
  validate({ params: z.object({ id: oid }), body: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'), time: z.string().regex(/^\d{2}:\d{2}$/, 'Choose a time') }) }),
  ah(async (req, res) => {
    if (req.body.date < req.today) throw badRequest('Choose today or a later date', { date: 'In the past' });
    res.json(await step(req, ['ordered', 'scheduled'], { status: 'scheduled', scheduledFor: `${req.body.date} ${req.body.time}` }, 'Scheduled imaging'));
  }),
);
r.post('/orders/:id/done', requirePermission('radiology.edit'), validate({ params: z.object({ id: oid }) }), ah(async (req, res) => res.json(await step(req, ['ordered', 'scheduled'], { status: 'done', performedAt: new Date() }, 'Imaging done'))));
r.post(
  '/orders/:id/cancel',
  requirePermission('radiology.edit'),
  validate({ params: z.object({ id: oid }), body: z.object({ reason: z.string().trim().min(3, 'Give a reason').max(200) }) }),
  ah(async (req, res) => {
    const o = await req.db.RadiologyOrder.findById(req.params.id).lean();
    if (o?.invoice) {
      const inv = await req.db.Invoice.findById(o.invoice).lean();
      if (inv && inv.paid - (inv.refunded || 0) > 0 && inv.status !== 'void') throw conflict('This exam is paid. Refund it at billing first, then cancel.');
    }
    res.json(await step(req, ['ordered', 'scheduled'], { status: 'cancelled', clinicalNotes: `${o?.clinicalNotes ? `${o.clinicalNotes} · ` : ''}Cancelled: ${req.body.reason}` }, 'Cancelled imaging'));
  }),
);

/** Writes (or corrects, until signed) the report. `sign: true` signs it, locks it and tells the patient. */
r.put(
  '/orders/:id/report',
  requirePermission('radiology.edit'),
  validate({ params: z.object({ id: oid }), body: z.object({ findings: z.string().trim().max(4000).default(''), impression: z.string().trim().max(1000).default(''), sign: z.boolean().default(false) }) }),
  ah(async (req, res) => {
    const b = req.body;
    if (b.sign && (b.findings.length < 5 || b.impression.length < 3)) throw badRequest('Write the findings and the impression before signing', { ...(b.findings.length < 5 ? { findings: 'Write the findings' } : {}), ...(b.impression.length < 3 ? { impression: 'Write the impression' } : {}) });
    const set = { findings: b.findings, impression: b.impression, ...(b.sign ? { status: 'reported', reportedBy: req.user.name, reportedAt: new Date() } : {}) };
    const out = await step(req, ['done'], set, b.sign ? 'Signed imaging report' : 'Saved imaging report draft');
    if (b.sign) {
      const o = await req.db.RadiologyOrder.findById(req.params.id).populate({ path: 'patient' }).lean();
      await notifyPatient(req, o.patient, 'radiology_ready', { ref: o.ref, name: o.name });
    }
    res.json(out);
  }),
);

/* ---------- images (private) ---------- */
r.post(
  '/orders/:id/images',
  requirePermission('radiology.edit'),
  validate({ params: z.object({ id: oid }) }),
  express.raw({ type: () => true, limit: '9mb' }),
  ah(async (req, res) => {
    const o = await req.db.RadiologyOrder.findById(req.params.id).lean();
    if (!o) throw notFound('Imaging order not found');
    if (['reported', 'cancelled'].includes(o.status)) throw conflict('Images can’t be added to a signed or cancelled exam');
    if ((o.images ?? []).length >= 12) throw conflict('Up to 12 images per exam');
    const check = checkImage(req.body instanceof Uint8Array ? req.body : null, 'radiology');
    if (!check.ok) throw badRequest(check.error);
    const a = await saveAsset(req.db, { kind: 'radiology', mime: check.mime, bytes: req.body, userId: req.user.id });
    await req.db.RadiologyOrder.updateOne({ _id: o._id }, { $push: { images: a._id } });
    await logActivity(req, { action: 'radiology.image', label: 'Added imaging picture', ref: o.ref });
    res.status(201).json(toOrder((await load(req, o._id, true)).toObject(), { withToken: true }));
  }),
);
r.get(
  '/orders/:id/images/:imageId',
  requirePermission('radiology.view'),
  validate({ params: z.object({ id: oid, imageId: oid }) }),
  ah(async (req, res) => {
    const o = await req.db.RadiologyOrder.findOne({ _id: req.params.id }).lean();
    if (!o || !(o.images ?? []).some((x) => String(x) === req.params.imageId)) throw notFound('Image not found');
    const a = await readAsset(req.params.imageId);
    if (!a) throw new HttpError(404, 'Image not found');
    for (const [k, v] of Object.entries({ 'Content-Type': a.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=300' })) res.setHeader(k, v);
    res.send(a.bytes);
  }),
);

export default r;
