/**
 * Billing rules shared by every module. Pure functions are unit-tested; the helpers that touch
 * the database take req (for the clinic-scoped req.db, the clinic clock and the user).
 */
import { HttpError, newId } from '../lib/http.js';
import { nextRef } from './activity.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Recomputes an invoice's totals and status from its lines, discount and payments. */
export function recalc(inv) {
  for (const it of inv.items) it.amount = r2((it.qty || 1) * (it.unitPrice || 0));
  inv.subtotal = r2(inv.items.reduce((s, it) => s + it.amount, 0));
  const d = inv.discount || {};
  const pct = Math.min(100, Math.max(0, Number(d.percent) || 0));
  const discount = pct ? r2((inv.subtotal * pct) / 100) : Math.min(inv.subtotal, r2(d.amount));
  inv.discount = { ...(d.toObject?.() ?? d), amount: discount, percent: pct };
  inv.total = r2(Math.max(0, inv.subtotal - discount));
  inv.paid = r2((inv.payments || []).filter((p) => p.kind !== 'refund').reduce((s, p) => s + p.amount, 0));
  inv.refunded = r2((inv.payments || []).filter((p) => p.kind === 'refund').reduce((s, p) => s + p.amount, 0));
  inv.balance = r2(inv.total - inv.paid + inv.refunded);
  if (inv.status !== 'void') {
    const net = inv.paid - inv.refunded;
    if (inv.refunded > 0 && net <= 0) inv.status = 'refunded';
    else if (inv.total > 0 && inv.balance <= 0) inv.status = 'paid';
    else if (net > 0) inv.status = 'partial';
    else inv.status = inv.total === 0 && inv.items.length ? 'paid' : 'unpaid';
  }
  return inv;
}

/** Checks a payment or refund amount against what the invoice allows. */
export function checkPayment(inv, kind, amount) {
  if (inv.status === 'void') return 'This bill is void';
  if (!(amount > 0)) return 'Enter an amount above zero';
  if (kind === 'payment' && amount > r2(inv.balance) + 0.001) return `Only ${r2(inv.balance)} is due on this bill`;
  if (kind === 'refund' && amount > r2(inv.paid - inv.refunded) + 0.001) return `At most ${r2(inv.paid - inv.refunded)} can be refunded`;
  return null;
}

/** Creates an invoice with lines; numbers it INV-…; applies the patient's panel discount when given. */
export async function createInvoice(req, { patient, items, panel, admission, notes, discount }) {
  if (!items?.length) throw new HttpError(400, 'Add at least one item to the bill');
  let pan = null;
  if (panel) {
    pan = await req.db.Panel.findOne({ _id: panel, active: true }).lean();
    if (!pan) throw new HttpError(400, 'Choose an active panel');
  }
  const doc = {
    ref: await nextRef(req.clinicId, 'INV'),
    patient,
    panel: pan?._id,
    panelName: pan?.name,
    date: req.today,
    items: items.map((i) => ({ _id: newId(), ...i, qty: i.qty ?? 1 })),
    discount: discount ?? (pan?.discountPercent ? { percent: pan.discountPercent, reason: `Panel: ${pan.name}` } : {}),
    admission,
    notes,
    createdByName: req.user?.name,
    payments: [],
  };
  recalc(doc);
  return req.db.Invoice.create(doc);
}

/** Records a payment or refund on an invoice and keeps linked appointments in step. */
export async function pay(req, inv, { kind = 'payment', amount, method, note, session }) {
  const err = checkPayment(inv, kind, amount);
  if (err) throw new HttpError(409, err);
  if (method === 'Advance deposit') {
    if (kind === 'refund') throw new HttpError(400, 'Refund to the patient by cash or transfer');
    await useDeposits(req, inv.patient, amount);
  }
  inv.payments.push({ _id: newId(), kind, amount: r2(amount), method, note, byName: req.user?.name, by: req.user?.id, session, at: new Date() });
  recalc(inv);
  await inv.save();
  await syncAppointments(req, inv, method);
  return inv;
}

/** Takes an amount from the patient's open advance deposits, oldest first. */
export async function useDeposits(req, patient, amount) {
  const deps = await req.db.Deposit.find({ patient, remaining: { $gt: 0 }, refunded: { $ne: true } }).sort({ createdAt: 1 });
  const available = deps.reduce((s, d) => s + d.remaining, 0);
  if (available + 0.001 < amount) throw new HttpError(409, `The patient has ${r2(available)} in advance deposits`);
  let left = amount;
  for (const d of deps) {
    if (left <= 0) break;
    const take = Math.min(d.remaining, left);
    d.remaining = r2(d.remaining - take);
    left = r2(left - take);
    await d.save();
  }
}

