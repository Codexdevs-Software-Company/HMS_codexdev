import { Router } from 'express';
import { z } from 'zod';
import { BILL_KINDS, PAY_METHODS_ALL } from '../models/index.js';
import { ah, notFound, badRequest, conflict, HttpError, newId, subById } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { toPatient } from '../lib/serialize.js';
import { logActivity, nextRef } from '../services/activity.js';
import { createInvoice, openSession } from '../services/billing.js';
import { notifyPatient } from '../services/notify.js';

/**
 * IPD: wards and beds, admission, transfer, vitals chart, doctor and nursing notes, medication
 * orders and the administration record (MAR), charges during the stay, discharge summary and the
 * final bill. Room charges are worked out per bed: days in the bed × that bed's daily rate.
 */
const r = Router();
for (const p of ['id', 'wardId', 'bedId']) r.param(p, guardClinicId);
const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const n = (min, max) => z.union([z.literal(''), z.null(), z.coerce.number().min(min).max(max)]).optional().transform((v) => (v === '' || v == null ? undefined : v));
const r2 = (x) => Math.round(x * 100) / 100;

/** Days charged for a stay in one bed: every started 24 hours counts, at least one day. Pure. */
export const stayDays = (from, to) => Math.max(1, Math.ceil((new Date(to) - new Date(from)) / 86400000));

/* ---------- wards and beds ---------- */
const toBed = (b, adm) => ({ id: String(b._id), number: b.number, status: b.status, admission: adm ? { id: String(adm._id), ref: adm.ref, patient: adm.patient?.name ?? '', patientId: String(adm.patient?._id ?? adm.patient), since: adm.admittedAt, doctor: adm.doctor?.name ?? '' } : null });
r.get('/wards', requirePermission('ipd.view'), ah(async (req, res) => {
  const [wards, beds, adms] = await Promise.all([
    req.db.Ward.find({ active: true }).sort({ name: 1 }).lean(),
    req.db.Bed.find().sort({ number: 1 }).lean(),
    req.db.Admission.find({ status: 'admitted' }).populate({ path: 'patient', select: 'name' }).populate({ path: 'doctor', select: 'name' }).lean(),
  ]);
  const byId = new Map(adms.map((a) => [String(a._id), a]));
  const out = wards.map((w) => {
    const mine = beds.filter((b) => String(b.ward) === String(w._id));
    return { id: String(w._id), name: w.name, kind: w.kind, dailyRate: w.dailyRate, beds: mine.map((b) => toBed(b, b.admission ? byId.get(String(b.admission)) : null)), occupied: mine.filter((b) => b.status === 'occupied').length, total: mine.length };
  });
  const total = beds.length;
  const occupied = beds.filter((b) => b.status === 'occupied').length;
  res.json({ wards: out, total, occupied, available: beds.filter((b) => b.status === 'available').length, occupancy: total ? Math.round((occupied / total) * 100) : 0 });
}));
r.post(
  '/wards',
  requirePermission('ipd.edit'),
  validate({ body: z.object({ name: z.string().trim().min(2, 'Name the ward').max(60), kind: z.enum(['General', 'Semi-private', 'Private', 'ICU', 'Nursery', 'Emergency']).default('General'), dailyRate: z.coerce.number().min(0).max(10_000_000), beds: z.coerce.number().int().min(0).max(100).default(0), prefix: z.string().trim().max(8).optional() }) }),
  ah(async (req, res) => {
    if (await req.db.Ward.exists({ name: req.body.name, active: true })) throw conflict('A ward with this name exists');
    const w = await req.db.Ward.create({ name: req.body.name, kind: req.body.kind, dailyRate: req.body.dailyRate });
    const pre = req.body.prefix ?? req.body.name.slice(0, 1).toUpperCase();
    if (req.body.beds) await req.db.Bed.insertMany(Array.from({ length: req.body.beds }, (_, i) => ({ ward: w._id, number: `${pre}${i + 1}` })));
    await logActivity(req, { action: 'ipd.ward', label: 'Added ward', detail: `${w.name} · ${req.body.beds} beds · ${w.dailyRate}/day` });
    res.status(201).json({ id: String(w._id) });
  }),
);
r.patch('/wards/:wardId', requirePermission('ipd.edit'), validate({ params: z.object({ wardId: oid }), body: z.object({ dailyRate: z.coerce.number().min(0).max(10_000_000).optional(), name: z.string().trim().min(2).max(60).optional() }) }), ah(async (req, res) => {
  const w = await req.db.Ward.findByIdAndUpdate(req.params.wardId, req.body, { new: true });
  if (!w) throw notFound('Ward not found');
  await logActivity(req, { action: 'ipd.ward', label: 'Edited ward', detail: `${w.name} · ${w.dailyRate}/day` });
  res.json({ ok: true });
}));
r.post('/wards/:wardId/beds', requirePermission('ipd.edit'), validate({ params: z.object({ wardId: oid }), body: z.object({ number: z.string().trim().min(1, 'Number the bed').max(20) }) }), ah(async (req, res) => {
  if (!(await req.db.Ward.exists({ _id: req.params.wardId }))) throw notFound('Ward not found');
  if (await req.db.Bed.exists({ ward: req.params.wardId, number: req.body.number })) throw conflict('This bed number is taken in the ward');
  const b = await req.db.Bed.create({ ward: req.params.wardId, number: req.body.number });
  res.status(201).json(toBed(b.toObject()));
}));
r.patch('/beds/:bedId', requirePermission('ipd.edit'), validate({ params: z.object({ bedId: oid }), body: z.object({ status: z.enum(['available', 'cleaning', 'maintenance']) }) }), ah(async (req, res) => {
  const b = await req.db.Bed.findById(req.params.bedId);
  if (!b) throw notFound('Bed not found');
  if (b.status === 'occupied') throw conflict('A patient is in this bed. Transfer or discharge them first.');
  b.status = req.body.status;
  await b.save();
  res.json(toBed(b.toObject()));
}));

