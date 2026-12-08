import { Router } from 'express';
import express from 'express';
import { z } from 'zod';
import { SOURCES } from '../models/index.js';
import { ah, notFound, escapeRegex, conflict, badRequest } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { toPatient, toAppointment, toEncounter, APPT_POPULATE } from '../lib/serialize.js';
import { logActivity, nextMr } from '../services/activity.js';
import { checkImage } from '../services/images.js';
import { saveAsset, readAsset, removeAsset } from '../services/storage.js';

/** Patients: registration with MR numbers, search, history, photo, documents, soft delete. */
const r = Router();
// Ids from another clinic get 403 (and are logged); see middleware guardClinicId.
r.param('id', guardClinicId);
r.param('docId', guardClinicId);
const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const id = z.object({ id: oid });
const mobile = z.string().trim().transform((v) => v.replace(/[^\d+]/g, '')).pipe(z.string().regex(/^(\+92|0092|92|0)?3\d{9}$/, 'Enter a valid mobile number, e.g. 0300 1234567'));
const anyPhone = z.union([z.literal(''), z.string().trim().transform((v) => v.replace(/[^\d+]/g, '')).pipe(z.string().regex(/^\+?\d{7,15}$/, 'Enter a phone number'))]);
const cnic = z.union([z.literal(''), z.string().trim().transform((v) => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^\d{13}$/, 'CNIC has 13 digits, e.g. 35202-1234567-1'))]);
const list = (max) => z.array(z.string().trim().min(1).max(80)).max(max);

