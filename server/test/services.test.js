import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planAction, planRevert, paymentAfter } from '../src/services/transitions.js';
import { workingSlots, freeSlots, hoursSummary } from '../src/services/slots.js';
import { periodFigures, monthlyReport, ageGroup, change } from '../src/services/reports.js';
import { toCsv } from '../src/services/csv.js';

test('status machine allows only valid actions', () => {
  assert.deepEqual(planAction('await', 'approve').to, 'conf');
  assert.equal(planAction('done', 'approve').ok, false);
  assert.equal(planAction('conf', 'arrive').to, 'arrived');
  assert.equal(planAction('arrived', 'complete').to, 'done');
  assert.equal(planAction('conf', 'nope').ok, false);
});

test('undo only reverses known transitions', () => {
  assert.equal(planRevert('done', 'arrived').ok, true);
  assert.equal(planRevert('rej', 'await').ok, true);
  assert.equal(planRevert('done', 'rej').ok, false);
});

test('payment follows status', () => {
  assert.equal(paymentAfter('done', { status: 'due' }).status, 'pending');
  assert.equal(paymentAfter('noshow', { status: 'due' }).status, 'none');
  assert.equal(paymentAfter('done', { status: 'paid' }).status, 'paid');
  assert.equal(paymentAfter('conf', { status: 'pending' }).status, 'due');
});

const doctor = { hours: [{ day: 1, start: '10:00', end: '12:00' }], slotMinutes: 30, breaks: [{ start: '11:00', end: '11:30' }] };

test('working slots respect hours and breaks', () => {
  // 2026-11-30 is a Monday
  assert.deepEqual(workingSlots(doctor, '2026-11-30'), ['10:00', '10:30', '11:30']);
  assert.deepEqual(workingSlots(doctor, '2026-12-01'), []);
});

test('free slots remove bookings and past times', () => {
  assert.deepEqual(freeSlots(doctor, '2026-11-30', ['10:30']), ['10:00', '11:30']);
  assert.deepEqual(freeSlots(doctor, '2026-11-30', [], new Date('2026-11-30T10:15:00')), ['10:30', '11:30']);
  assert.deepEqual(freeSlots(doctor, '2026-11-30', [], new Date('2026-12-02T09:00:00')), []);
});

test('hours summary groups consecutive days', () => {
  const h = [1, 2, 3, 4, 5].map((day) => ({ day, start: '10:00', end: '18:00' }));
  assert.equal(hoursSummary(h), 'Mon–Fri · 10:00–18:00');
  assert.equal(hoursSummary([]), 'No working hours set');
});

const A = (o) => ({ ref: 'BK-1', date: '2026-11-03', time: '10:00', status: 'done', source: 'Phone', fee: 2000, treatmentName: 'GP', doctorId: 'd1', patientId: 'p1', payment: { status: 'paid', amount: 2000, method: 'Cash' }, ...o });

test('period figures: visits, revenue, outstanding, no-show rate, new patients', () => {
  const list = [
    A({}),
    A({ patientId: 'p2', payment: { status: 'pending' } }),
    A({ patientId: 'p3', status: 'noshow', payment: { status: 'none' } }),
    A({ patientId: 'p1', date: '2026-11-10', payment: { status: 'paid', amount: 1500, method: 'Card' } }),
  ];
  const f = periodFigures(list, '2026-11-01', { p1: '2026-10-01', p2: '2026-11-03' });
  assert.equal(f.visits, 3);
  assert.equal(f.revenue, 3500);
  assert.equal(f.outstanding, 2000);
  assert.equal(f.uniquePatients, 2);
  assert.equal(f.newPatients, 1);
  assert.equal(Math.round(f.noShowRate * 100), 25);
});

test('monthly report builds daily series and comparisons', () => {
  const r = monthlyReport({
    month: '2026-11',
    current: [A({}), A({ date: '2026-11-05', payment: { status: 'paid', amount: 3000, method: 'Card' } })],
    previous: [A({ date: '2026-10-03' })],
    firstVisit: { p1: '2026-10-03' },
    doctors: [{ id: 'd1', name: 'Dr. A' }],
    today: new Date('2026-12-03T12:00:00'),
  });
  assert.equal(r.daily.length, 30);
  assert.equal(r.daily[2].visits, 1);
  assert.equal(r.figures.revenue, 5000);
  assert.equal(r.changes.revenue.value, 150);
  assert.equal(r.revenueByMethod[0].key, 'Card');
  assert.equal(r.isCurrentMonth, false);
  assert.equal(r.byDoctor[0].visits, 2);
});

test('age groups and change helper', () => {
  const at = new Date('2026-12-03');
  assert.equal(ageGroup('2000-01-01', at), '18–29');
  assert.equal(ageGroup(null, at), 'Not stated');
  assert.deepEqual(change(10, 0), { value: null, unit: '%' });
  assert.deepEqual(change(0.2, 0.1, { points: true }), { value: 10, unit: 'pts' });
});

test('CSV quotes and neutralises formulas', () => {
  assert.equal(toCsv([['a,b', '=SUM(A1)', 'x"y']]), '"a,b",\'=SUM(A1),"x""y"');
});

test('OPD: start consultation only after check-in; undo goes back one step', async () => {
  const { planAction, planRevert } = await import('../src/services/transitions.js');
  assert.equal(planAction('arrived', 'start').to, 'consult');
  assert.equal(planAction('conf', 'start').ok, false);
  assert.equal(planAction('consult', 'complete').to, 'done');
  assert.equal(planRevert('consult', 'arrived').ok, true);
});

test('leave days have no slots', async () => {
  const { workingSlots, onLeave } = await import('../src/services/slots.js');
  const doc = { hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '10:00' })), slotMinutes: 20, breaks: [], leaves: [{ from: '2030-03-01', to: '2030-03-03' }] };
  assert.equal(workingSlots(doc, '2030-03-02').length, 0);
  assert.equal(workingSlots(doc, '2030-03-04').length, 3);
  assert.ok(onLeave(doc, '2030-03-03'));
  assert.equal(onLeave(doc, '2030-02-28'), null);
});

test('BMI and age', async () => {
  const { bmiOf, ageOf, formatCnic } = await import('../src/lib/serialize.js');
  assert.equal(bmiOf({ weightKg: 70, heightCm: 175 }), 22.9);
  assert.equal(bmiOf({ weightKg: 70 }), null);
  assert.equal(ageOf(new Date(2000, 5, 15), new Date(2026, 5, 14)), 25);
  assert.equal(ageOf(new Date(2000, 5, 15), new Date(2026, 5, 15)), 26);
  assert.equal(formatCnic('3520212345671'), '35202-1234567-1');
});