/* ---------- admissions ---------- */
const POP = [{ path: 'patient', select: 'name mrNumber phone gender dob allergies conditions bloodGroup guardianName guardianRelation consentMessages' }, { path: 'doctor', select: 'name qualifications registrationNo title' }];
function toAdmission(a, { full = false } = {}) {
  const base = { id: String(a._id), ref: a.ref, status: a.status, admittedAt: a.admittedAt, bed: a.bedLabel || '', bedId: a.bed ? String(a.bed) : null, dailyRate: a.dailyRate, reason: a.reason || '', diagnosis: a.diagnosis || '', patient: a.patient?._id ? toPatient(a.patient) : { id: String(a.patient) }, doctor: a.doctor?._id ? { id: String(a.doctor._id), name: a.doctor.name, qualifications: a.doctor.qualifications || '', registrationNo: a.doctor.registrationNo || '' } : null, dischargedAt: a.discharge?.at ?? null, invoiceId: a.invoice ? String(a.invoice) : null };
  if (!full) return base;
  return {
    ...base,
    transfers: a.transfers || [],
    vitals: (a.vitals || []).slice().sort((x, y) => new Date(y.at) - new Date(x.at)),
    notes: (a.notes || []).slice().sort((x, y) => new Date(y.at) - new Date(x.at)),
    medOrders: (a.medOrders || []).map((m) => ({ ...m, id: String(m._id) })),
    mar: (a.mar || []).slice().sort((x, y) => new Date(y.at) - new Date(x.at)).map((m) => ({ ...m, order: String(m.order) })),
    charges: (a.charges || []).map((c) => ({ ...c, id: String(c._id) })),
    discharge: a.discharge?.at ? a.discharge : null,
  };
}
async function load(req, id) {
  const a = await req.db.Admission.findById(id).populate(POP);
  if (!a) throw notFound('Admission not found');
  return a;
}
const open = (a) => {
  if (a.status !== 'admitted') throw conflict('This patient has been discharged');
};
/** Start of the stay in the current bed. */
const bedSince = (a) => (a.transfers?.length ? a.transfers[a.transfers.length - 1].at : a.admittedAt);

