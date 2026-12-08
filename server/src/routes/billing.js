import { Router } from 'express';
import { z } from 'zod';
import { BILL_KINDS, PAY_METHODS_ALL, INVOICE_STATUSES } from '../models/index.js';
import { ah, notFound, badRequest, conflict, escapeRegex, HttpError, addDays, newId } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { logActivity, nextRef } from '../services/activity.js';
import { createInvoice, pay, recalc, unbilled, linkBilled, openSession, sessionTotals, toInvoice } from '../services/billing.js';

/**
 * Billing: one bill can hold consultation, lab, radiology, pharmacy, room and procedure lines.
 * Payments may be partial; refunds and voiding need billing.delete (accountants and admins by default).
 * Every payment is tied to the cashier's open cash session, which is closed and counted at day end.
 */
const r = Router();
for (const p of ['id', 'patientId', 'panelId']) r.param(p, guardClinicId);
const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const amount = z.coerce.number().positive('Enter an amount above zero').max(100_000_000);
const POP = { path: 'patient', select: 'name mrNumber phone' };
const r2 = (n) => Math.round(n * 100) / 100;

r.get(
  '/invoices',
  requirePermission('billing.view'),
  validate({ query: z.object({ status: z.enum(['any', 'due', ...INVOICE_STATUSES]).default('any'), q: z.string().trim().max(80).default(''), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), patient: oid.optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(30) }) }),
  ah(async (req, res) => {
    const { status, q, from, to, patient, page, limit } = req.q;
    const f = {};
    if (status === 'due') f.status = { $in: ['unpaid', 'partial'] };
    else if (status !== 'any') f.status = status;
    if (patient) f.patient = patient;
    if (from || to) f.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
    if (q) {
      if (/^inv-?\d+$/i.test(q)) f.ref = q.toUpperCase().replace(/^INV-?/, 'INV-');
      else {
        const rx = new RegExp(escapeRegex(q), 'i');
        const pats = await req.db.Patient.find({ $or: [{ name: rx }, { mrNumber: rx }, { phone: new RegExp(escapeRegex(q.replace(/\D/g, '') || q)) }] }).select('_id').limit(200).lean();
        f.patient = { $in: pats.map((p) => p._id) };
      }
    }
    const [items, total, dueAll] = await Promise.all([
      req.db.Invoice.find(f).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate(POP).lean(),
      req.db.Invoice.countDocuments(f),
      req.db.Invoice.find({ status: { $in: ['unpaid', 'partial'] } }).select('balance').lean(),
    ]);
    res.json({ items: items.map(toInvoice), total, page, pages: Math.max(1, Math.ceil(total / limit)), outstanding: r2(dueAll.reduce((s, i) => s + i.balance, 0)), outstandingCount: dueAll.length });
  }),
);

r.get('/invoices/:id', requirePermission('billing.view'), validate({ params: z.object({ id: oid }) }), ah(async (req, res) => {
  const i = await req.db.Invoice.findById(req.params.id).populate(POP).lean();
  if (!i) throw notFound('Bill not found');
  res.json(toInvoice(i));
}));

/** What can go on a new bill for this patient, plus their unused advance deposits. */
r.get('/unbilled/:patientId', requirePermission('billing.create'), validate({ params: z.object({ patientId: oid }) }), ah(async (req, res) => {
  const p = await req.db.Patient.findById(req.params.patientId).lean();
  if (!p) throw notFound('Patient not found');
  const deps = await req.db.Deposit.find({ patient: p._id, remaining: { $gt: 0 }, refunded: { $ne: true } }).lean();
  res.json({ items: await unbilled(req, p._id), deposit: r2(deps.reduce((s, d) => s + d.remaining, 0)) });
}));

