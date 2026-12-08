/**
 * Report calculations over plain appointment objects. Pure and unit-tested:
 * routes load the documents, these functions do the maths.
 *
 * Appointment shape used here:
 * { ref, date, time, status, source, fee, treatmentName, doctorId, doctorName,
 *   patientId, patientGender, patientDob, payment: { status, method, amount } }
 */

const sum = (arr, f) => arr.reduce((t, x) => t + (f(x) || 0), 0);
const paidAmount = (a) => a.payment?.amount ?? a.fee ?? 0;

export function groupBy(arr, keyFn, valueFn = () => 1) {
  const m = new Map();
  for (const x of arr) {
    const k = keyFn(x) ?? 'Not stated';
    m.set(k, (m.get(k) || 0) + valueFn(x));
  }
  return [...m].map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value);
}

export function ageGroup(dob, at = new Date()) {
  if (!dob) return 'Not stated';
  const d = new Date(dob);
  let age = at.getFullYear() - d.getFullYear();
  if (at < new Date(at.getFullYear(), d.getMonth(), d.getDate())) age--;
  if (age < 18) return 'Under 18';
  if (age < 30) return '18–29';
  if (age < 45) return '30–44';
  if (age < 60) return '45–59';
  return '60+';
}
const AGE_ORDER = ['Under 18', '18–29', '30–44', '45–59', '60+', 'Not stated'];

/** Core figures for one period. `firstVisit` maps patientId → date of their first completed visit ever. */
export function periodFigures(appts, startDate, firstVisit = {}) {
  const done = appts.filter((a) => a.status === 'done');
  const paid = done.filter((a) => a.payment?.status === 'paid');
  const pending = done.filter((a) => a.payment?.status === 'pending');
  const waived = done.filter((a) => a.payment?.status === 'waived');
  const noshow = appts.filter((a) => a.status === 'noshow').length;
  const patients = new Set(done.map((a) => String(a.patientId)));
  const newPatients = [...patients].filter((id) => (firstVisit[id] ?? startDate) >= startDate).length;
  const revenue = sum(paid, paidAmount);
  return {
    visits: done.length,
    uniquePatients: patients.size,
    newPatients,
    returningPatients: patients.size - newPatients,
    revenue,
    outstanding: sum(pending, (a) => a.fee),
    waived: sum(waived, (a) => a.fee),
    paidVisits: paid.length,
    avgPerPaidVisit: paid.length ? Math.round(revenue / paid.length) : 0,
    noShows: noshow,
    noShowRate: done.length + noshow ? noshow / (done.length + noshow) : 0,
    cancellations: appts.filter((a) => a.status === 'cancel').length,
  };
}

/** Percentage change helper for the "vs last month" badges. */
export function change(now, prev, { points = false } = {}) {
  if (points) return { value: Math.round((now - prev) * 1000) / 10, unit: 'pts' };
  if (!prev) return { value: now ? null : 0, unit: '%' }; // null = new this period
  return { value: Math.round(((now - prev) / prev) * 1000) / 10, unit: '%' };
}

/**
 * Full monthly report.
 * @param {object} p
 * @param {string} p.month yyyy-mm
 * @param {object[]} p.current appointments in the month (to date for the current month)
 * @param {object[]} p.previous appointments in the same span of the previous month
 * @param {object} p.firstVisit patientId → first completed visit date
 * @param {object[]} p.doctors [{ id, name, title }]
 */