r.get('/admissions', requirePermission('ipd.view'), validate({ query: z.object({ status: z.enum(['admitted', 'discharged', 'all']).default('admitted') }) }), ah(async (req, res) => {
  const f = req.q.status === 'all' ? {} : { status: req.q.status };
  const list = await req.db.Admission.find(f).sort({ admittedAt: -1 }).limit(200).populate(POP).lean();
  res.json(list.map((a) => toAdmission(a)));
}));
r.get('/admissions/:id', requirePermission('ipd.view'), validate({ params: z.object({ id: oid }) }), ah(async (req, res) => {
  const a = await load(req, req.params.id);
  const [labs, deps] = await Promise.all([req.db.LabOrder.find({ admission: a._id }).sort({ createdAt: -1 }).lean(), req.db.Deposit.find({ patient: a.patient._id, remaining: { $gt: 0 }, refunded: { $ne: true } }).lean()]);
  const running = a.status === 'admitted' ? r2(stayDays(bedSince(a), new Date()) * a.dailyRate) : 0;
  const charged = r2((a.charges || []).reduce((s, c) => s + c.amount, 0));
  res.json({ ...toAdmission(a.toObject(), { full: true }), labOrders: labs.map((o) => ({ id: String(o._id), ref: o.ref, status: o.status, tests: o.items.map((i) => i.code).join(', ') })), totals: { charged, roomNow: running, estimate: r2(charged + running), deposits: r2(deps.reduce((s, d) => s + d.remaining, 0)) } });
}));

r.post(
  '/admissions',
  requirePermission('ipd.create'),
  validate({ body: z.object({ patientId: oid, bedId: oid, doctorId: oid.optional(), reason: z.string().trim().min(3, 'Give the reason for admission').max(500), diagnosis: z.string().trim().max(300).optional(), deposit: z.object({ amount: z.coerce.number().positive().max(100_000_000), method: z.enum(PAY_METHODS_ALL.filter((m) => !['Advance deposit', 'Panel / insurance'].includes(m))) }).optional() }) }),
  ah(async (req, res) => {
    const b = req.body;
    const patient = await req.db.Patient.findOne({ _id: b.patientId, deletedAt: { $exists: false }, erasedAt: { $exists: false } }).lean();
    if (!patient) throw notFound('Patient not found');
    if (await req.db.Admission.exists({ patient: patient._id, status: 'admitted' })) throw conflict(`${patient.name} is already admitted`);
    const doctor = b.doctorId ?? req.user.doctorId;
    if (doctor && !(await req.db.Doctor.exists({ _id: doctor }))) throw badRequest('Choose a doctor from the clinic');
    const bed = await req.db.Bed.findById(b.bedId).lean();
    if (!bed) throw notFound('Bed not found');
    const ward = await req.db.Ward.findById(bed.ward).lean();
    // Take the bed only if it is still free (two desks admitting at once can't both get it).
    const taken = await req.db.Bed.updateOne({ _id: bed._id, status: 'available' }, { $set: { status: 'occupied' } });
    if (!taken.modifiedCount) throw conflict(`Bed ${bed.number} is not free`);
    const a = await req.db.Admission.create({ ref: await nextRef(req.clinicId, 'ADM'), patient: patient._id, doctor, bed: bed._id, bedLabel: `${ward.name} · ${bed.number}`, dailyRate: ward.dailyRate, reason: b.reason, diagnosis: b.diagnosis, notes: [{ _id: newId(), kind: 'doctor', text: `Admitted: ${b.reason}`, byName: req.user.name }] });
    await req.db.Bed.updateOne({ _id: bed._id }, { $set: { admission: a._id } });
    if (b.deposit) {
      const s = await openSession(req);
      await req.db.Deposit.create({ ref: await nextRef(req.clinicId, 'DEP'), patient: patient._id, admission: a._id, amount: b.deposit.amount, remaining: b.deposit.amount, method: b.deposit.method, note: `Admission ${a.ref}`, byName: req.user.name, session: s?._id });
    }
    await logActivity(req, { action: 'ipd.admit', label: 'Admitted patient', ref: a.ref, detail: `${patient.name} · ${ward.name} ${bed.number}` });
    res.status(201).json(toAdmission((await load(req, a._id)).toObject()));
  }),
);

r.post('/admissions/:id/transfer', requirePermission('ipd.edit'), validate({ params: z.object({ id: oid }), body: z.object({ bedId: oid }) }), ah(async (req, res) => {
  const a = await load(req, req.params.id);
  open(a);
  if (String(a.bed) === req.body.bedId) throw badRequest('The patient is already in this bed');
  const bed = await req.db.Bed.findById(req.body.bedId).lean();
  if (!bed) throw notFound('Bed not found');
  const ward = await req.db.Ward.findById(bed.ward).lean();
  const got = await req.db.Bed.updateOne({ _id: bed._id, status: 'available' }, { $set: { status: 'occupied', admission: a._id } });
  if (!got.modifiedCount) throw conflict(`Bed ${bed.number} is not free`);
  const days = stayDays(bedSince(a), new Date());
  a.charges.push({ _id: newId(), date: req.today, kind: 'room', description: `${a.bedLabel}: ${days} day${days === 1 ? '' : 's'} × ${a.dailyRate}`, amount: r2(days * a.dailyRate), byName: 'System' });
  await req.db.Bed.updateOne({ _id: a.bed }, { $set: { status: 'cleaning' }, $unset: { admission: 1 } });
  const label = `${ward.name} · ${bed.number}`;
  a.transfers.push({ _id: newId(), from: a.bedLabel, to: label, at: new Date(), byName: req.user.name });
  Object.assign(a, { bed: bed._id, bedLabel: label, dailyRate: ward.dailyRate });
  await a.save();
  await logActivity(req, { action: 'ipd.transfer', label: 'Transferred patient', ref: a.ref, detail: `${a.transfers.at(-1).from} → ${label}` });
  res.json(toAdmission(a.toObject(), { full: true }));
}));