const line = z.object({ kind: z.enum(BILL_KINDS).default('other'), refId: oid.optional(), description: z.string().trim().min(2, 'Describe the item').max(200), qty: z.coerce.number().positive().max(10000).default(1), unitPrice: z.coerce.number().min(0, 'Price can’t be negative').max(100_000_000) });
r.post(
  '/invoices',
  requirePermission('billing.create'),
  validate({ body: z.object({ patientId: oid, items: z.array(line).min(1, 'Add at least one item').max(60), panelId: oid.optional(), discount: z.object({ percent: z.coerce.number().min(0).max(100).optional(), amount: z.coerce.number().min(0).optional(), reason: z.string().trim().max(200).optional() }).optional(), payment: z.object({ amount, method: z.enum(PAY_METHODS_ALL) }).optional(), notes: z.string().trim().max(500).optional() }) }),
  ah(async (req, res) => {
    const b = req.body;
    const patient = await req.db.Patient.findOne({ _id: b.patientId, deletedAt: { $exists: false } }).lean();
    if (!patient) throw notFound('Patient not found');
    const d = b.discount;
    if (d && (d.percent || d.amount)) {
      if (!req.user.permissions.includes('billing.edit')) throw new HttpError(403, 'Your role can’t give discounts');
      if (!d.reason) throw badRequest('Give a reason for the discount', { 'discount.reason': 'Give a reason for the discount' });
    }
    // Lines that point at an order must be that patient's, and not already billed.
    for (const it of b.items.filter((i) => i.refId)) {
      const M = { lab: req.db.LabOrder, radiology: req.db.RadiologyOrder, consultation: req.db.Appointment }[it.kind];
      if (!M) continue;
      const doc = await M.findOne({ _id: it.refId, patient: patient._id }).lean();
      if (!doc) throw badRequest(`“${it.description}” is not this patient’s`);
      if (it.kind !== 'consultation' && doc.invoice) throw conflict(`“${it.description}” is already on a bill`);
    }
    const inv = await createInvoice(req, { patient: patient._id, items: b.items, panel: b.panelId, notes: b.notes, discount: d && (d.percent || d.amount) ? { ...d, byName: req.user.name } : undefined });
    await linkBilled(req, inv);
    await logActivity(req, { action: 'invoice.create', label: 'Created bill', ref: inv.ref, detail: `${patient.name} · ${inv.total}` });
    if (b.payment) {
      const s = await openSession(req);
      await pay(req, inv, { ...b.payment, amount: Math.min(b.payment.amount, inv.balance), session: s?._id });
      await logActivity(req, { action: 'invoice.pay', label: 'Received payment', ref: inv.ref, detail: `${b.payment.method} · ${Math.min(b.payment.amount, inv.total)}` });
    }
    res.status(201).json(toInvoice((await req.db.Invoice.findById(inv._id).populate(POP).lean())));
  }),
);

/** Adds a line to an unpaid bill (e.g. a dressing done after the bill was made). */
r.post('/invoices/:id/items', requirePermission('billing.edit'), validate({ params: z.object({ id: oid }), body: line }), ah(async (req, res) => {
  const inv = await req.db.Invoice.findById(req.params.id);
  if (!inv) throw notFound('Bill not found');
  if (inv.status !== 'unpaid' && inv.status !== 'partial') throw conflict('Only an open bill can be changed');
  inv.items.push({ _id: newId(), ...req.body });
  recalc(inv);
  await inv.save();
  await linkBilled(req, inv);
  await logActivity(req, { action: 'invoice.edit', label: 'Added item to bill', ref: inv.ref, detail: `${req.body.description} · ${req.body.qty * req.body.unitPrice}` });
  res.json(toInvoice((await req.db.Invoice.findById(inv._id).populate(POP).lean())));
}));

r.post(
  '/invoices/:id/pay',
  requirePermission('billing.create'),
  validate({ params: z.object({ id: oid }), body: z.object({ amount, method: z.enum(PAY_METHODS_ALL), note: z.string().trim().max(200).optional() }) }),
  ah(async (req, res) => {
    const inv = await req.db.Invoice.findById(req.params.id);
    if (!inv) throw notFound('Bill not found');
    const s = await openSession(req);
    await pay(req, inv, { kind: 'payment', ...req.body, session: s?._id });
    await logActivity(req, { action: 'invoice.pay', label: 'Received payment', ref: inv.ref, detail: `${req.body.method} · ${req.body.amount}` });
    res.json(toInvoice((await req.db.Invoice.findById(inv._id).populate(POP).lean())));
  }),
);

r.post(
  '/invoices/:id/refund',
  requirePermission('billing.delete'),
  validate({ params: z.object({ id: oid }), body: z.object({ amount, method: z.enum(PAY_METHODS_ALL.filter((m) => m !== 'Advance deposit')), note: z.string().trim().min(3, 'Give a reason for the refund').max(200) }) }),
  ah(async (req, res) => {
    const inv = await req.db.Invoice.findById(req.params.id);
    if (!inv) throw notFound('Bill not found');
    const s = await openSession(req);
    await pay(req, inv, { kind: 'refund', ...req.body, session: s?._id });
    await logActivity(req, { action: 'invoice.refund', label: 'Refunded', ref: inv.ref, detail: `${req.body.amount} · ${req.body.note}` });
    res.json(toInvoice((await req.db.Invoice.findById(inv._id).populate(POP).lean())));
  }),
);

