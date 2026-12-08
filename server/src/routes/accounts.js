import { Router } from 'express';
import { z } from 'zod';
import { EXPENSE_CATEGORIES } from '../models/index.js';
import { ah, notFound, badRequest, conflict, newId, addDays } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { logActivity } from '../services/activity.js';
import { departmentReport } from '../services/reports.js';

/**
 * Accounts & HR: expenses, staff records, daily attendance, monthly payroll (paying it books the
 * salaries as an expense) and a monthly profit & loss from money collected and money spent.
 */
const r = Router();
for (const p of ['id', 'employeeId']) r.param(p, guardClinicId);
const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const monthS = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month');
const ymdS = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date');
const r2 = (n) => Math.round(n * 100) / 100;
const daysIn = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();

/**
 * Payroll lines for a month. An absent day costs one day's basic (basic ÷ days in the month), a
 * half day half of that; leave is paid. Pure, so the rule is tested on its own.
 */
export function payrollLines(employees, attendance, month) {
  const perDay = (e) => (e.salary || 0) / daysIn(month);
  return employees.map((e) => {
    const mine = attendance.filter((a) => String(a.employee) === String(e._id) && a.date.startsWith(month));
    const absentDays = mine.filter((a) => a.status === 'absent').length + mine.filter((a) => a.status === 'half').length * 0.5;
    const deductions = r2(perDay(e) * absentDays);
    return { _id: newId(), employee: e._id, name: e.name, designation: e.designation ?? '', basic: e.salary || 0, allowances: e.allowances || 0, absentDays, deductions, net: r2((e.salary || 0) + (e.allowances || 0) - deductions) };
  });
}

/* ---------- expenses ---------- */
const toExp = (x) => ({ id: String(x._id), date: x.date, category: x.category, description: x.description, amount: x.amount, method: x.method, paidTo: x.paidTo ?? '', byName: x.byName ?? '', fromPayroll: Boolean(x.payroll) });
r.get(
  '/expenses',
  requirePermission('accounts.view'),
  validate({ query: z.object({ month: monthS.optional() }) }),
  ah(async (req, res) => {
    const month = req.q.month ?? req.today.slice(0, 7);
    const list = await req.db.Expense.find({ date: { $gte: `${month}-01`, $lte: `${month}-31` } }).sort({ date: -1, createdAt: -1 }).lean();
    const byCat = {};
    for (const x of list) byCat[x.category] = (byCat[x.category] ?? 0) + x.amount;
    res.json({ month, categories: EXPENSE_CATEGORIES, total: r2(list.reduce((t, x) => t + x.amount, 0)), byCategory: Object.entries(byCat).map(([name, value]) => ({ name, value: r2(value) })).sort((a, b) => b.value - a.value), items: list.map(toExp) });
  }),
);
r.post(
  '/expenses',
  requirePermission('accounts.create'),
  validate({ body: z.object({ date: ymdS, category: z.enum(EXPENSE_CATEGORIES), description: z.string().trim().min(2, 'What was it for?').max(200), amount: z.coerce.number().min(1, 'Enter the amount').max(100_000_000), method: z.enum(['Cash', 'Card', 'Bank transfer', 'Cheque', 'JazzCash / Easypaisa']).default('Cash'), paidTo: z.string().trim().max(100).optional() }) }),
  ah(async (req, res) => {
    if (req.body.date > req.today) throw badRequest('An expense can’t be in the future', { date: 'In the future' });
    const x = await req.db.Expense.create({ ...req.body, byName: req.user.name });
    await logActivity(req, { action: 'expense.add', label: 'Recorded expense', detail: `${x.category} · ${x.description} · ${x.amount}` });
    res.status(201).json(toExp(x.toObject()));
  }),
);
r.delete(
  '/expenses/:id',
  requirePermission('accounts.delete'),
  validate({ params: z.object({ id: oid }), body: z.object({ reason: z.string().trim().min(3, 'Give a reason').max(200) }) }),
  ah(async (req, res) => {
    const x = await req.db.Expense.findById(req.params.id).lean();
    if (!x) throw notFound('Expense not found');
    if (x.payroll) throw conflict('Salaries from a paid payroll can’t be removed here');
    await req.db.Expense.deleteOne({ _id: x._id });
    await logActivity(req, { action: 'expense.delete', label: 'Removed expense', detail: `${x.category} · ${x.description} · ${x.amount} · ${req.body.reason}` });
    res.json({ ok: true });
  }),
);