/** Vitals, notes, medication orders, doses given and charges: each its own small entry, never edited. */
r.post('/admissions/:id/vitals', requirePermission('ipd.edit'), validate({ params: z.object({ id: oid }), body: z.object({ bpSys: n(40, 300), bpDia: n(20, 200), pulse: n(20, 250), tempC: n(30, 45), spo2: n(40, 100), rr: n(4, 80), sugarMgDl: n(10, 1500), intakeMl: n(0, 20000), outputMl: n(0, 20000), note: z.string().trim().max(200).optional() }).refine((v) => Object.entries(v).some(([k, x]) => k !== 'note' && x !== undefined), 'Enter at least one reading') }), ah(async (req, res) => {
  const a = await load(req, req.params.id);
  open(a);
  a.vitals.push({ _id: newId(), ...req.body, byName: req.user.name, at: new Date() });
  await a.save();
  res.status(201).json(toAdmission(a.toObject(), { full: true }));
}));
r.post('/admissions/:id/notes', requirePermission('ipd.edit'), validate({ params: z.object({ id: oid }), body: z.object({ kind: z.enum(['doctor', 'nursing']).default('nursing'), text: z.string().trim().min(2, 'Write the note').max(2000) }) }), ah(async (req, res) => {
  const a = await load(req, req.params.id);
  open(a);
  if (req.body.kind === 'doctor' && !['doctor', 'clinic_admin'].includes(req.user.role)) throw new HttpError(403, 'Only doctors write doctor’s notes');
  a.notes.push({ _id: newId(), ...req.body, byName: req.user.name, at: new Date() });
  await a.save();
  res.status(201).json(toAdmission(a.toObject(), { full: true }));
}));
r.post('/admissions/:id/med-orders', requirePermission('ipd.edit'), validate({ params: z.object({ id: oid }), body: z.object({ drug: z.string().trim().min(2, 'Enter the medicine').max(120), dose: z.string().trim().min(1, 'Enter the dose').max(60), route: z.string().trim().max(30).default('Oral'), frequency: z.string().trim().min(1, 'How often?').max(60) }) }), ah(async (req, res) => {
  const a = await load(req, req.params.id);
  open(a);
  if (!['doctor', 'clinic_admin'].includes(req.user.role)) throw new HttpError(403, 'Only doctors prescribe medicines');
  a.medOrders.push({ _id: newId(), ...req.body, byName: req.user.name, startAt: new Date(), active: true });
  await a.save();
  await logActivity(req, { action: 'ipd.order', label: 'Medication ordered', ref: a.ref, detail: `${req.body.drug} ${req.body.dose} ${req.body.frequency}` });
  res.status(201).json(toAdmission(a.toObject(), { full: true }));
}));
r.post('/admissions/:id/med-orders/:orderId/stop', requirePermission('ipd.edit'), validate({ params: z.object({ id: oid, orderId: oid }) }), ah(async (req, res) => {
  const a = await load(req, req.params.id);
  if (!['doctor', 'clinic_admin'].includes(req.user.role)) throw new HttpError(403, 'Only doctors stop medicines');
  const m = subById(a.medOrders, req.params.orderId);
  if (!m) throw notFound('Medication order not found');
  Object.assign(m, { active: false, stoppedAt: new Date() });
  a.markModified?.('medOrders');
  await a.save();
  res.json(toAdmission(a.toObject(), { full: true }));
}));
r.post('/admissions/:id/mar', requirePermission('ipd.edit'), validate({ params: z.object({ id: oid }), body: z.object({ orderId: oid, status: z.enum(['given', 'held', 'refused']).default('given'), note: z.string().trim().max(200).optional() }) }), ah(async (req, res) => {
  const a = await load(req, req.params.id);
  open(a);
  const m = subById(a.medOrders, req.body.orderId);
  if (!m || !m.active) throw badRequest('That medicine is not an active order');
  if (req.body.status !== 'given' && !req.body.note) throw badRequest('Say why the dose was not given');
  a.mar.push({ _id: newId(), order: m._id, drug: `${m.drug} ${m.dose}`, status: req.body.status, note: req.body.note, byName: req.user.name, at: new Date() });
  await a.save();
  res.status(201).json(toAdmission(a.toObject(), { full: true }));
}));
r.post('/admissions/:id/charges', requirePermission('ipd.edit'), validate({ params: z.object({ id: oid }), body: z.object({ kind: z.enum(BILL_KINDS).default('procedure'), description: z.string().trim().min(2, 'Describe the charge').max(200), amount: z.coerce.number().positive().max(100_000_000) }) }), ah(async (req, res) => {
  const a = await load(req, req.params.id);
  open(a);
  a.charges.push({ _id: newId(), date: req.today, ...req.body, byName: req.user.name });
  await a.save();
  await logActivity(req, { action: 'ipd.charge', label: 'Added charge to admission', ref: a.ref, detail: `${req.body.description} · ${req.body.amount}` });
  res.status(201).json(toAdmission(a.toObject(), { full: true }));
}));

