import { Router } from 'express';
import { z } from 'zod';
import { LAB_SAMPLES, LAB_STATUSES } from '../models/index.js';
import { ah, notFound, badRequest, conflict, escapeRegex, HttpError, addDays, subById, newId } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { toPatient } from '../lib/serialize.js';
import { logActivity, nextRef } from '../services/activity.js';
import { createInvoice, linkBilled } from '../services/billing.js';
import { flagFor, refTextFor, orderStatus, token } from '../services/lab.js';
import { notifyPatient } from '../services/notify.js';
import { STANDARD_TESTS } from '../data/labtests.js';

/**
 * Laboratory: test catalog, orders (from a consultation, the desk or a ward), sample collection,
 * result entry with automatic H/L flags, verification and the printed report.
 */
const r = Router();
for (const p of ['id', 'testId', 'patientId']) r.param(p, guardClinicId);
const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const num = z.union([z.null(), z.literal(''), z.coerce.number()]).optional().transform((v) => (v === '' || v == null ? undefined : v));

/* ---------- catalog ---------- */
const param = z.object({
  name: z.string().trim().min(1, 'Name the parameter').max(80),
  unit: z.string().trim().max(30).optional().default(''),
  kind: z.enum(['number', 'text', 'choice']).default('number'),
  choices: z.array(z.string().trim().min(1).max(40)).max(10).optional().default([]),
  normalChoice: z.string().trim().max(40).optional().default(''),
  refLow: num,
  refHigh: num,
  refText: z.string().trim().max(80).optional().default(''),
});
const testBody = z.object({
  code: z.string().trim().min(1, 'Give a short code, e.g. CBC').max(20).regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, - and _ only'),
  name: z.string().trim().min(2, 'Enter the test name').max(120),
  category: z.string().trim().max(60).optional(),
  sampleType: z.enum(LAB_SAMPLES).default('Blood'),
  price: z.coerce.number().min(0, 'Price can’t be negative').max(10_000_000),
  turnaroundHours: z.coerce.number().int().min(0).max(720).default(24),
  parameters: z.array(param).min(1, 'Add at least one parameter').max(40),
  active: z.boolean().optional(),
});
const toTest = (t) => ({ id: String(t._id), code: t.code, name: t.name, category: t.category || 'General', sampleType: t.sampleType, price: t.price, turnaroundHours: t.turnaroundHours, parameters: (t.parameters || []).map((p) => ({ ...p, refText: refTextFor(p) })), active: t.active });

r.get('/tests', requirePermission('lab.view'), ah(async (req, res) => res.json((await req.db.LabTest.find().sort({ category: 1, name: 1 }).lean()).map(toTest))));
r.post(
  '/tests',
  requirePermission('lab.edit'),
  validate({ body: testBody }),
  ah(async (req, res) => {
    if (await req.db.LabTest.exists({ code: req.body.code.toUpperCase() })) throw conflict('Another test already uses this code');
    const t = await req.db.LabTest.create({ ...req.body, code: req.body.code.toUpperCase() });
    await logActivity(req, { action: 'lab.test.add', label: 'Added lab test', detail: `${t.code} · ${t.name}` });
    res.status(201).json(toTest(t.toObject()));
  }),
);
/** Loads the starter menu (common tests with ranges); tests whose code already exists are skipped. */
r.post(
  '/tests/standard',
  requirePermission('lab.edit'),
  ah(async (req, res) => {
    const have = new Set((await req.db.LabTest.find().select('code').lean()).map((t) => t.code));
    const add = STANDARD_TESTS.filter((t) => !have.has(t.code));
    if (add.length) await req.db.LabTest.insertMany(add);
    await logActivity(req, { action: 'lab.test.add', label: 'Loaded standard lab tests', detail: `${add.length} tests` });
    res.status(201).json({ added: add.length });
  }),
);
r.patch(
  '/tests/:testId',
  requirePermission('lab.edit'),
  validate({ params: z.object({ testId: oid }), body: testBody.partial() }),
  ah(async (req, res) => {
    const t = await req.db.LabTest.findById(req.params.testId);
    if (!t) throw notFound('Test not found');
    if (req.body.code && req.body.code.toUpperCase() !== t.code && (await req.db.LabTest.exists({ code: req.body.code.toUpperCase() }))) throw conflict('Another test already uses this code');
    Object.assign(t, { ...req.body, ...(req.body.code ? { code: req.body.code.toUpperCase() } : {}) });
    await t.save();
    await logActivity(req, { action: 'lab.test.edit', label: 'Edited lab test', detail: `${t.code} · ${t.name}` });
    res.json(toTest(t.toObject()));
  }),
);