/* ---------- employees ---------- */
const toEmp = (e) => ({ id: String(e._id), name: e.name, designation: e.designation ?? '', department: e.department ?? '', phone: e.phone ?? '', cnic: e.cnic ?? '', joinDate: e.joinDate ?? '', salary: e.salary ?? 0, allowances: e.allowances ?? 0, active: e.active !== false });
const empBody = z.object({
  name: z.string().trim().min(2, 'Enter the name').max(80),
  designation: z.string().trim().max(80).optional(),
  department: z.string().trim().max(60).optional(),
  phone: z.string().trim().max(20).optional(),
  cnic: z.string().trim().transform((v) => v.replace(/\D/g, '')).pipe(z.string().regex(/^(\d{13})?$/, 'CNIC has 13 digits')).optional(),
  joinDate: ymdS.optional().or(z.literal('')),
  salary: z.coerce.number().min(0, 'Salary can’t be negative').max(10_000_000),
  allowances: z.coerce.number().min(0).max(10_000_000).default(0),
  active: z.boolean().optional(),
});
r.get('/employees', requirePermission('accounts.view'), ah(async (req, res) => res.json((await req.db.Employee.find({}).sort({ active: -1, name: 1 }).lean()).map(toEmp))));
r.post(
  '/employees',
  requirePermission('accounts.create'),
  validate({ body: empBody }),
  ah(async (req, res) => {
    const e = await req.db.Employee.create(req.body);
    await logActivity(req, { action: 'hr.employee', label: 'Added employee', detail: `${e.name} · ${e.designation ?? ''}` });
    res.status(201).json(toEmp(e.toObject()));
  }),
);
r.patch(
  '/employees/:employeeId',
  requirePermission('accounts.edit'),
  validate({ params: z.object({ employeeId: oid }), body: empBody.partial() }),
  ah(async (req, res) => {
    const e = await req.db.Employee.findByIdAndUpdate(req.params.employeeId, { $set: req.body }, { new: true }).lean();
    if (!e) throw notFound('Employee not found');
    await logActivity(req, { action: 'hr.employee', label: 'Changed employee', detail: `${e.name} · ${Object.keys(req.body).join(', ')}` });
    res.json(toEmp(e));
  }),
);

/* ---------- attendance ---------- */
r.get(
  '/attendance',
  requirePermission('accounts.view'),
  validate({ query: z.object({ date: ymdS.optional() }) }),
  ah(async (req, res) => {
    const date = req.q.date ?? req.today;
    const [emps, marks] = await Promise.all([req.db.Employee.find({ active: true }).sort({ name: 1 }).lean(), req.db.Attendance.find({ date }).lean()]);
    res.json({ date, rows: emps.map((e) => {
      const m = marks.find((x) => String(x.employee) === String(e._id));
      return { employeeId: String(e._id), name: e.name, designation: e.designation ?? '', status: m?.status ?? '', in: m?.in ?? '', out: m?.out ?? '' };
    }) });
  }),
);
r.put(
  '/attendance',
  requirePermission('accounts.edit'),
  validate({ body: z.object({ date: ymdS, entries: z.array(z.object({ employeeId: oid, status: z.enum(['present', 'absent', 'leave', 'half']), in: z.string().regex(/^(\d{2}:\d{2})?$/).optional(), out: z.string().regex(/^(\d{2}:\d{2})?$/).optional() })).min(1).max(500) }) }),
  ah(async (req, res) => {
    const { date, entries } = req.body;
    if (date > req.today) throw badRequest('Attendance can’t be marked for a future day');
    const paid = await req.db.Payroll.findOne({ month: date.slice(0, 7), status: 'paid' }).lean();
    if (paid) throw conflict('Payroll for this month is paid, so its attendance is locked');
    const ids = entries.map((x) => x.employeeId);
    if ((await req.db.Employee.countDocuments({ _id: { $in: ids } })) !== new Set(ids).size) throw badRequest('Choose employees of this clinic');
    for (const x of entries) {
      const set = { status: x.status, in: x.in || '', out: x.out || '', byName: req.user.name };
      const had = await req.db.Attendance.updateOne({ employee: x.employeeId, date }, { $set: set });
      if (!had.matchedCount && !had.modifiedCount && !(await req.db.Attendance.findOne({ employee: x.employeeId, date }).lean())) {
        try {
          await req.db.Attendance.create({ employee: x.employeeId, date, ...set });
        } catch (e) {
          if (e?.code !== 11000) throw e; // marked at the same moment by someone else: theirs stands
        }
      }
    }
    await logActivity(req, { action: 'hr.attendance', label: 'Marked attendance', detail: `${date} · ${entries.length} staff` });
    res.json({ ok: true, saved: entries.length });
  }),
);