r.post(
  '/invoices/:id/void',
  requirePermission('billing.delete'),
  validate({ params: z.object({ id: oid }), body: z.object({ reason: z.string().trim().min(3, 'Give a reason').max(200) }) }),
  ah(async (req, res) => {
    const inv = await req.db.Invoice.findById(req.params.id);
    if (!inv) throw notFound('Bill not found');
    if (inv.status === 'void') throw conflict('This bill is already void');
    if (r2(inv.paid - inv.refunded) > 0) throw conflict('Refund the payments before voiding this bill');
    inv.status = 'void';
    inv.voidReason = req.body.reason;
    await inv.save();
    // Orders on a void bill can be billed again.
    for (const it of inv.items.filter((i) => i.refId)) {
      if (it.kind === 'lab') await req.db.LabOrder.updateOne({ _id: it.refId }, { $unset: { invoice: 1 } });
      if (it.kind === 'radiology') await req.db.RadiologyOrder.updateOne({ _id: it.refId }, { $unset: { invoice: 1 } });
      if (it.kind === 'consultation') await req.db.Appointment.updateOne({ _id: it.refId }, { $set: { 'payment.status': 'due' } });
    }
    await logActivity(req, { action: 'invoice.void', label: 'Voided bill', ref: inv.ref, detail: req.body.reason });
    res.json(toInvoice((await req.db.Invoice.findById(inv._id).populate(POP).lean())));
  }),
);

/* ---------- advance deposits ---------- */
const toDeposit = (d) => ({ id: String(d._id), ref: d.ref, amount: d.amount, remaining: d.remaining, method: d.method, note: d.note || '', by: d.byName || '', at: d.createdAt, refunded: Boolean(d.refunded), patient: d.patient?._id ? { id: String(d.patient._id), name: d.patient.name, mrNumber: d.patient.mrNumber } : { id: String(d.patient) } });
r.get('/deposits', requirePermission('billing.view'), validate({ query: z.object({ patient: oid.optional() }) }), ah(async (req, res) => {
  res.json((await req.db.Deposit.find(req.q.patient ? { patient: req.q.patient } : {}).sort({ createdAt: -1 }).limit(100).populate(POP).lean()).map(toDeposit));
}));
r.post(
  '/deposits',
  requirePermission('billing.create'),
  validate({ body: z.object({ patientId: oid, amount, method: z.enum(PAY_METHODS_ALL.filter((m) => m !== 'Advance deposit' && m !== 'Panel / insurance')), note: z.string().trim().max(200).optional(), admissionId: oid.optional() }) }),
  ah(async (req, res) => {
    const p = await req.db.Patient.findById(req.body.patientId).lean();
    if (!p) throw notFound('Patient not found');
    const s = await openSession(req);
    const d = await req.db.Deposit.create({ ref: await nextRef(req.clinicId, 'DEP'), patient: p._id, admission: req.body.admissionId, amount: req.body.amount, remaining: req.body.amount, method: req.body.method, note: req.body.note, byName: req.user.name, session: s?._id });
    await logActivity(req, { action: 'billing.deposit', label: 'Took advance deposit', ref: d.ref, detail: `${p.name} · ${d.amount}` });
    res.status(201).json(toDeposit({ ...d.toObject(), patient: p }));
  }),
);