export function monthlyReport({ month, current, previous, firstVisit, doctors, today = new Date() }) {
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const prevStart = `${new Date(y, m - 2, 1).getFullYear()}-${String(new Date(y, m - 2, 1).getMonth() + 1).padStart(2, '0')}-01`;
  const daysInMonth = new Date(y, m, 0).getDate();
  const cur = periodFigures(current, start, firstVisit);
  const prev = periodFigures(previous, prevStart, firstVisit);
  const done = current.filter((a) => a.status === 'done');
  const paid = done.filter((a) => a.payment?.status === 'paid');

  const days = Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const daily = days.map((d) => ({
    date: d,
    visits: done.filter((a) => a.date === d).length,
    revenue: sum(paid.filter((a) => a.date === d), paidAmount),
  }));

  const heat = {};
  for (const a of done) {
    const wd = new Date(`${a.date}T00:00:00`).getDay();
    const h = Number(a.time.slice(0, 2));
    heat[`${wd}-${h}`] = (heat[`${wd}-${h}`] || 0) + 1;
  }

  const seen = new Map();
  for (const a of done) if (!seen.has(String(a.patientId))) seen.set(String(a.patientId), a);
  const uniq = [...seen.values()];

  const byDoctor = doctors.map((d) => {
    const mine = current.filter((a) => String(a.doctorId) === String(d.id));
    const f = periodFigures(mine, start, firstVisit);
    return { id: d.id, name: d.name, title: d.title, visits: f.visits, revenue: f.revenue, avgPerPaidVisit: f.avgPerPaidVisit, noShowRate: f.noShowRate, outstanding: f.outstanding };
  });

  return {
    month,
    isCurrentMonth: today.getFullYear() === y && today.getMonth() + 1 === m,
    figures: cur,
    previous: prev,
    changes: {
      visits: change(cur.visits, prev.visits),
      revenue: change(cur.revenue, prev.revenue),
      outstanding: change(cur.outstanding, prev.outstanding),
      avgPerPaidVisit: change(cur.avgPerPaidVisit, prev.avgPerPaidVisit),
      noShowRate: change(cur.noShowRate, prev.noShowRate, { points: true }),
      cancellations: change(cur.cancellations, prev.cancellations),
      uniquePatients: change(cur.uniquePatients, prev.uniquePatients),
    },
    daily,
    heat,
    revenueByMethod: groupBy(paid, (a) => a.payment.method, paidAmount),
    paymentStatus: groupBy(done, (a) => ({ paid: 'Paid', pending: 'Unpaid', waived: 'Waived' })[a.payment?.status] || 'Other', (a) => a.fee),
    revenueByTreatment: groupBy(paid, (a) => a.treatmentName, paidAmount),
    visitsByTreatment: groupBy(done, (a) => a.treatmentName),
    visitsBySource: groupBy(done, (a) => a.source),
    patientsByAge: groupBy(uniq, (a) => ageGroup(a.patientDob, today)).sort((a, b) => AGE_ORDER.indexOf(a.key) - AGE_ORDER.indexOf(b.key)),
    patientsByGender: groupBy(uniq, (a) => a.patientGender || 'Not stated'),
    byDoctor,
    unpaid: done
      .filter((a) => a.payment?.status === 'pending')
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
      .map((a) => ({ id: a.id, ref: a.ref, date: a.date, time: a.time, patientName: a.patientName, patientPhone: a.patientPhone, treatment: a.treatmentName, fee: a.fee })),
  };
}

