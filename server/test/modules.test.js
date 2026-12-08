/** Unit tests for Phase 3–8 rules (no database). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flagFor, refTextFor, orderStatus, initialsOf } from '../src/services/lab.js';
import { recalc, checkPayment } from '../src/services/billing.js';

test('lab flags: low, high, abnormal choice, text never flagged', () => {
  const hb = { kind: 'number', refLow: 12, refHigh: 17 };
  assert.equal(flagFor(hb, '9.8'), 'L');
  assert.equal(flagFor(hb, '18'), 'H');
  assert.equal(flagFor(hb, '13.5'), '');
  assert.equal(flagFor(hb, ''), '');
  assert.equal(flagFor({ kind: 'choice', normalChoice: 'Negative' }, 'Positive'), 'A');
  assert.equal(flagFor({ kind: 'choice', normalChoice: 'Negative' }, 'Negative'), '');
  assert.equal(flagFor({ kind: 'text' }, 'anything'), '');
  assert.equal(refTextFor(hb), '12–17');
  assert.equal(refTextFor({ kind: 'number', refHigh: 200 }), '≤ 200');
  assert.equal(initialsOf('hassan ali raza'), 'H. A. R.');
});

test('lab order status follows its tests', () => {
  const o = (statuses, collectedAt) => ({ collectedAt, items: statuses.map((status) => ({ status })) });
  assert.equal(orderStatus(o(['ordered'])), 'ordered');
  assert.equal(orderStatus(o(['ordered'], new Date())), 'collected');
  assert.equal(orderStatus(o(['resulted', 'ordered'], new Date())), 'in_progress');
  assert.equal(orderStatus(o(['resulted', 'cancelled'], new Date())), 'resulted');
  assert.equal(orderStatus(o(['verified', 'verified'], new Date())), 'verified');
  assert.equal(orderStatus(o(['cancelled'])), 'cancelled');
});

test('bill totals: discount by percent or amount, part payment, refund', () => {
  const inv = { items: [{ qty: 2, unitPrice: 500 }, { qty: 1, unitPrice: 1000 }], discount: { percent: 10 }, payments: [] };
  recalc(inv);
  assert.equal(inv.subtotal, 2000);
  assert.equal(inv.discount.amount, 200);
  assert.equal(inv.total, 1800);
  assert.equal(inv.status, 'unpaid');
  inv.payments.push({ kind: 'payment', amount: 800 });
  recalc(inv);
  assert.equal(inv.status, 'partial');
  assert.equal(inv.balance, 1000);
  assert.equal(checkPayment(inv, 'payment', 1500), 'Only 1000 is due on this bill');
  inv.payments.push({ kind: 'payment', amount: 1000 });
  recalc(inv);
  assert.equal(inv.status, 'paid');
  assert.equal(checkPayment(inv, 'refund', 2000), 'At most 1800 can be refunded');
  inv.payments.push({ kind: 'refund', amount: 1800 });
  recalc(inv);
  assert.equal(inv.status, 'refunded');
  const flat = recalc({ items: [{ qty: 1, unitPrice: 300 }], discount: { amount: 500 }, payments: [] });
  assert.equal(flat.total, 0, 'a discount never takes the bill below zero');
});

test('stock: first expiry first out, expired batches skipped, short stock refused', async () => {
  const { planPick, suggestQty, daysTo } = await import('../src/services/stock.js');
  const b = [
    { id: 'late', qty: 50, expiry: '2027-06-01' },
    { id: 'soon', qty: 10, expiry: '2027-01-15' },
    { id: 'gone', qty: 99, expiry: '2026-01-01' },
  ];
  const p = planPick(b, 25, '2026-12-08');
  assert.deepEqual(p.map((x) => [x.batch.id, x.take]), [['soon', 10], ['late', 15]]);
  assert.equal(planPick(b, 61, '2026-12-08'), null, 'expired stock never counts');
  assert.equal(suggestQty({ dose: '1 tablet', frequency: 'Twice a day', durationDays: 5 }, { 'Twice a day': 2 }), 10);
  assert.equal(suggestQty({ dose: '1 tablet', frequency: 'When needed', durationDays: 5 }, { 'When needed': 0 }), 1);
  assert.equal(daysTo('2026-12-08', '2026-12-18'), 10);
});

test('IPD: every started day in a bed is charged, at least one', async () => {
  const { stayDays } = await import('../src/routes/ipd.js');
  assert.equal(stayDays('2026-12-01T10:00:00Z', '2026-12-01T18:00:00Z'), 1);
  assert.equal(stayDays('2026-12-01T10:00:00Z', '2026-12-02T10:00:00Z'), 1);
  assert.equal(stayDays('2026-12-01T10:00:00Z', '2026-12-02T10:01:00Z'), 2);
});

test('department report: billed after discount, refunds net off, lab and ward figures', async () => {
  const { departmentReport } = await import('../src/services/reports.js');
  const out = departmentReport({
    from: '2026-12-01',
    to: '2026-12-31',
    today: '2026-12-10',
    invoices: [
      { date: '2026-12-02', status: 'partial', subtotal: 1000, total: 900, balance: 400, items: [{ kind: 'lab', amount: 600 }, { kind: 'consultation', amount: 400 }], payments: [{ at: '2026-12-02T10:00:00Z', amount: 500, method: 'Cash' }] },
      { date: '2026-12-03', status: 'refunded', subtotal: 200, total: 200, balance: 0, items: [{ kind: 'pharmacy', amount: 200 }], payments: [{ at: '2026-12-03T10:00:00Z', amount: 200, method: 'Card' }, { at: '2026-12-04T10:00:00Z', amount: 200, method: 'Card', kind: 'refund' }] },
      { date: '2026-12-05', status: 'void', subtotal: 999, total: 999, balance: 999, items: [{ kind: 'other', amount: 999 }], payments: [] },
    ],
    labOrders: [{ date: '2026-12-02', status: 'verified', createdAt: '2026-12-02T08:00:00Z', items: [{ name: 'CBC', status: 'verified', verifiedAt: '2026-12-02T12:00:00Z', results: [{ flag: 'H' }] }, { name: 'LFT', status: 'cancelled' }] }],
    beds: [{ status: 'occupied' }, { status: 'available' }, { status: 'cleaning' }, { status: 'available' }],
    admissions: [{ admittedAt: '2026-12-01T10:00:00Z', discharge: { at: '2026-12-04T10:00:00Z' } }],
  });
  assert.equal(out.money.billed, 1100);
  assert.equal(out.money.revenue.find((r) => r.kind === 'lab').value, 540);
  assert.equal(out.money.collected, 500);
  assert.equal(out.money.outstanding, 400);
  assert.deepEqual(out.lab, { orders: 1, tests: 1, verified: 1, abnormal: 1, avgTurnaroundHours: 4, top: [{ name: 'CBC', value: 1 }] });
  assert.equal(out.wards.occupancy, 25);
  assert.equal(out.wards.avgStayDays, 3);
});

test('department report: desk-paid visit fees count once; deposits count when taken, not when used', async () => {
  const { departmentReport } = await import('../src/services/reports.js');
  const out = departmentReport({
    from: '2026-12-01',
    to: '2026-12-31',
    invoices: [{ date: '2026-12-05', status: 'paid', subtotal: 2500, total: 2500, balance: 0, items: [{ kind: 'consultation', refId: 'v1', amount: 2500 }], payments: [{ at: '2026-12-05T10:00:00Z', amount: 2500, method: 'Cash' }] }, { date: '2026-12-06', status: 'paid', subtotal: 9000, total: 9000, balance: 0, items: [{ kind: 'room', amount: 9000 }], payments: [{ at: '2026-12-06T10:00:00Z', amount: 9000, method: 'Advance deposit' }] }],
    visits: [{ _id: 'v1', date: '2026-12-05', fee: 2500, payment: { status: 'paid', amount: 2500, method: 'Cash' } }, { _id: 'v2', date: '2026-12-07', fee: 3000, payment: { status: 'paid', amount: 3000, method: 'Card', paidAt: '2026-12-07T12:00:00Z' } }, { _id: 'v3', date: '2026-12-07', fee: 3000, payment: { status: 'pending' } }],
    deposits: [{ createdAt: '2026-11-28T10:00:00Z', amount: 9000, method: 'Cash' }, { createdAt: '2026-12-02T10:00:00Z', amount: 5000, method: 'Card' }],
  });
  assert.equal(out.money.collected, 2500 + 3000 + 5000, 'bill + desk fee + December deposit');
  assert.equal(out.money.billed, 2500 + 9000 + 3000);
});

test('theatre: clashes by theatre or surgeon; the checklist must be done before starting', async () => {
  const { clashes, missingChecks } = await import('../src/routes/ot.js');
  const day = [{ _id: 'a', date: '2026-12-10', theatre: 'OT 1', surgeon: 's1', start: '09:00', durationMin: 90, status: 'scheduled' }, { _id: 'b', date: '2026-12-10', theatre: 'OT 2', surgeon: 's2', start: '09:00', durationMin: 60, status: 'cancelled' }];
  assert.equal(clashes(day, { date: '2026-12-10', theatre: 'OT 1', start: '10:00', durationMin: 30 }).length, 1, 'same theatre, overlapping');
  assert.equal(clashes(day, { date: '2026-12-10', theatre: 'OT 1', start: '10:30', durationMin: 30 }).length, 0, 'starts as the other ends');
  assert.equal(clashes(day, { date: '2026-12-10', theatre: 'OT 3', surgeon: 's1', start: '08:30', durationMin: 60 }).length, 1, 'same surgeon');
  assert.equal(clashes(day, { date: '2026-12-10', theatre: 'OT 2', start: '09:00', durationMin: 60 }).length, 0, 'cancelled bookings free the slot');
  assert.deepEqual(missingChecks({ consent: true }), ['Site marked', 'Allergies checked']);
  assert.deepEqual(missingChecks({ consent: true, siteMarked: true, allergiesChecked: true }), []);
});

test('payroll: absent days cost a day’s basic, half days half; leave is paid', async () => {
  const { payrollLines } = await import('../src/routes/accounts.js');
  const emps = [{ _id: 'e1', name: 'Asma', salary: 31000, allowances: 2000 }];
  const att = [
    { employee: 'e1', date: '2026-12-02', status: 'absent' },
    { employee: 'e1', date: '2026-12-03', status: 'half' },
    { employee: 'e1', date: '2026-12-04', status: 'leave' },
    { employee: 'e1', date: '2026-11-30', status: 'absent' },
  ];
  const [l] = payrollLines(emps, att, '2026-12');
  assert.equal(l.absentDays, 1.5);
  assert.equal(l.deductions, 1500);
  assert.equal(l.net, 31500);
});