/* ---------- panels (insurance, companies, welfare) ---------- */
const toPanel = (p) => ({ id: String(p._id), name: p.name, kind: p.kind, discountPercent: p.discountPercent, contact: p.contact || '', active: p.active });
const panelBody = z.object({ name: z.string().trim().min(2, 'Enter a name').max(100), kind: z.enum(['Insurance', 'Company', 'Welfare', 'Other']).default('Company'), discountPercent: z.coerce.number().min(0).max(100).default(0), contact: z.string().trim().max(200).optional(), active: z.boolean().optional() });
r.get('/panels', requirePermission('billing.view'), ah(async (req, res) => res.json((await req.db.Panel.find().sort({ name: 1 }).lean()).map(toPanel))));
r.post('/panels', requirePermission('billing.edit'), validate({ body: panelBody }), ah(async (req, res) => {
  const p = await req.db.Panel.create(req.body);
  await logActivity(req, { action: 'billing.panel', label: 'Added panel', detail: `${p.name} · ${p.discountPercent}%` });
  res.status(201).json(toPanel(p.toObject()));
}));
r.patch('/panels/:panelId', requirePermission('billing.edit'), validate({ params: z.object({ panelId: oid }), body: panelBody.partial() }), ah(async (req, res) => {
  const p = await req.db.Panel.findByIdAndUpdate(req.params.panelId, req.body, { new: true });
  if (!p) throw notFound('Panel not found');
  res.json(toPanel(p.toObject?.() ?? p));
}));

/* ---------- cash sessions (day closing per cashier) ---------- */
const toSession = (s, totals) => ({ id: String(s._id), user: s.userName, openedAt: s.openedAt, openingFloat: s.openingFloat, status: s.status, closedAt: s.closedAt ?? null, expected: s.status === 'closed' ? s.expected : totals ?? {}, countedCash: s.countedCash ?? null, difference: s.difference ?? null, note: s.note || '' });
r.get('/session', requirePermission('billing.create'), ah(async (req, res) => {
  const s = await openSession(req);
  res.json({ session: s ? toSession(s.toObject?.() ?? s, await sessionTotals(req, s._id)) : null });
}));
r.post('/session/open', requirePermission('billing.create'), validate({ body: z.object({ openingFloat: z.coerce.number().min(0).max(10_000_000).default(0) }) }), ah(async (req, res) => {
  if (await openSession(req)) throw conflict('Your cash session is already open');
  const s = await req.db.CashSession.create({ user: req.user.id, userName: req.user.name, openingFloat: req.body.openingFloat });
  await logActivity(req, { action: 'cash.open', label: 'Opened cash session', detail: `Float ${req.body.openingFloat}` });
  res.status(201).json({ session: toSession(s.toObject(), {}) });
}));
r.post('/session/close', requirePermission('billing.create'), validate({ body: z.object({ countedCash: z.coerce.number().min(0).max(100_000_000), note: z.string().trim().max(300).optional() }) }), ah(async (req, res) => {
  const s = await openSession(req);
  if (!s) throw conflict('You have no open cash session');
  const totals = await sessionTotals(req, s._id);
  const expectedCash = r2((s.openingFloat || 0) + (totals.Cash || 0));
  Object.assign(s, { status: 'closed', closedAt: new Date(), expected: { ...totals, 'Cash in drawer': expectedCash }, countedCash: req.body.countedCash, difference: r2(req.body.countedCash - expectedCash), note: req.body.note });
  await s.save();
  await logActivity(req, { action: 'cash.close', label: 'Closed cash session', detail: `Expected ${expectedCash} · counted ${req.body.countedCash} · difference ${s.difference}` });
  res.json({ session: toSession(s.toObject()) });
}));
r.get('/sessions', requirePermission('billing.edit'), ah(async (req, res) => res.json((await req.db.CashSession.find({ status: 'closed' }).sort({ closedAt: -1 }).limit(60).lean()).map((s) => toSession(s)))));

/** Today's takings by method and what is still owed. */
r.get('/summary', requirePermission('billing.view'), validate({ query: z.object({ days: z.coerce.number().int().min(1).max(366).default(1) }) }), ah(async (req, res) => {
  const from = addDays(req.today, -(req.q.days - 1));
  const invs = await req.db.Invoice.find({ 'payments.0': { $exists: true } }).select('payments').lean();
  const by = {};
  let collected = 0;
  for (const p of invs.flatMap((i) => i.payments)) {
    const day = new Date(p.at);
    const local = new Date(day.getTime() + (req.now.getTime() - Date.now()));
    const ymd = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
    if (ymd < from || p.method === 'Advance deposit') continue;
    const v = p.kind === 'refund' ? -p.amount : p.amount;
    by[p.method] = r2((by[p.method] || 0) + v);
    collected = r2(collected + v);
  }
  const deps = await req.db.Deposit.find({ remaining: { $gt: 0 } }).select('remaining').lean();
  res.json({ from, to: req.today, collected, byMethod: by, depositsHeld: r2(deps.reduce((s, d) => s + d.remaining, 0)) });
}));

export default r;