/** Plain-text summary for "Copy summary". */
export function monthlySummary(r, clinic = 'HMS', currency = 'PKR') {
  const f = r.figures;
  const label = new Date(`${r.month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const pkr = (n) => (currency === 'PKR' ? `Rs ${Math.round(n).toLocaleString('en-PK')}` : `${currency} ${Math.round(n).toLocaleString('en-US')}`);
  return [
    `${clinic} — ${label}${r.isCurrentMonth ? ' (month to date)' : ''}`,
    `Visits completed: ${f.visits} (${f.uniquePatients} patients: ${f.newPatients} new, ${f.returningPatients} returning)`,
    `Revenue collected: ${pkr(f.revenue)} · Outstanding: ${pkr(f.outstanding)} · Avg per paid visit: ${pkr(f.avgPerPaidVisit)}`,
    `No-show rate: ${Math.round(f.noShowRate * 100)}% · Cancellations: ${f.cancellations}`,
    `Top treatment: ${r.visitsByTreatment[0]?.key ?? '—'}`,
  ].join('\n');
}

const KIND_LABEL = { consultation: 'Consultations', lab: 'Laboratory', radiology: 'Radiology', pharmacy: 'Pharmacy', room: 'Room charges', procedure: 'Procedures', ot: 'Operation theatre', other: 'Other' };
const top = (map, n = 8) => Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, value]) => ({ name, value }));
const round = (n) => Math.round(n * 100) / 100;

/**
 * Department figures for a period (Reports → Departments). Pure: the route loads the records.
 * Revenue is billed value by line kind (after each bill's discount, spread across its lines);
 * collections are money actually received in the period, net of refunds: bill payments, advance
 * deposits when taken (settling a bill from a deposit is not new money), and visit fees paid at the
 * desk without a bill (Phase 1 payments) so nothing is counted twice or missed.
 */
export function departmentReport({ from, to, invoices = [], labOrders = [], sales = [], batches = [], beds = [], admissions = [], visits = [], deposits = [], today }) {
  const inRange = (d) => d >= from && d <= to;
  const billed = {};
  const methods = {};
  let collected = 0;
  let outstanding = 0;
  for (const inv of invoices) {
    if (inv.status === 'void') continue;
    if (inRange(inv.date)) {
      const share = inv.subtotal > 0 ? inv.total / inv.subtotal : 1;
      for (const it of inv.items) billed[it.kind ?? 'other'] = (billed[it.kind ?? 'other'] ?? 0) + it.amount * share;
    }
    outstanding += Math.max(0, inv.balance ?? 0);
    for (const p of inv.payments ?? []) {
      const d = new Date(p.at).toISOString().slice(0, 10);
      if (!inRange(d) || p.method === 'Advance deposit') continue;
      const v = p.kind === 'refund' ? -p.amount : p.amount;
      methods[p.method] = (methods[p.method] ?? 0) + v;
      collected += v;
    }
  }
  for (const dep of deposits) {
    const d = new Date(dep.createdAt).toISOString().slice(0, 10);
    if (!inRange(d)) continue;
    methods[dep.method] = (methods[dep.method] ?? 0) + dep.amount;
    collected += dep.amount;
  }
  const billedVisits = new Set(invoices.filter((i) => i.status !== 'void').flatMap((i) => i.items.filter((x) => x.kind === 'consultation' && x.refId).map((x) => String(x.refId))));
  for (const v of visits) {
    if (billedVisits.has(String(v._id)) || v.payment?.status !== 'paid') continue;
    const amount = v.payment.amount ?? v.fee ?? 0;
    if (inRange(v.date)) billed.consultation = (billed.consultation ?? 0) + amount;
    const d = v.payment.paidAt ? new Date(v.payment.paidAt).toISOString().slice(0, 10) : v.date;
    if (!inRange(d)) continue;
    const m = v.payment.method || 'Cash';
    methods[m] = (methods[m] ?? 0) + amount;
    collected += amount;
  }
  const revenue = Object.entries(billed).map(([kind, value]) => ({ kind, name: KIND_LABEL[kind] ?? kind, value: round(value) })).sort((a, b) => b.value - a.value);

  const labIn = labOrders.filter((o) => inRange(o.date) && o.status !== 'cancelled');
  const tests = {};
  let abnormal = 0;
  let verified = 0;
  let tatHours = 0;
  for (const o of labIn)
    for (const i of o.items) {
      if (i.status === 'cancelled') continue;
      tests[i.name] = (tests[i.name] ?? 0) + 1;
      if (i.status === 'verified') {
        verified += 1;
        if (i.results?.some((x) => x.flag)) abnormal += 1;
        if (i.verifiedAt && o.createdAt) tatHours += (new Date(i.verifiedAt) - new Date(o.createdAt)) / 3600000;
      }
    }

  const salesIn = sales.filter((s) => inRange(s.date));
  const sold = {};
  let salesTotal = 0;
  for (const s of salesIn) {
    salesTotal += s.total;
    for (const it of s.items) sold[it.name] = (sold[it.name] ?? 0) + (it.qty - (it.returned ?? 0));
  }
  const live = batches.filter((b) => b.qty > 0);
  const stockValue = live.reduce((t, b) => t + b.qty * (b.costPrice ?? 0), 0);
  const expiring = live.filter((b) => b.expiry <= (today ? addDaysYmd(today, 90) : b.expiry)).length;

  const occupied = beds.filter((b) => b.status === 'occupied').length;
  const admitted = admissions.filter((a) => inRange(new Date(a.admittedAt).toISOString().slice(0, 10))).length;
  const done = admissions.filter((a) => a.discharge?.at && inRange(new Date(a.discharge.at).toISOString().slice(0, 10)));
  const alos = done.length ? done.reduce((t, a) => t + (new Date(a.discharge.at) - new Date(a.admittedAt)) / 86400000, 0) / done.length : 0;

  return {
    from,
    to,
    money: { billed: round(revenue.reduce((t, x) => t + x.value, 0)), collected: round(collected), outstanding: round(outstanding), revenue, methods: top(methods, 10).map((m) => ({ ...m, value: round(m.value) })) },
    lab: { orders: labIn.length, tests: Object.values(tests).reduce((a, b) => a + b, 0), verified, abnormal, avgTurnaroundHours: verified ? round(tatHours / verified) : 0, top: top(tests) },
    pharmacy: { sales: salesIn.length, total: round(salesTotal), top: top(sold), stockValue: round(stockValue), batches: live.length, expiringIn90Days: expiring },
    wards: { beds: beds.length, occupied, occupancy: beds.length ? Math.round((occupied / beds.length) * 100) : 0, admitted, discharged: done.length, avgStayDays: round(alos) },
  };
}
const addDaysYmd = (d, n) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