const medLine = z.object({ name: z.string().trim().min(1).max(120), dose: z.string().trim().max(40).optional(), frequency: z.string().trim().max(60).optional(), durationDays: z.union([z.literal(''), z.coerce.number().int().min(0).max(365)]).optional().transform((v) => (v === '' ? undefined : v)), instructionsUr: z.string().trim().max(300).optional() });
r.post(
  '/admissions/:id/discharge',
  requirePermission('ipd.edit'),
  validate({ params: z.object({ id: oid }), body: z.object({ condition: z.enum(['Recovered', 'Improved', 'Referred', 'LAMA', 'Expired']), diagnosis: z.string().trim().min(2, 'Give the final diagnosis').max(500), summary: z.string().trim().min(10, 'Write a short summary of the stay').max(4000), treatment: z.string().trim().max(2000).optional(), advice: z.string().trim().max(2000).optional(), medicines: z.array(medLine).max(30).default([]), followUp: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional() }) }),
  ah(async (req, res) => {
    const a = await load(req, req.params.id);
    open(a);
    if (!['doctor', 'clinic_admin'].includes(req.user.role)) throw new HttpError(403, 'Only a doctor can discharge a patient');
    const days = stayDays(bedSince(a), new Date());
    a.charges.push({ _id: newId(), date: req.today, kind: 'room', description: `${a.bedLabel}: ${days} day${days === 1 ? '' : 's'} × ${a.dailyRate}`, amount: r2(days * a.dailyRate), byName: 'System' });
    a.status = 'discharged';
    a.discharge = { ...req.body, at: new Date(), byName: req.user.name };
    for (const m of a.medOrders) if (m.active) Object.assign(m, { active: false, stoppedAt: new Date() });
    // One final bill for everything charged during the stay; advance deposits can pay it at the desk.
    const lines = a.charges.filter((c) => c.amount > 0).map((c) => ({ kind: c.kind, refId: a._id, description: `${c.date} · ${c.description}`, qty: 1, unitPrice: c.amount }));
    const credits = r2(a.charges.filter((c) => c.amount < 0).reduce((s, c) => s - c.amount, 0));
    const inv = await createInvoice(req, { patient: a.patient._id, admission: a._id, items: lines, discount: credits ? { amount: credits, reason: 'Returns during the stay', byName: 'System' } : undefined });
    a.invoice = inv._id;
    a.markModified?.('medOrders');
    await a.save();
    await req.db.Bed.updateOne({ _id: a.bed }, { $set: { status: 'cleaning' }, $unset: { admission: 1 } });
    await logActivity(req, { action: 'ipd.discharge', label: 'Discharged patient', ref: a.ref, detail: `${a.patient.name} · ${req.body.condition} · bill ${inv.ref} ${inv.total}` });
    await notifyPatient(req, a.patient, 'discharged', { ref: a.ref, followUp: req.body.followUp });
    res.json(toAdmission(a.toObject(), { full: true }));
  }),
);

export default r;