const patientBody = z
  .object({
    name: z.string().trim().min(2, 'Enter the full name').max(80),
    guardianName: z.string().trim().max(80).optional(),
    guardianRelation: z.enum(['Father', 'Husband', 'Mother', 'Guardian', '']).optional(),
    cnic: cnic.optional(),
    phone: mobile,
    altPhone: anyPhone.optional(),
    email: z.union([z.literal(''), z.string().trim().email('Check the email')]).optional(),
    dob: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')]).optional(),
    ageYears: z.union([z.literal(''), z.coerce.number().int().min(0, 'Check the age').max(125, 'Check the age')]).optional(),
    gender: z.enum(['Female', 'Male', 'Other', 'Not stated']).optional(),
    address: z.string().trim().max(300).optional(),
    city: z.string().trim().max(60).optional(),
    bloodGroup: z.enum(['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).optional(),
    emergencyContact: z.object({ name: z.string().trim().max(80).optional(), phone: anyPhone.optional(), relation: z.string().trim().max(40).optional() }).optional(),
    allergies: list(20).optional(),
    conditions: list(20).optional(),
    consentMessages: z.boolean().optional(),
    firstContact: z.enum(SOURCES).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine((b) => !b.dob || new Date(`${b.dob}T00:00:00`) <= new Date(), { message: 'Date of birth can’t be in the future', path: ['dob'] });

/** Request body → stored fields. An age without a date of birth is stored as an estimated birth date. */
function clean(b, now) {
  const out = { ...b };
  delete out.ageYears;
  if ('email' in b) out.email = b.email || undefined;
  if ('cnic' in b) out.cnic = b.cnic || undefined;
  if ('dob' in b || 'ageYears' in b) {
    if (b.dob) Object.assign(out, { dob: new Date(`${b.dob}T00:00:00`), dobEstimated: false });
    else if (b.ageYears !== undefined && b.ageYears !== '') Object.assign(out, { dob: new Date(now.getFullYear() - b.ageYears, 0, 1), dobEstimated: true });
    else if ('dob' in b) out.dob = undefined;
  }
  return out;
}

const live = { erasedAt: { $exists: false }, deletedAt: { $exists: false } };

/** Duplicate checks: same CNIC, or same name on the same phone (families often share one number). */
async function duplicate(req, body, selfId) {
  const not = selfId ? { _id: { $ne: selfId } } : {};
  if (body.cnic) {
    const c = await req.db.Patient.findOne({ ...live, ...not, cnic: body.cnic }).lean();
    if (c) return `${c.name} (${c.mrNumber}) already has this CNIC. Open their record instead.`;
  }
  if (body.phone && body.name) {
    const p = await req.db.Patient.findOne({ ...live, ...not, phone: body.phone, name: new RegExp(`^${escapeRegex(body.name)}$`, 'i') }).lean();
    if (p) return `${p.name} (${p.mrNumber}) is already registered with this number. Open their record instead.`;
  }
  return null;
}

r.get(
  '/',
  requirePermission('patients.view'),
  validate({ query: z.object({ q: z.string().trim().max(80).optional().default(''), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) }) }),
  ah(async (req, res) => {
    const { q, page, limit } = req.q;
    const filter = { ...live };
    if (q) {
      const digits = q.replace(/\D/g, '');
      const mr = /^mr-?\d+$/i.test(q.replace(/\s/g, '')) ? `MR-${digits.padStart(6, '0')}` : null;
      filter.$or = [
        { name: new RegExp(escapeRegex(q), 'i') },
        { guardianName: new RegExp(escapeRegex(q), 'i') },
        { email: new RegExp(escapeRegex(q), 'i') },
        ...(mr ? [{ mrNumber: mr }] : []),
        ...(digits.length >= 3 ? [{ phone: new RegExp(`${escapeRegex(digits)}$`) }, { cnic: new RegExp(escapeRegex(digits)) }, { mrNumber: new RegExp(`${escapeRegex(digits)}$`) }] : []),
      ];
    }
    const [items, total] = await Promise.all([req.db.Patient.find(filter).sort({ name: 1 }).skip((page - 1) * limit).limit(limit).lean(), req.db.Patient.countDocuments(filter)]);
    const ids = items.map((p) => p._id);
    const today = req.today;
    const [visits, next] = await Promise.all([
      req.db.Appointment.aggregate([{ $match: { patient: { $in: ids }, status: 'done' } }, { $group: { _id: '$patient', n: { $sum: 1 } } }]),
      req.db.Appointment.aggregate([{ $match: { patient: { $in: ids }, status: { $in: ['conf', 'await'] }, date: { $gte: today } } }, { $sort: { date: 1, time: 1 } }, { $group: { _id: '$patient', date: { $first: '$date' }, time: { $first: '$time' } } }]),
    ]);
    const vmap = new Map(visits.map((v) => [String(v._id), v.n]));
    const nmap = new Map(next.map((v) => [String(v._id), v]));
    res.json({
      items: items.map((p) => ({ ...toPatient(p), visits: vmap.get(String(p._id)) || 0, nextVisit: nmap.get(String(p._id)) ? { date: nmap.get(String(p._id)).date, time: nmap.get(String(p._id)).time } : null })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  }),
);

/** Full record: details, appointments, consultations with prescriptions, payments and documents. */
r.get(
  '/:id',
  requirePermission('patients.view'),
  validate({ params: id }),
  ah(async (req, res) => {
    const p = await req.db.Patient.findOne({ _id: req.params.id, deletedAt: { $exists: false } }).lean();
    if (!p) throw notFound('Patient not found');
    const canEmr = req.user.permissions.includes('emr.view');
    const has = (x) => req.user.permissions.includes(x) && req.settings.modules?.[x.split('.')[0]] !== false;
    const [labs, rads, invoices, admissions] = await Promise.all([
      has('lab.view') ? req.db.LabOrder.find({ patient: p._id }).sort({ createdAt: -1 }).limit(50).lean() : [],
      has('radiology.view') ? req.db.RadiologyOrder.find({ patient: p._id }).sort({ createdAt: -1 }).limit(50).lean() : [],
      has('billing.view') ? req.db.Invoice.find({ patient: p._id }).sort({ createdAt: -1 }).limit(50).lean() : [],
      has('ipd.view') ? req.db.Admission.find({ patient: p._id }).sort({ admittedAt: -1 }).limit(20).lean() : [],
    ]);
    const [appts, encounters, docs] = await Promise.all([
      req.db.Appointment.find({ patient: p._id }).sort({ date: -1, time: -1 }).limit(100).populate(APPT_POPULATE).lean(),
      canEmr ? req.db.Encounter.find({ patient: p._id }).sort({ date: -1, createdAt: -1 }).limit(50).populate({ path: 'doctor', select: 'name title qualifications registrationNo' }).lean() : [],
      req.db.PatientDoc.find({ patient: p._id, deletedAt: { $exists: false } }).sort({ createdAt: -1 }).lean(),
    ]);
    const appointments = appts.map(toAppointment);
    res.json({
      patient: toPatient(p),
      appointments,
      encounters: encounters.map(toEncounter),
      payments: req.user.permissions.includes('billing.view') ? appointments.filter((a) => a.payment.status === 'paid' || a.payment.status === 'waived').map((a) => ({ appointmentId: a.id, ref: a.ref, date: a.date, treatment: a.treatment.name, status: a.payment.status, amount: a.payment.amount, method: a.payment.method })) : [],
      documents: docs.map((d) => ({ id: String(d._id), title: d.title, kind: d.kind, createdAt: d.createdAt })),
      labOrders: labs.map((o) => ({ id: String(o._id), ref: o.ref, date: o.date, status: o.status, tests: o.items.filter((i) => i.status !== 'cancelled').map((i) => i.name), abnormal: o.items.some((i) => i.status === 'verified' && i.results.some((r) => r.flag)) })),
      radiology: rads.map((o) => ({ id: String(o._id), ref: o.ref, date: o.date, status: o.status, name: `${o.modality} ${o.name}`, impression: o.status === 'reported' ? o.impression || '' : '' })),
      invoices: invoices.map((i) => ({ id: String(i._id), ref: i.ref, date: i.date, total: i.total, balance: i.balance, status: i.status, kinds: [...new Set(i.items.map((x) => x.kind))] })),
      admissions: admissions.map((a) => ({ id: String(a._id), ref: a.ref, admittedAt: a.admittedAt, status: a.status, bed: a.bedLabel || '', diagnosis: a.diagnosis || '', dischargedAt: a.discharge?.at ?? null })),
    });
  }),
);

r.post(
  '/',
  requirePermission('patients.create'),
  validate({ body: patientBody }),
  ah(async (req, res) => {
    const body = clean(req.body, req.now);
    const dup = await duplicate(req, body);
    if (dup) throw conflict(dup);
    const p = await req.db.Patient.create({ ...body, mrNumber: await nextMr(req.clinicId) });
    await logActivity(req, { action: 'patient.add', label: 'Registered patient', ref: p.mrNumber, detail: p.name });
    res.status(201).json(toPatient(p));
  }),
);

r.patch(
  '/:id',
  requirePermission('patients.edit'),
  validate({ params: id, body: patientBody.innerType().partial() }),
  ah(async (req, res) => {
    const p = await req.db.Patient.findById(req.params.id);
    if (!p || p.erasedAt || p.deletedAt) throw notFound('Patient not found');
    const body = clean(req.body, req.now);
    const dup = await duplicate(req, { name: body.name ?? p.name, phone: body.phone ?? p.phone, cnic: body.cnic }, p._id);
    if (dup) throw conflict(dup);
    Object.assign(p, body);
    if (!p.mrNumber) p.mrNumber = await nextMr(req.clinicId);
    await p.save();
    await logActivity(req, { action: 'patient.edit', label: 'Edited patient', ref: p.mrNumber, detail: p.name });
    res.json(toPatient(p));
  }),
);

/** Soft delete: hides a duplicate or mistaken record. Visits and consultations are kept. */
r.delete(
  '/:id',
  requirePermission('patients.delete'),
  validate({ params: id, body: z.object({ reason: z.string().trim().min(3, 'Give a reason').max(200) }) }),
  ah(async (req, res) => {
    const p = await req.db.Patient.findById(req.params.id);
    if (!p || p.deletedAt) throw notFound('Patient not found');
    p.deletedAt = new Date();
    await p.save();
    await logActivity(req, { action: 'patient.delete', label: 'Removed patient record (kept)', ref: p.mrNumber, detail: `${p.name} · ${req.body.reason}` });
    res.json({ ok: true });
  }),
);

/** Right-to-erasure: removes personal details but keeps anonymous visit history for reports. */
r.post(
  '/:id/erase',
  requirePermission('patients.delete'),
  validate({ params: id, body: z.object({ confirmName: z.string().trim() }) }),
  ah(async (req, res) => {
    const p = await req.db.Patient.findById(req.params.id);
    if (!p || p.erasedAt) throw notFound('Patient not found');
    if (req.body.confirmName !== p.name) throw conflict('Type the patient’s full name exactly to confirm');
    const short = `Erased patient ${String(p._id).slice(-5)}`;
    const photo = p.photo;
    Object.assign(p, { name: short, phone: '0000000000', email: undefined, dob: undefined, cnic: undefined, guardianName: '', address: '', altPhone: '', emergencyContact: {}, photo: undefined, notes: '', consentMessages: false, erasedAt: new Date() });
    await p.save();
    await removeAsset(req.db, photo);
    await logActivity(req, { action: 'patient.erase', label: 'Erased patient data', detail: short });
    res.json({ ok: true });
  }),
);

/* ---------- photo (private: served only to signed-in staff with patients.view) ---------- */
const raw = (limit) => express.raw({ type: () => true, limit });
r.post(
  '/:id/photo',
  requirePermission('patients.edit'),
  validate({ params: id }),
  raw('2mb'),
  ah(async (req, res) => {
    const p = await req.db.Patient.findById(req.params.id);
    if (!p || p.deletedAt || p.erasedAt) throw notFound('Patient not found');
    const check = checkImage(req.body instanceof Uint8Array ? req.body : null, 'patient');
    if (!check.ok) throw badRequest(check.error);
    const a = await saveAsset(req.db, { kind: 'patient', mime: check.mime, bytes: req.body, userId: req.user.id });
    const old = p.photo;
    p.photo = a._id;
    await p.save();
    await removeAsset(req.db, old);
    await logActivity(req, { action: 'patient.photo', label: 'Changed patient photo', ref: p.mrNumber, detail: p.name });
    res.status(201).json(toPatient(p));
  }),
);
r.get(
  '/:id/photo',
  requirePermission('patients.view'),
  validate({ params: id }),
  ah(async (req, res) => {
    const p = await req.db.Patient.findById(req.params.id).lean();
    const a = p?.photo && (await req.db.Asset.findById(p.photo).lean()) && (await readAsset(p.photo));
    if (!a) throw notFound('No photo');
    for (const [k, v] of Object.entries({ 'Content-Type': a.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=300' })) res.setHeader(k, v);
    res.send(a.bytes);
  }),
);

/* ---------- documents (private) ---------- */
r.post(
  '/:id/documents',
  requirePermission('patients.edit'),
  validate({ params: id, query: z.object({ title: z.string().trim().min(2, 'Give the document a title').max(120), kind: z.enum(['Report', 'Referral', 'Scan', 'Prescription', 'Other']).default('Other') }) }),
  raw('6mb'),
  ah(async (req, res) => {
    const p = await req.db.Patient.findById(req.params.id).lean();
    if (!p || p.deletedAt || p.erasedAt) throw notFound('Patient not found');
    const check = checkImage(req.body instanceof Uint8Array ? req.body : null, 'document');
    if (!check.ok) throw badRequest(check.error);
    const a = await saveAsset(req.db, { kind: 'document', mime: check.mime, bytes: req.body, userId: req.user.id });
    const d = await req.db.PatientDoc.create({ patient: p._id, title: req.q.title, kind: req.q.kind, asset: a._id, uploadedBy: req.user.id });
    await logActivity(req, { action: 'patient.document', label: 'Uploaded document', ref: p.mrNumber, detail: `${p.name} · ${d.title}` });
    res.status(201).json({ id: String(d._id), title: d.title, kind: d.kind, createdAt: d.createdAt });
  }),
);
r.get(
  '/:id/documents/:docId',
  requirePermission('patients.view'),
  validate({ params: id.extend({ docId: oid }) }),
  ah(async (req, res) => {
    const d = await req.db.PatientDoc.findOne({ _id: req.params.docId, patient: req.params.id, deletedAt: { $exists: false } }).lean();
    const a = d && (await readAsset(d.asset));
    if (!a) throw notFound('Document not found');
    const ext = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[a.mime] || 'bin';
    const headers = { 'Content-Type': a.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Disposition': `inline; filename="${d.title.replace(/[^\w .-]/g, '_')}.${ext}"`, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" };
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    await logActivity(req, { action: 'patient.document.view', label: 'Opened document', detail: d.title });
    res.send(a.bytes);
  }),
);
r.delete(
  '/:id/documents/:docId',
  requirePermission('patients.edit'),
  validate({ params: id.extend({ docId: oid }) }),
  ah(async (req, res) => {
    const d = await req.db.PatientDoc.findOne({ _id: req.params.docId, patient: req.params.id, deletedAt: { $exists: false } });
    if (!d) throw notFound('Document not found');
    d.deletedAt = new Date();
    await d.save();
    await logActivity(req, { action: 'patient.document.delete', label: 'Removed document (kept)', detail: d.title });
    res.json({ ok: true });
  }),
);

export default r;
