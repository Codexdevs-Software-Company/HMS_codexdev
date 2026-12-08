import { Router } from 'express';
import { z } from 'zod';

import { ah, ymd, addDays, HttpError } from '../lib/http.js';
import { requirePermission, validate } from '../middleware/index.js';
import { groupBy, periodFigures, monthlyReport, monthlySummary, departmentReport } from '../services/reports.js';
import { sendCsv } from '../services/csv.js';
import { logActivity } from '../services/activity.js';

const r = Router();

/** Flattens a populated appointment into the shape the report service uses. */
const flat = (a) => ({
  id: String(a._id),
  ref: a.ref,
  date: a.date,
  time: a.time,
  status: a.status,
  source: a.source,
  fee: a.fee,
  treatmentName: a.treatmentName,
  doctorId: String(a.doctor?._id ?? a.doctor),
  doctorName: a.doctor?.name,
  patientId: String(a.patient?._id ?? a.patient),
  patientName: a.patient?.name,
  patientPhone: a.patient?.phone,
  patientGender: a.patient?.gender,
  patientDob: a.patient?.dob,
  payment: a.payment || {},
});
const POP = [
  { path: 'patient', select: 'name phone gender dob' },
  { path: 'doctor', select: 'name' },
];

/** Overview: last 30 days and the next 14 (the Reports screen). */
r.get(
  '/overview',
  requirePermission('reports.view'),
  ah(async (req, res) => {
    const today = req.today;
    const from = addDays(today, -30);
    const to = addDays(today, 14);
    const list = (await req.db.Appointment.find({ date: { $gte: from, $lte: to } }).populate(POP).lean()).map(flat);
    const past = list.filter((a) => a.date < today);
    const f = periodFigures(past, from);
    const days = Array.from({ length: 45 }, (_, i) => addDays(from, i));
    res.json({
      figures: { completed: f.visits, noShowRate: f.noShowRate, cancelled: f.cancellations, bookedAhead: list.filter((a) => a.date >= today && ['conf', 'await'].includes(a.status)).length },
      perDay: days.map((d) => ({ date: d, count: list.filter((a) => a.date === d && a.status !== 'cancel' && a.status !== 'rej').length, future: d > today })),
      topTreatments: groupBy(past, (a) => a.treatmentName),
      byDoctor: groupBy(past, (a) => a.doctorName),
      bySource: groupBy(past, (a) => a.source),
      outcomes: groupBy(past, (a) => a.status),
    });
  }),
);

const monthQ = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use yyyy-mm'), doctor: z.string().optional().default('all') });

async function buildMonthly(req, { month, doctor }) {
  const [y, m] = month.split('-').map(Number);
  const now = req.now;
  const isCurrent = now.getFullYear() === y && now.getMonth() + 1 === m;
  const start = `${month}-01`;
  const end = isCurrent ? ymd(now) : ymd(new Date(y, m, 0));
  const prevFirst = new Date(y, m - 2, 1);
  const prevStart = ymd(prevFirst);
  // Compare like with like: month-to-date vs the same days of last month.
  const prevEnd = isCurrent ? ymd(new Date(y, m - 2, Math.min(now.getDate(), new Date(y, m - 1, 0).getDate()))) : ymd(new Date(y, m - 1, 0));
  const docFilter = doctor !== 'all' ? { doctor } : {};
  const [cur, prev, doctors, firsts] = await Promise.all([
    req.db.Appointment.find({ date: { $gte: start, $lte: end }, ...docFilter }).populate(POP).lean(),
    req.db.Appointment.find({ date: { $gte: prevStart, $lte: prevEnd }, ...docFilter }).populate(POP).lean(),
    req.db.Doctor.find(doctor !== 'all' ? { _id: doctor } : {}).lean(),
    req.db.Appointment.aggregate([{ $match: { status: 'done' } }, { $group: { _id: '$patient', first: { $min: '$date' } } }]),
  ]);
  const firstVisit = Object.fromEntries(firsts.map((f) => [String(f._id), f.first]));
  return {
    report: monthlyReport({ month, current: cur.map(flat), previous: prev.map(flat), firstVisit, doctors: doctors.map((d) => ({ id: String(d._id), name: d.name, title: d.title })), today: now }),
    rows: cur.map(flat),
  };
}

r.get(
  '/monthly',
  requirePermission('reports.view'),
  validate({ query: monthQ }),
  ah(async (req, res) => {
    const { report } = await buildMonthly(req, req.q);
    res.json({ ...report, summary: monthlySummary(report, req.clinic.name, req.settings.regional.currency) });
  }),
);

r.get(
  '/monthly.csv',
  requirePermission('reports.view'),
  validate({ query: monthQ }),
  ah(async (req, res) => {
    const { rows } = await buildMonthly(req, req.q);
    await logActivity(req, { action: 'report.export', label: 'Exported CSV', detail: `Monthly report · ${req.q.month}` });
    sendCsv(res, `monthly-${req.q.month}.csv`, [
      ['Ref', 'Date', 'Time', 'Patient', 'Treatment', 'Doctor', 'Source', 'Status', `Fee (${req.settings.regional.currency})`, 'Payment', 'Method', 'Amount paid'],
      ...rows.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map((a) => [a.ref, a.date, a.time, a.patientName, a.treatmentName, a.doctorName, a.source, a.status, a.fee, a.payment.status, a.payment.method ?? '', a.payment.amount ?? '']),
    ]);
  }),
);

/** Departments: money by department and method, lab, pharmacy and wards, for a date range. */
const rangeQ = z
  .object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: 'The start date must be before the end date', path: ['from'] });
r.get(
  '/departments',
  requirePermission('reports.view'),
  validate({ query: rangeQ }),
  ah(async (req, res) => {
    const to = req.q.to ?? req.today;
    const from = req.q.from ?? `${to.slice(0, 7)}-01`;
    if (addDays(from, 366) < to) throw new HttpError(400, 'Choose a range of a year or less');
    const m = req.settings.modules;
    const since = new Date(`${from}T00:00:00Z`);
    const [invoices, labOrders, sales, batches, beds, admissions, visits, deposits] = await Promise.all([
      m.billing === false ? [] : req.db.Invoice.find({ $or: [{ date: { $gte: from, $lte: to } }, { updatedAt: { $gte: since } }, { balance: { $gt: 0 } }] }).lean(),
      m.lab === false ? [] : req.db.LabOrder.find({ date: { $gte: from, $lte: to } }).lean(),
      m.pharmacy === false ? [] : req.db.Sale.find({ date: { $gte: from, $lte: to } }).lean(),
      m.pharmacy === false && m.inventory === false ? [] : req.db.Batch.find({ qty: { $gt: 0 } }).lean(),
      m.ipd === false ? [] : req.db.Bed.find({}).lean(),
      m.ipd === false ? [] : req.db.Admission.find({ $or: [{ admittedAt: { $gte: since } }, { 'discharge.at': { $gte: since } }] }).lean(),
      req.db.Appointment.find({ date: { $gte: addDays(from, -31), $lte: to }, status: 'done' }).select('date fee payment').lean(),
      m.billing === false ? [] : req.db.Deposit.find({ createdAt: { $gte: since } }).lean(),
    ]);
    res.json({ ...departmentReport({ from, to, invoices, labOrders, sales, batches, beds, admissions, visits, deposits, today: req.today }), modules: { billing: m.billing !== false, lab: m.lab !== false, pharmacy: m.pharmacy !== false, ipd: m.ipd !== false } });
  }),
);

export default r;