/* ---------- orders ---------- */
const ORDER_POP = [{ path: 'patient', select: 'name mrNumber phone gender dob allergies conditions' }, { path: 'doctor', select: 'name qualifications registrationNo' }];
export function toLabOrder(o, { withToken = false } = {}) {
  return {
    id: String(o._id),
    ref: o.ref,
    date: o.date,
    status: o.status,
    priority: o.priority,
    clinicalNotes: o.clinicalNotes || '',
    sampleId: o.sampleId || '',
    collectedAt: o.collectedAt ?? null,
    collectedBy: o.collectedBy || '',
    verifiedAt: o.verifiedAt ?? null,
    orderedBy: o.orderedBy || '',
    createdAt: o.createdAt,
    billed: Boolean(o.invoice),
    invoiceId: o.invoice ? String(o.invoice) : null,
    encounterId: o.encounter ? String(o.encounter) : null,
    admissionId: o.admission ? String(o.admission) : null,
    patient: o.patient?._id ? toPatient(o.patient) : { id: String(o.patient) },
    doctor: o.doctor?._id ? { id: String(o.doctor._id), name: o.doctor.name, qualifications: o.doctor.qualifications || '' } : null,
    items: o.items.map((i) => ({
      id: String(i._id),
      code: i.code,
      name: i.name,
      category: i.category || '',
      sampleType: i.sampleType,
      price: i.price,
      status: i.status,
      parameters: (i.parameters || []).map((p) => ({ name: p.name, unit: p.unit || '', kind: p.kind, choices: p.choices || [], refText: refTextFor(p) })),
      results: i.results || [],
      comment: i.comment || '',
      resultedBy: i.resultedBy || '',
      resultedAt: i.resultedAt ?? null,
      verifiedBy: i.verifiedBy || '',
      verifiedAt: i.verifiedAt ?? null,
    })),
    total: o.items.filter((i) => i.status !== 'cancelled').reduce((s, i) => s + (i.price || 0), 0),
    ...(withToken && o.verifyToken ? { verifyPath: `/verify/lab/${o.verifyToken}` } : {}),
  };
}

async function load(req, id) {
  const o = await req.db.LabOrder.findById(id).select('+verifyToken').populate(ORDER_POP);
  if (!o) throw notFound('Lab order not found');
  return o;
}