/** When a bill that holds consultation lines is settled, the visits show as paid too. */
async function syncAppointments(req, inv, method) {
  const ids = inv.items.filter((i) => i.kind === 'consultation' && i.refId).map((i) => i.refId);
  if (!ids.length) return;
  const paidUp = inv.status === 'paid';
  const appMethod = ['Cash', 'Card', 'JazzCash / Easypaisa', 'Bank transfer', 'Panel / insurance'].includes(method) ? method : 'Cash';
  for (const a of await req.db.Appointment.find({ _id: { $in: ids } })) {
    const line = inv.items.find((i) => String(i.refId) === String(a._id));
    a.payment = paidUp ? { status: 'paid', amount: line.amount, method: appMethod, paidAt: new Date(), recordedBy: req.user?.id } : { ...(a.payment?.toObject?.() ?? a.payment), status: 'pending' };
    await a.save();
  }
}

/** Unbilled work for a patient: visits with a fee due, lab and radiology orders not yet on a bill. */
export async function unbilled(req, patient) {
  const [appts, labs, rads, billed] = await Promise.all([
    req.db.Appointment.find({ patient, status: { $in: ['arrived', 'consult', 'done'] }, 'payment.status': 'due', fee: { $gt: 0 } }).sort({ date: -1 }).limit(20).lean(),
    req.db.LabOrder.find({ patient, invoice: { $exists: false }, status: { $ne: 'cancelled' } }).lean(),
    req.db.RadiologyOrder.find({ patient, invoice: { $exists: false }, status: { $ne: 'cancelled' } }).lean(),
    req.db.Invoice.find({ patient, status: { $ne: 'void' }, 'items.kind': 'consultation' }).select('items').lean(),
  ]);
  const onBill = new Set(billed.flatMap((b) => b.items.filter((i) => i.refId).map((i) => String(i.refId))));
  return [
    ...appts.filter((a) => !onBill.has(String(a._id))).map((a) => ({ kind: 'consultation', refId: String(a._id), description: `${a.treatmentName} · ${a.date} · ${a.ref}`, qty: 1, unitPrice: a.fee })),
    ...labs.map((o) => ({ kind: 'lab', refId: String(o._id), description: `Lab ${o.ref}: ${o.items.filter((i) => i.status !== 'cancelled').map((i) => i.name).join(', ')}`, qty: 1, unitPrice: o.items.filter((i) => i.status !== 'cancelled').reduce((s, i) => s + i.price, 0) })),
    ...rads.map((o) => ({ kind: 'radiology', refId: String(o._id), description: `${o.modality} ${o.name} · ${o.ref}`, qty: 1, unitPrice: o.price })),
  ];
}

/** After an invoice is created, link the orders it bills so they are not billed twice. */
export async function linkBilled(req, inv) {
  for (const it of inv.items) {
    if (!it.refId) continue;
    if (it.kind === 'lab') await req.db.LabOrder.updateOne({ _id: it.refId, invoice: { $exists: false } }, { $set: { invoice: inv._id } });
    if (it.kind === 'radiology') await req.db.RadiologyOrder.updateOne({ _id: it.refId, invoice: { $exists: false } }, { $set: { invoice: inv._id } });
    if (it.kind === 'consultation') await req.db.Appointment.updateOne({ _id: it.refId }, { $set: { 'payment.status': 'pending' } });
  }
}

/** The signed-in user's open cash session, if any. Payments are tied to it for the day's closing. */
export const openSession = (req) => req.db.CashSession.findOne({ user: req.user.id, status: 'open' });

/** Totals by method for a cash session (payments in, refunds out, deposits taken). */
export async function sessionTotals(req, sessionId) {
  const [invs, deps] = await Promise.all([req.db.Invoice.find({ 'payments.session': sessionId }).select('payments').lean(), req.db.Deposit.find({ session: sessionId }).lean()]);
  const by = {};
  for (const p of invs.flatMap((i) => i.payments).filter((p) => String(p.session) === String(sessionId))) {
    if (p.method === 'Advance deposit') continue; // money came in when the deposit was taken
    by[p.method] = r2((by[p.method] || 0) + (p.kind === 'refund' ? -p.amount : p.amount));
  }
  for (const d of deps) by[d.method] = r2((by[d.method] || 0) + d.amount);
  return by;
}

export const toInvoice = (i) =>
  i && {
    id: String(i._id),
    ref: i.ref,
    date: i.date,
    patient: i.patient?._id ? { id: String(i.patient._id), name: i.patient.name, mrNumber: i.patient.mrNumber || '', phone: i.patient.phone } : { id: String(i.patient) },
    panel: i.panelName || '',
    items: (i.items || []).map((it) => ({ id: String(it._id), kind: it.kind, refId: it.refId ? String(it.refId) : null, description: it.description, qty: it.qty, unitPrice: it.unitPrice, amount: it.amount })),
    subtotal: i.subtotal,
    discount: { amount: i.discount?.amount || 0, percent: i.discount?.percent || 0, reason: i.discount?.reason || '' },
    total: i.total,
    paid: i.paid,
    refunded: i.refunded,
    balance: i.balance,
    status: i.status,
    payments: (i.payments || []).map((p) => ({ kind: p.kind, amount: p.amount, method: p.method, note: p.note || '', at: p.at, by: p.byName || '' })),
    voidReason: i.voidReason || '',
    admissionId: i.admission ? String(i.admission) : null,
    createdBy: i.createdByName || '',
    createdAt: i.createdAt,
  };