/* ---------- payroll ---------- */
const toPayroll = (p) => ({ id: p._id ? String(p._id) : null, month: p.month, status: p.status, total: p.total, paidAt: p.paidAt ?? null, byName: p.byName ?? '', lines: p.lines.map((l) => ({ employeeId: String(l.employee), name: l.name, designation: l.designation, basic: l.basic, allowances: l.allowances, absentDays: l.absentDays, deductions: l.deductions, net: l.net })) });
async function draftFor(req, month) {
  const [emps, att] = await Promise.all([req.db.Employee.find({ active: true }).sort({ name: 1 }).lean(), req.db.Attendance.find({ date: { $gte: `${month}-01`, $lte: `${month}-31` } }).lean()]);
  const lines = payrollLines(emps, att, month);
  return { month, status: 'preview', lines, total: r2(lines.reduce((t, l) => t + l.net, 0)) };
}
r.get(
  '/payroll/:month',
  requirePermission('accounts.view'),
  validate({ params: z.object({ month: monthS }) }),
  ah(async (req, res) => {
    const saved = await req.db.Payroll.findOne({ month: req.params.month }).lean();
    res.json(toPayroll(saved ?? (await draftFor(req, req.params.month))));
  }),
);
/** Pays the month: freezes the lines and books one "Salaries" expense. Once only. */
r.post(
  '/payroll/:month/pay',
  requirePermission('accounts.create'),
  validate({ params: z.object({ month: monthS }), body: z.object({ method: z.enum(['Cash', 'Bank transfer', 'Cheque']).default('Bank transfer') }) }),
  ah(async (req, res) => {
    const month = req.params.month;
    if (month > req.today.slice(0, 7)) throw badRequest('A future month can’t be paid');
    if (await req.db.Payroll.findOne({ month }).lean()) throw conflict('This month’s payroll is already paid');
    const d = await draftFor(req, month);
    if (!d.lines.length) throw badRequest('Add employees before running payroll');
    let p;
    try {
      p = await req.db.Payroll.create({ month, lines: d.lines, total: d.total, status: 'paid', paidAt: new Date(), byName: req.user.name });
    } catch (e) {
      if (e?.code === 11000) throw conflict('This month’s payroll is already paid');
      throw e;
    }
    const lastDay = `${month}-${String(daysIn(month)).padStart(2, '0')}`;
    await req.db.Expense.create({ date: lastDay < req.today ? lastDay : req.today, category: 'Salaries', description: `Payroll ${month} · ${d.lines.length} staff`, amount: d.total, method: req.body.method, byName: req.user.name, payroll: p._id });
    await logActivity(req, { action: 'hr.payroll', label: 'Paid payroll', detail: `${month} · ${d.lines.length} staff · ${d.total}` });
    res.status(201).json(toPayroll(p.toObject()));
  }),
);

/* ---------- profit & loss ---------- */
r.get(
  '/pnl',
  requirePermission('accounts.view'),
  validate({ query: z.object({ month: monthS.optional() }) }),
  ah(async (req, res) => {
    const month = req.q.month ?? req.today.slice(0, 7);
    const from = `${month}-01`;
    const to = `${month}-${String(daysIn(month)).padStart(2, '0')}`;
    const since = new Date(`${from}T00:00:00Z`);
    const [invoices, expenses, visits, deposits] = await Promise.all([
      req.db.Invoice.find({ $or: [{ date: { $gte: from, $lte: to } }, { updatedAt: { $gte: since } }] }).lean(),
      req.db.Expense.find({ date: { $gte: from, $lte: to } }).lean(),
      req.db.Appointment.find({ date: { $gte: addDays(from, -31), $lte: to }, status: 'done' }).select('date fee payment').lean(),
      req.db.Deposit.find({ createdAt: { $gte: since } }).lean(),
    ]);
    const rep = departmentReport({ from, to, invoices, visits, deposits, today: req.today });
    const byCat = {};
    for (const x of expenses) byCat[x.category] = (byCat[x.category] ?? 0) + x.amount;
    const spent = r2(expenses.reduce((t, x) => t + x.amount, 0));
    res.json({
      month,
      income: { collected: rep.money.collected, billed: rep.money.billed, byDepartment: rep.money.revenue, byMethod: rep.money.methods },
      expenses: { total: spent, byCategory: Object.entries(byCat).map(([name, value]) => ({ name, value: r2(value) })).sort((a, b) => b.value - a.value) },
      net: r2(rep.money.collected - spent),
    });
  }),
);

export default r;