r.get(
  '/orders',
  requirePermission('lab.view'),
  validate({ query: z.object({ status: z.enum(['active', 'all', ...LAB_STATUSES]).default('active'), q: z.string().trim().max(80).default(''), patient: oid.optional(), days: z.coerce.number().int().min(1).max(365).default(30), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50) }) }),
  ah(async (req, res) => {
    const { status, q, patient, days, page, limit } = req.q;
    const f = {};
    if (status === 'active') f.status = { $in: ['ordered', 'collected', 'in_progress', 'resulted'] };
    else if (status !== 'all') f.status = status;
    if (patient) f.patient = patient;
    else f.date = { $gte: addDays(req.today, -days) };
    if (q) {
      if (/^lab-?\d+$/i.test(q)) f.ref = q.toUpperCase().replace(/^LAB-?/, 'LAB-');
      else {
        const rx = new RegExp(escapeRegex(q), 'i');
        const pats = await req.db.Patient.find({ $or: [{ name: rx }, { mrNumber: rx }, { phone: new RegExp(escapeRegex(q.replace(/\D/g, '') || q)) }] }).select('_id').limit(200).lean();
        f.patient = { $in: pats.map((p) => p._id) };
      }
    }
    const [items, total, counts] = await Promise.all([
      req.db.LabOrder.find(f).sort({ priority: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate(ORDER_POP).lean(),
      req.db.LabOrder.countDocuments(f),
      Promise.all(['ordered', 'collected', 'in_progress', 'resulted'].map((s) => req.db.LabOrder.countDocuments({ status: s }))),
    ]);
    res.json({ items: items.map((o) => toLabOrder(o)), total, page, pages: Math.max(1, Math.ceil(total / limit)), counts: { ordered: counts[0], collected: counts[1], in_progress: counts[2], resulted: counts[3] } });
  }),
);

r.get('/orders/:id', requirePermission('lab.view'), validate({ params: z.object({ id: oid }) }), ah(async (req, res) => res.json(toLabOrder((await load(req, req.params.id)).toObject(), { withToken: true }))));

r.post(
  '/orders',
  requirePermission('lab.create'),
  validate({ body: z.object({ patientId: oid, testIds: z.array(oid).min(1, 'Choose at least one test').max(30), priority: z.enum(['routine', 'urgent']).default('routine'), clinicalNotes: z.string().trim().max(500).optional(), encounterId: oid.optional(), appointmentId: oid.optional(), admissionId: oid.optional(), doctorId: oid.optional() }) }),
  ah(async (req, res) => {
    const b = req.body;
    const patient = await req.db.Patient.findOne({ _id: b.patientId, deletedAt: { $exists: false }, erasedAt: { $exists: false } }).lean();
    if (!patient) throw notFound('Patient not found');
    const tests = await req.db.LabTest.find({ _id: { $in: b.testIds }, active: true }).lean();
    if (tests.length !== new Set(b.testIds).size) throw badRequest('Choose tests from the clinic’s list');
    let doctor = b.doctorId ?? req.user.doctorId ?? undefined;
    let encounter;
    if (b.encounterId) {
      encounter = await req.db.Encounter.findOne({ _id: b.encounterId, patient: patient._id }).lean();
      if (!encounter) throw badRequest('That consultation is for another patient');
      if (req.user.doctorId && String(encounter.doctor) !== req.user.doctorId) throw new HttpError(403, 'This patient is with another doctor.');
      doctor = encounter.doctor;
    }
    let admission;
    if (b.admissionId) {
      admission = await req.db.Admission.findOne({ _id: b.admissionId, patient: patient._id, status: 'admitted' }).lean();
      if (!admission) throw badRequest('The patient is not admitted');
    }
    const o = await req.db.LabOrder.create({
      ref: await nextRef(req.clinicId, 'LAB'),
      patient: patient._id,
      doctor,
      encounter: encounter?._id,
      appointment: b.appointmentId ?? encounter?.appointment,
      admission: admission?._id,
      orderedBy: req.user.name,
      priority: b.priority,
      clinicalNotes: b.clinicalNotes,
      date: req.today,
      verifyToken: token(),
      items: b.testIds.map((tid) => {
        const t = tests.find((x) => String(x._id) === tid);
        return { _id: newId(), test: t._id, code: t.code, name: t.name, category: t.category, sampleType: t.sampleType, price: t.price, parameters: t.parameters };
      }),
    });
    // Outpatients get a bill straight away (most labs take payment before collecting); inpatients are charged to their stay.
    if (admission) {
      await req.db.Admission.updateOne({ _id: admission._id }, { $push: { charges: { _id: newId(), date: req.today, kind: 'lab', description: `Lab ${o.ref}: ${tests.map((t) => t.code).join(', ')}`, amount: tests.reduce((s, t) => s + t.price, 0), byName: req.user.name } } });
    } else if (req.user.permissions.includes('billing.create') || req.user.permissions.includes('lab.create')) {
      const inv = await createInvoice(req, { patient: patient._id, items: [{ kind: 'lab', refId: o._id, description: `Lab ${o.ref}: ${tests.map((t) => t.name).join(', ')}`, qty: 1, unitPrice: tests.reduce((s, t) => s + t.price, 0) }] });
      await linkBilled(req, inv);
    }
    await logActivity(req, { action: 'lab.order', label: 'Ordered lab tests', ref: o.ref, detail: `${patient.name} · ${tests.map((t) => t.code).join(', ')}` });
    res.status(201).json(toLabOrder((await load(req, o._id)).toObject()));
  }),
);

r.post(
  '/orders/:id/collect',
  requirePermission('lab.edit'),
  validate({ params: z.object({ id: oid }) }),
  ah(async (req, res) => {
    const o = await load(req, req.params.id);
    if (o.status !== 'ordered') throw conflict('The sample is already collected');
    o.collectedAt = new Date();
    o.collectedBy = req.user.name;
    o.sampleId = `${req.today.replace(/-/g, '').slice(2)}-${o.ref.replace('LAB-', '')}`;
    o.status = orderStatus(o);
    await o.save();
    await logActivity(req, { action: 'lab.collect', label: 'Collected sample', ref: o.ref, detail: `${o.patient?.name} · sample ${o.sampleId}` });
    res.json(toLabOrder(o.toObject(), { withToken: true }));
  }),
);

r.put(
  '/orders/:id/results',
  requirePermission('lab.edit'),
  validate({ params: z.object({ id: oid }), body: z.object({ items: z.array(z.object({ itemId: oid, results: z.array(z.object({ name: z.string().max(80), value: z.string().trim().max(120) })).max(40), comment: z.string().trim().max(500).optional() })).min(1).max(30) }) }),
  ah(async (req, res) => {
    const o = await load(req, req.params.id);
    if (o.status === 'ordered') throw conflict('Collect the sample before entering results');
    if (o.status === 'cancelled') throw conflict('This order is cancelled');
    for (const upd of req.body.items) {
      const item = subById(o.items, upd.itemId);
      if (!item) throw badRequest('That test is not on this order');
      if (item.status === 'verified') throw conflict(`${item.name} is verified and can’t be changed`);
      if (item.status === 'cancelled') throw conflict(`${item.name} is cancelled`);
      item.results = item.parameters.map((p) => {
        const v = upd.results.find((x) => x.name === p.name)?.value ?? '';
        if (p.kind === 'number' && v && !Number.isFinite(Number(v.replace(/,/g, '')))) throw badRequest(`${item.name}: ${p.name} must be a number`);
        if (p.kind === 'choice' && v && p.choices.length && !p.choices.includes(v)) throw badRequest(`${item.name}: ${p.name} must be one of ${p.choices.join(', ')}`);
        return { name: p.name, unit: p.unit, value: v, flag: flagFor(p, v), refText: refTextFor(p) };
      });
      if (upd.comment !== undefined) item.comment = upd.comment;
      const complete = item.results.every((x) => x.value !== '');
      item.status = complete ? 'resulted' : 'ordered';
      if (complete) Object.assign(item, { resultedAt: new Date(), resultedBy: req.user.name });
    }
    o.status = orderStatus(o);
    await o.save();
    await logActivity(req, { action: 'lab.results', label: 'Entered lab results', ref: o.ref, detail: o.patient?.name });
    res.json(toLabOrder(o.toObject(), { withToken: true }));
  }),
);

r.post(
  '/orders/:id/verify',
  requirePermission('lab.edit'),
  validate({ params: z.object({ id: oid }) }),
  ah(async (req, res) => {
    const o = await load(req, req.params.id);
    const ready = o.items.filter((i) => i.status === 'resulted');
    if (!ready.length) throw conflict('Enter all results for a test before verifying it');
    for (const i of ready) Object.assign(i, { status: 'verified', verifiedAt: new Date(), verifiedBy: req.user.name });
    o.status = orderStatus(o);
    if (o.status === 'verified') o.verifiedAt = new Date();
    if (!o.verifyToken) o.verifyToken = token();
    await o.save();
    await logActivity(req, { action: 'lab.verify', label: 'Verified lab report', ref: o.ref, detail: `${o.patient?.name} · ${ready.map((i) => i.code).join(', ')}` });
    if (o.status === 'verified') await notifyPatient(req, o.patient, 'lab_ready', { ref: o.ref });
    res.json(toLabOrder(o.toObject(), { withToken: true }));
  }),
);

r.post(
  '/orders/:id/cancel',
  requirePermission('lab.edit'),
  validate({ params: z.object({ id: oid }), body: z.object({ itemId: oid.optional(), reason: z.string().trim().min(3, 'Give a reason').max(200) }) }),
  ah(async (req, res) => {
    const o = await load(req, req.params.id);
    const targets = req.body.itemId ? [subById(o.items, req.body.itemId)].filter(Boolean) : o.items;
    if (!targets.length) throw badRequest('That test is not on this order');
    if (targets.some((i) => i.status === 'verified')) throw conflict('A verified test can’t be cancelled');
    for (const i of targets) i.status = 'cancelled';
    o.status = orderStatus(o);
    await o.save();
    await logActivity(req, { action: 'lab.cancel', label: 'Cancelled lab test', ref: o.ref, detail: `${targets.map((i) => i.code).join(', ')} · ${req.body.reason}` });
    res.json(toLabOrder(o.toObject(), { withToken: true }));
  }),
);

r.post(
  '/orders/:id/printed',
  requirePermission('lab.view'),
  validate({ params: z.object({ id: oid }), body: z.object({ via: z.enum(['print', 'whatsapp']).default('print') }) }),
  ah(async (req, res) => {
    const o = await load(req, req.params.id);
    if (!o.items.some((i) => i.status === 'verified')) throw conflict('Only verified results can be printed');
    await logActivity(req, { action: `lab.${req.body.via}`, label: req.body.via === 'print' ? 'Printed lab report' : 'Shared lab report on WhatsApp', ref: o.ref });
    res.json({ ok: true });
  }),
);

export default r;
