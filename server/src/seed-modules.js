/**
 * Sample data for the Phase 3–8 modules (lab, billing, pharmacy, inventory, wards, radiology,
 * theatre, emergency, accounts & HR, messages), so every screen has realistic records to try.
 * Called by seed.js for each sample clinic. Never used on production data.
 */
import mongoose from 'mongoose';
import { Counter, Deposit, LabTest, LabOrder, RadiologyExam, RadiologyOrder, Panel, Invoice, Item, Batch, Supplier, StockReceipt, StockMove, Sale, Ward, Bed, Admission, Notification, OtBooking, ErVisit, Expense, Employee, Attendance, Payroll } from './models/index.js';
import { addDays } from './lib/http.js';
import { recalc } from './services/billing.js';
import { flagFor, refTextFor, token } from './services/lab.js';
import { STANDARD_TESTS } from './data/labtests.js';
import { STANDARD_EXAMS } from './data/radiology.js';

const oid = () => String(new mongoose.Types.ObjectId());
const at = (date, hm = '10:00') => new Date(`${date}T${hm}:00+05:00`);
const hoursAgo = (h) => new Date(Date.now() - h * 3600000);

/**
 * @param ctx { clinic, C, today, patients, doctors, appts, encounters, users, full }
 *   full = every module (the main demo clinic); otherwise lab, billing and pharmacy only.
 */
export async function seedModules({ clinic, C, today, patients, doctors, appts, users, full, rnd }) {
  const refs = {};
  const ref = (p) => `${p}-${1000 + (refs[p] = (refs[p] ?? 0) + 1)}`;
  const userName = (role) => users.find((u) => u.role === role)?.name ?? 'Staff';
  const P = (i) => patients[i % patients.length];
  const D = (i) => doctors[i % doctors.length];

  /* ---------------- laboratory ---------------- */
  const tests = await LabTest.insertMany(STANDARD_TESTS.map((t) => ({ ...C, ...t })));
  const T = (code) => tests.find((t) => t.code === code);
  const labTech = userName('lab_technician');
  const value = (p, i) => {
    if (p.kind === 'choice') return i % 4 === 1 && p.choices.length > 1 ? p.choices[1] : p.normalChoice;
    if (p.kind === 'text') return '';
    const lo = p.refLow ?? 0;
    const hi = p.refHigh ?? lo * 2 + 10;
    const v = i % 3 === 1 ? hi * 1.25 : lo + (hi - lo) * (0.3 + rnd() * 0.4);
    return String(Math.round(v * 10) / 10);
  };
  const item = (t, status, i, timeAt) => {
    const base = { _id: oid(), test: t._id, code: t.code, name: t.name, category: t.category, sampleType: t.sampleType, price: t.price, parameters: t.parameters, status: 'ordered' };
    if (status === 'ordered') return base;
    const results = t.parameters.map((p) => {
      const v = value(p, i);
      return { name: p.name, unit: p.unit ?? '', value: v, flag: flagFor(p, v), refText: refTextFor(p) };
    });
    return { ...base, results, status, resultedAt: timeAt, resultedBy: labTech, ...(status === 'verified' ? { verifiedAt: new Date(timeAt.getTime() + 3600000), verifiedBy: labTech } : {}) };
  };
  const LAB_PLAN = [
    // [days ago, patient, tests, stage]
    [12, 3, ['CBC', 'ESR'], 'verified'],
    [9, 5, ['LIPID'], 'verified'],
    [6, 8, ['HBA1C', 'RFT'], 'verified'],
    [3, 0, ['CBC', 'NS1'], 'verified'],
    [1, 11, ['LFT'], 'verified'],
    [0, 2, ['CBC'], 'resulted'],
    [0, 14, ['FBS', 'URE'], 'collected'],
    [0, 6, ['TSH'], 'ordered'],
    [0, 9, ['CBC', 'MP'], 'ordered'],
  ];
  const labOrders = [];
  for (const [ago, pi, codes, stage] of LAB_PLAN) {
    const date = addDays(today, -ago);
    const t0 = ago ? at(date, '10:30') : hoursAgo(3);
    const ts = codes.map(T);
    labOrders.push({
      ...C,
      _id: oid(),
      ref: ref('LAB'),
      patient: P(pi)._id,
      doctor: D(pi)._id,
      orderedBy: D(pi).name,
      priority: pi === 9 ? 'urgent' : 'routine',
      clinicalNotes: pi === 0 ? 'Fever 4 days, ?dengue' : pi === 9 ? 'High fever with rigors' : '',
      date,
      status: stage === 'collected' ? 'collected' : stage === 'ordered' ? 'ordered' : stage,
      collectedAt: stage === 'ordered' ? undefined : new Date(t0.getTime() + 900000),
      sampleId: stage === 'ordered' ? undefined : `S${date.replace(/-/g, '').slice(2)}${String(labOrders.length + 1).padStart(3, '0')}`,
      verifyToken: token(),
      createdAt: t0,
      items: ts.map((t, i) => item(t, stage === 'collected' ? 'ordered' : stage, i + labOrders.length, new Date(t0.getTime() + 3 * 3600000))),
    });
  }

  /* ---------------- billing ---------------- */
  const panels = await Panel.insertMany([
    { ...C, name: 'State Life Insurance', kind: 'Insurance', discountPercent: 10, contact: 'Claims desk 0800-00000' },
    { ...C, name: 'Packages Ltd staff', kind: 'Company', discountPercent: 15 },
  ]);
  const invoices = [];
  const bill = (patient, date, items, payments, extra = {}) => {
    const inv = recalc({ ...C, _id: oid(), ref: ref('INV'), patient, date, items: items.map((x) => ({ _id: oid(), qty: 1, ...x })), discount: extra.discount ?? {}, payments: payments.map((p) => ({ _id: oid(), kind: 'payment', byName: userName('receptionist'), at: at(date, '18:00'), ...p })), createdByName: userName('receptionist'), status: 'unpaid', ...extra });
    invoices.push(inv);
    return inv;
  };
  // Lab bills: older ones paid, today's waiting.
  for (const o of labOrders) {
    const amount = o.items.reduce((s, x) => s + x.price, 0);
    const inv = bill(o.patient, o.date, [{ kind: 'lab', refId: o._id, description: `Lab ${o.ref}: ${o.items.map((x) => x.name).join(', ')}`, unitPrice: amount }], o.date < today || o.status === 'resulted' ? [{ amount, method: o.date < today ? 'Cash' : 'Card' }] : []);
    o.invoice = inv._id;
  }
  // Consultation bills for recent paid visits.
  for (const a of appts.filter((x) => x.status === 'done' && x.date >= addDays(today, -20) && x.payment?.status === 'paid').slice(-24)) {
    bill(a.patient, a.date, [{ kind: 'consultation', refId: a._id, description: `${a.treatmentName} · ${a.ref}`, unitPrice: a.fee }], [{ amount: a.fee, method: a.payment.method === 'Panel / insurance' ? 'Panel / insurance' : a.payment.method || 'Cash' }]);
  }
  // A part-paid health check with a panel discount, and an older unpaid one.
  bill(P(4)._id, addDays(today, -2), [{ kind: 'consultation', description: 'Health check', unitPrice: 6500 }, { kind: 'lab', description: 'Lipid profile and HbA1c', unitPrice: 3600 }], [{ amount: 5000, method: 'Cash' }], { panel: panels[0]._id, panelName: panels[0].name, discount: { percent: 10, reason: 'State Life panel', byName: userName('receptionist') } });
  bill(P(7)._id, addDays(today, -5), [{ kind: 'procedure', description: 'Wound dressing', unitPrice: 1500 }], []);
  await LabOrder.insertMany(labOrders);

  /* ---------------- pharmacy and inventory ---------------- */
  const [sup1, sup2] = await Supplier.insertMany([
    { ...C, name: 'Mehran Pharma Distributors', phone: '042 3500 1122', contact: 'Asif' },
    { ...C, name: 'Lahore Surgical Supplies', phone: '042 3700 3344', contact: 'Naeem' },
  ]);
  const MEDS = [
    // name, generic, strength, form, unit, price, cost, reorder, qty, expiryDays
    ['Panadol', 'Paracetamol', '500 mg', 'Tablet', 'tablet', 3, 1.8, 200, 1800, 420],
    ['Augmentin', 'Amoxicillin + clavulanate', '625 mg', 'Tablet', 'tablet', 52, 38, 60, 240, 300],
    ['Azomax', 'Azithromycin', '500 mg', 'Tablet', 'tablet', 95, 70, 30, 18, 260],
    ['Glucophage', 'Metformin', '500 mg', 'Tablet', 'tablet', 6, 4, 200, 900, 500],
    ['Norvasc', 'Amlodipine', '5 mg', 'Tablet', 'tablet', 22, 15, 100, 420, 380],
    ['Risek', 'Omeprazole', '20 mg', 'Capsule', 'capsule', 18, 12, 100, 300, 75],
    ['Brufen syrup', 'Ibuprofen', '100 mg/5 ml', 'Syrup', 'bottle', 160, 115, 20, 34, 200],
    ['Ventolin inhaler', 'Salbutamol', '100 mcg', 'Inhaler', 'inhaler', 520, 410, 10, 6, 340],
    ['Ceftriaxone injection', 'Ceftriaxone', '1 g', 'Injection', 'vial', 310, 230, 30, 80, 410],
    ['Normal saline 1 L', 'Sodium chloride 0.9%', '1000 ml', 'Infusion', 'bag', 180, 130, 40, 120, 520],
    ['ORS sachet', 'Oral rehydration salts', '', 'Sachet', 'sachet', 25, 15, 100, 260, 30],
  ];
  const GENERAL = [
    ['Surgical gloves (box of 100)', 'Supply', 'box', 950, 20, 46],
    ['IV cannula 20G', 'Supply', 'piece', 60, 100, 300],
    ['Syringes 5 ml', 'Supply', 'piece', 15, 300, 1200],
    ['Gauze rolls', 'Supply', 'roll', 120, 30, 18],
    ['EDTA blood tubes', 'Supply', 'tube', 18, 200, 650],
  ];
  const items = await Item.insertMany([
    ...MEDS.map(([name, generic, strength, form, unit, salePrice, , reorderLevel]) => ({ ...C, store: 'pharmacy', name, generic, strength, form, unit, salePrice, reorderLevel, category: 'Medicine' })),
    ...GENERAL.map(([name, form, unit, salePrice, reorderLevel]) => ({ ...C, store: 'general', name, form, unit, salePrice, reorderLevel, category: 'Consumables' })),
  ]);
  const batches = [];
  const receiptLines = [];
  MEDS.forEach(([name, , , , , , cost, , qty, exp], i) => {
    const it = items.find((x) => x.name === name);
    batches.push({ ...C, _id: oid(), item: it._id, batchNo: `B${24100 + i}`, expiry: addDays(today, exp), qty, received: qty + 40, costPrice: cost, supplier: sup1._id });
    receiptLines.push({ _id: oid(), item: it._id, name, batchNo: `B${24100 + i}`, expiry: addDays(today, exp), qty: qty + 40, costPrice: cost });
  });
  // One expired batch to show the alert, and a second, older Panadol batch (sold first).
  batches.push({ ...C, _id: oid(), item: items.find((x) => x.name === 'Brufen syrup')._id, batchNo: 'B23077', expiry: addDays(today, -12), qty: 9, received: 40, costPrice: 110, supplier: sup1._id });
  batches.push({ ...C, _id: oid(), item: items.find((x) => x.name === 'Panadol')._id, batchNo: 'B23901', expiry: addDays(today, 60), qty: 300, received: 1000, costPrice: 1.7, supplier: sup1._id });
  GENERAL.forEach(([name, , , , , qty], i) => {
    const it = items.find((x) => x.name === name);
    batches.push({ ...C, _id: oid(), item: it._id, batchNo: `G${5100 + i}`, expiry: addDays(today, 700), qty, received: qty, costPrice: Math.round(it.salePrice * 0.75), supplier: sup2._id });
  });
  await Batch.insertMany(batches);
  await StockReceipt.insertMany([{ ...C, ref: ref('GRN'), supplier: sup1._id, supplierName: sup1.name, supplierInvoice: 'MPD-88213', lines: receiptLines, total: Math.round(receiptLines.reduce((s, l) => s + l.qty * l.costPrice, 0)), byName: userName('pharmacist'), date: addDays(today, -20) }]);
  await StockMove.insertMany(batches.map((b) => ({ ...C, item: b.item, batch: b._id, qty: b.received, kind: 'receive', ref: 'GRN-1001', byName: userName('pharmacist'), createdAt: at(addDays(today, -20)) })));
  const sales = [];
  const SALES = [
    [6, 1, [['Augmentin', 14], ['Panadol', 10]]],
    [4, 13, [['Glucophage', 60]]],
    [2, 15, [['Norvasc', 30], ['Risek', 14]]],
    [1, null, [['ORS sachet', 6], ['Panadol', 10]]],
    [0, 16, [['Ventolin inhaler', 1]]],
  ];
  for (const [ago, pi, lines] of SALES) {
    const date = addDays(today, -ago);
    const li = lines.map(([name, qty]) => {
      const it = items.find((x) => x.name === name);
      const b = batches.find((x) => String(x.item) === String(it._id) && x.expiry > today);
      return { _id: oid(), item: it._id, name: `${it.name} ${it.strength}`.trim(), batch: b._id, batchNo: b.batchNo, expiry: b.expiry, qty, unitPrice: it.salePrice, amount: qty * it.salePrice };
    });
    const total = li.reduce((s, x) => s + x.amount, 0);
    const patient = pi === null ? undefined : P(pi)._id;
    const sid = oid();
    const inv = patient ? bill(patient, date, [{ kind: 'pharmacy', refId: sid, description: `Pharmacy ${'PH-' + (1001 + sales.length)}`, unitPrice: total }], [{ amount: total, method: 'Cash' }]) : null;
    sales.push({ ...C, _id: sid, ref: ref('PH'), patient, customerName: patient ? undefined : 'Walk-in customer', items: li, subtotal: total, total, invoice: inv?._id, byName: userName('pharmacist'), date, createdAt: at(date, '13:00') });
  }
  await Sale.insertMany(sales);

  /* ---------------- wards and admissions ---------------- */
  let admissions = [];
  if (full) {
    const wards = await Ward.insertMany([
      { ...C, name: 'General ward', kind: 'General', dailyRate: 3500 },
      { ...C, name: 'Private rooms', kind: 'Private', dailyRate: 9000 },
      { ...C, name: 'ICU', kind: 'ICU', dailyRate: 18000 },
    ]);
    const beds = [];
    const mk = (w, prefix, n) => Array.from({ length: n }, (_, i) => beds.push({ ...C, _id: oid(), ward: w._id, number: `${prefix}${i + 1}`, status: 'available' }));
    mk(wards[0], 'G', 8);
    mk(wards[1], 'P', 3);
    mk(wards[2], 'ICU-', 2);
    const nurse = userName('nurse');
    const ADM = [
      // patient, bed, ward, days in, reason, diagnosis
      [0, 'G2', wards[0], 2, 'Dengue fever with low platelets', 'Dengue fever'],
      [5, 'P1', wards[1], 1, 'Uncontrolled blood sugar with vomiting', 'Type 2 diabetes, hyperglycaemia'],
      [12, 'ICU-1', wards[2], 0, 'Shortness of breath, SpO₂ 88%', 'Community-acquired pneumonia'],
    ];
    for (const [pi, bedNo, w, days, reason, diagnosis] of ADM) {
      const b = beds.find((x) => x.number === bedNo);
      const id = oid();
      const t0 = hoursAgo(days * 24 + 5);
      const vit = Array.from({ length: Math.max(2, days * 3) }, (_, k) => ({ _id: oid(), at: new Date(t0.getTime() + (k + 1) * 6 * 3600000), byName: nurse, bpSys: 110 + Math.round(rnd() * 25), bpDia: 70 + Math.round(rnd() * 12), pulse: k === 0 ? 108 : 84 + Math.round(rnd() * 14), tempC: k === 0 ? 38.6 : Math.round((36.8 + rnd() * 1.1) * 10) / 10, spo2: bedNo.startsWith('ICU') ? 90 + k : 97 })).filter((v) => v.at < new Date());
      const order = oid();
      admissions.push({
        ...C,
        _id: id,
        ref: ref('ADM'),
        patient: P(pi)._id,
        doctor: D(pi)._id,
        bed: b._id,
        bedLabel: `${w.name} · ${bedNo}`,
        dailyRate: w.dailyRate,
        admittedAt: t0,
        reason,
        diagnosis,
        status: 'admitted',
        vitals: vit,
        notes: [
          { _id: oid(), at: new Date(t0.getTime() + 1800000), byName: D(pi).name, kind: 'doctor', text: `Admitted for ${reason.toLowerCase()}. Plan: IV fluids, monitor vitals 6-hourly, repeat labs in the morning.` },
          { _id: oid(), at: new Date(t0.getTime() + 4 * 3600000), byName: nurse, kind: 'nursing', text: 'Settled in bed. Cannula in place, IV fluids running. Family informed of visiting hours.' },
        ],
        medOrders: [{ _id: order, drug: bedNo.startsWith('ICU') ? 'Ceftriaxone' : 'Paracetamol IV', dose: '1 g', route: 'IV', frequency: bedNo.startsWith('ICU') ? 'Every 12 hours' : 'Every 6 hours', startAt: new Date(t0.getTime() + 3600000), byName: D(pi).name, active: true }],
        mar: [{ _id: oid(), order, drug: bedNo.startsWith('ICU') ? 'Ceftriaxone' : 'Paracetamol IV', at: new Date(t0.getTime() + 2 * 3600000), byName: nurse, status: 'given' }],
        charges: days ? [{ _id: oid(), date: addDays(today, -days), kind: 'consultation', description: 'Admitting doctor’s round', amount: 3000, byName: D(pi).name }] : [],
      });
      b.status = 'occupied';
      b.admission = id;
    }
    // One past stay, discharged with its final bill.
    const pastId = oid();
    const adIn = at(addDays(today, -9), '14:00');
    const adOut = at(addDays(today, -6), '12:00');
    const pastInv = bill(P(3)._id, addDays(today, -6), [{ kind: 'room', description: 'General ward · G5 · 3 days', qty: 3, unitPrice: 3500 }, { kind: 'lab', description: 'Lab LAB-1001 (inpatient)', unitPrice: 1600 }, { kind: 'pharmacy', description: 'Ward medicines', unitPrice: 2850 }], [{ amount: 15000, method: 'Advance deposit' }, { amount: 4950, method: 'Cash' }], { admission: pastId });
    await Deposit.create({ ...C, ref: ref('DEP'), patient: P(3)._id, admission: pastId, amount: 15000, remaining: 0, method: 'Cash', byName: userName('receptionist'), createdAt: adIn });
    admissions.push({ ...C, _id: pastId, ref: ref('ADM'), patient: P(3)._id, doctor: D(3)._id, bed: beds.find((x) => x.number === 'G5')._id, bedLabel: 'General ward · G5', dailyRate: 3500, admittedAt: adIn, reason: 'Typhoid fever, unable to keep fluids down', diagnosis: 'Enteric fever', status: 'discharged', charges: [], vitals: [], notes: [], medOrders: [], mar: [], discharge: { at: adOut, byName: D(3).name, condition: 'Recovered', diagnosis: 'Enteric fever (typhoid)', summary: 'Admitted with high-grade fever and vomiting. Typhidot IgM positive. Treated with IV ceftriaxone and fluids. Afebrile for 48 hours before discharge, eating normally.', treatment: 'IV ceftriaxone 2 g daily, IV fluids, paracetamol.', advice: 'Complete the antibiotic course. Boiled water only. Return if fever comes back.', medicines: [{ name: 'Cefixime', strength: '400 mg', dose: '1 tablet', frequency: 'Once a day', durationDays: 7, instructionsUr: '1 گولی روزانہ، 7 دن' }], followUp: addDays(today, 4) }, invoice: pastInv._id });
    beds.find((x) => x.number === 'G5').status = 'cleaning';
    beds.find((x) => x.number === 'P3').status = 'maintenance';
    await Bed.insertMany(beds);
    await Admission.insertMany(admissions);
  }

  /* ---------------- radiology ---------------- */
  if (full) {
    const exams = await RadiologyExam.insertMany(STANDARD_EXAMS.map(([name, modality, price]) => ({ ...C, name, modality, price })));
    const E = (n) => exams.find((e) => e.name === n);
    const RAD = [
      [5, 1, 'Chest X-ray PA view', 'reported', 'Both lung fields are clear. No consolidation or effusion. Heart size within normal limits. Bony thorax intact.', 'Normal chest X-ray.'],
      [2, 8, 'Ultrasound whole abdomen', 'reported', 'Liver normal in size with increased echogenicity. Gall bladder contains a 9 mm stone, wall not thickened. Kidneys, spleen and pancreas normal.', 'Fatty liver grade I. Single gall stone (cholelithiasis).'],
      [0, 12, 'Chest X-ray PA view', 'done', '', ''],
      [0, 4, 'ECG (12-lead)', 'scheduled', '', ''],
      [0, 10, 'Ultrasound pelvis', 'ordered', '', ''],
    ];
    const rad = [];
    for (const [ago, pi, name, status, findings, impression] of RAD) {
      const e = E(name);
      const date = addDays(today, -ago);
      const id = oid();
      const inv = pi === 12 ? null : bill(P(pi)._id, date, [{ kind: 'radiology', refId: id, description: `Imaging RAD-${1001 + rad.length}: ${e.name}`, unitPrice: e.price }], status === 'ordered' ? [] : [{ amount: e.price, method: 'Cash' }]);
      rad.push({ ...C, _id: id, ref: ref('RAD'), patient: P(pi)._id, doctor: D(pi)._id, exam: e._id, name: e.name, modality: e.modality, price: e.price, priority: pi === 12 ? 'urgent' : 'routine', clinicalNotes: pi === 12 ? 'Breathless, ?pneumonia' : pi === 8 ? 'Right upper abdominal pain after meals' : '', status, scheduledFor: status === 'scheduled' ? `${today} 16:00` : undefined, performedAt: ['done', 'reported'].includes(status) ? at(date, '11:30') : undefined, findings, impression, reportedBy: status === 'reported' ? 'Dr. Faraz Haider (Radiologist)' : undefined, reportedAt: status === 'reported' ? at(date, '15:00') : undefined, verifyToken: token(), invoice: inv?._id, orderedBy: D(pi).name, date, createdAt: at(date, '10:00'), admission: pi === 12 ? admissions.find((a) => a.status === 'admitted' && a.bedLabel.includes('ICU'))?._id : undefined });
    }
    await RadiologyOrder.insertMany(rad);
  }

  /* ---------------- theatre and emergency ---------------- */
  if (full) {
    const surgeon = doctors[1] ?? doctors[0];
    await OtBooking.insertMany([
      { ...C, ref: ref('OT'), patient: P(8)._id, surgeon: surgeon._id, anaesthetist: 'Dr. Kamran Aslam', procedure: 'Laparoscopic cholecystectomy', theatre: 'OT 1', date: addDays(today, 1), start: '09:00', durationMin: 90, anaesthesia: 'General', status: 'scheduled', checklist: { consent: true, fasting: false, siteMarked: false, bloodArranged: true, allergiesChecked: true }, fee: 85000 },
      { ...C, ref: ref('OT'), patient: P(17)._id, surgeon: surgeon._id, anaesthetist: 'Dr. Kamran Aslam', procedure: 'Inguinal hernia repair (mesh)', theatre: 'OT 1', date: addDays(today, 1), start: '11:00', durationMin: 75, anaesthesia: 'Spinal', status: 'scheduled', checklist: {}, fee: 60000 },
      { ...C, ref: ref('OT'), patient: P(19)._id, surgeon: doctors[0]._id, procedure: 'Excision of sebaceous cyst', theatre: 'Minor OT', date: today, start: '15:00', durationMin: 30, anaesthesia: 'Local', status: 'scheduled', checklist: { consent: true, fasting: true, siteMarked: true, allergiesChecked: true }, fee: 12000 },
      { ...C, ref: ref('OT'), patient: P(21)._id, surgeon: surgeon._id, procedure: 'Incision and drainage of abscess', theatre: 'Minor OT', date: addDays(today, -2), start: '12:00', durationMin: 30, anaesthesia: 'Local', status: 'done', checklist: { consent: true, fasting: true, siteMarked: true, allergiesChecked: true }, notes: 'Abscess on left thigh drained, 20 ml pus, cavity packed. Dressing daily.', fee: 8000 },
    ]);
    await ErVisit.insertMany([
      { ...C, ref: ref('ER'), unknownName: 'Unknown male, about 35', arrivedAt: hoursAgo(0.6), triage: 2, complaint: 'Motorbike accident, cut on forehead, drowsy', vitals: { bpSys: 104, bpDia: 66, pulse: 116, spo2: 96, gcs: 13 }, status: 'in_treatment', doctor: doctors[0]._id, notes: [{ _id: oid(), at: hoursAgo(0.4), byName: doctors[0].name, text: 'Wound cleaned, CT brain advised. Neuro checks every 15 minutes.' }] },
      { ...C, ref: ref('ER'), patient: P(23)._id, arrivedAt: hoursAgo(0.3), triage: 3, complaint: 'Abdominal pain and vomiting since morning', vitals: { bpSys: 122, bpDia: 80, pulse: 98, tempC: 37.9 }, status: 'waiting' },
      { ...C, ref: ref('ER'), patient: P(25)._id, arrivedAt: hoursAgo(1.1), triage: 4, complaint: 'Twisted ankle playing cricket', vitals: { pulse: 82 }, status: 'waiting' },
      { ...C, ref: ref('ER'), patient: P(27)._id, arrivedAt: hoursAgo(26), triage: 3, complaint: 'Asthma attack', vitals: { spo2: 91, pulse: 110 }, status: 'closed', disposition: 'Discharged', closedAt: hoursAgo(24), fee: 2500, doctor: doctors[0]._id, notes: [{ _id: oid(), at: hoursAgo(25.5), byName: doctors[0].name, text: 'Nebulised salbutamol ×2, SpO₂ 97% after. Inhaler technique explained.' }] },
    ]);
  }

  /* ---------------- accounts and HR ---------------- */
  if (full) {
    const STAFF = [
      ['Saima Bibi', 'Staff nurse', 'Nursing', 65000, 5000],
      ['Rubina Kausar', 'Staff nurse', 'Nursing', 60000, 5000],
      ['Usman Tariq', 'Lab technician', 'Laboratory', 70000, 6000],
      ['Farah Javed', 'Pharmacist', 'Pharmacy', 85000, 8000],
      ['Kashif Nawaz', 'Receptionist', 'Front desk', 45000, 3000],
      ['Nadia Karim', 'Accountant', 'Accounts', 90000, 7000],
      ['Shahid Masih', 'Ward attendant', 'Nursing', 35000, 2000],
    ];
    const emps = await Employee.insertMany(STAFF.map(([name, designation, department, salary, allowances], i) => ({ ...C, name, designation, department, salary, allowances, phone: `0300 55${String(10000 + i * 731).slice(0, 5)}`, joinDate: addDays(today, -400 - i * 90) })));
    const att = [];
    for (let d = 1; d <= 6; d += 1) {
      const date = addDays(today, -d);
      if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) continue; // Sundays off
      emps.forEach((e, i) => att.push({ ...C, employee: e._id, date, status: (i + d) % 11 === 0 ? 'absent' : (i + d) % 13 === 0 ? 'leave' : 'present', in: '09:00', out: '17:00', byName: userName('accountant') }));
    }
    await Attendance.insertMany(att);
    const lastMonth = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    const lines = emps.map((e) => ({ _id: oid(), employee: e._id, name: e.name, designation: e.designation, basic: e.salary, allowances: e.allowances, absentDays: 0, deductions: 0, net: e.salary + e.allowances }));
    const total = lines.reduce((s, l) => s + l.net, 0);
    const pay = await Payroll.create({ ...C, month: lastMonth, lines, total, status: 'paid', paidAt: at(addDays(`${today.slice(0, 7)}-01`, -1), '17:00'), byName: userName('accountant') });
    const EXP = [
      [`${today.slice(0, 7)}-01`, 'Rent', 'Building rent', 250000, 'Bank transfer', 'Gulberg Properties'],
      [`${today.slice(0, 7)}-03`, 'Utilities', 'Electricity bill (LESCO)', 86500, 'Bank transfer', 'LESCO'],
      [`${today.slice(0, 7)}-04`, 'Utilities', 'Gas and water', 9800, 'Cash', ''],
      [`${today.slice(0, 7)}-05`, 'Lab reagents', 'CBC analyser reagents', 42000, 'Cheque', 'Diagnostic Supplies Co.'],
      [`${today.slice(0, 7)}-06`, 'Maintenance', 'AC servicing (6 units)', 18000, 'Cash', 'Cool Tech'],
      [`${today.slice(0, 7)}-07`, 'Marketing', 'Facebook ads, December', 15000, 'Card', 'Meta'],
      [`${lastMonth}-01`, 'Rent', 'Building rent', 250000, 'Bank transfer', 'Gulberg Properties'],
      [`${lastMonth}-04`, 'Utilities', 'Electricity bill (LESCO)', 92300, 'Bank transfer', 'LESCO'],
      [`${lastMonth}-15`, 'Medicines & supplies', 'Pharmacy stock (Mehran Pharma)', 168000, 'Cheque', 'Mehran Pharma Distributors'],
    ].filter(([date]) => date <= today);
    await Expense.insertMany([...EXP.map(([date, category, description, amount, method, paidTo]) => ({ ...C, date, category, description, amount, method, paidTo, byName: userName('accountant') })), { ...C, date: addDays(`${today.slice(0, 7)}-01`, -1), category: 'Salaries', description: `Payroll ${lastMonth} · ${lines.length} staff`, amount: total, method: 'Bank transfer', byName: userName('accountant'), payroll: pay._id }]);
  }

  /* ---------------- messages sent ---------------- */
  const reported = labOrders.filter((o) => o.status === 'verified').slice(-3);
  await Notification.insertMany([
    ...reported.map((o, i) => ({ ...C, to: patients.find((p) => String(p._id) === String(o.patient))?.phone ?? '03000000000', patient: o.patient, template: 'lab_ready', body: `${clinic.name}: your lab report ${o.ref} is ready. Collect it from the clinic or view it in My records.`, status: 'not_configured', ref: o.ref, createdAt: new Date(o.items[0].verifiedAt ?? Date.now()) })),
    ...appts.filter((a) => a.status === 'conf' && a.date > today).slice(0, 4).map((a) => ({ ...C, to: patients.find((p) => String(p._id) === String(a.patient))?.phone ?? '03000000000', patient: a.patient, template: 'appointment_confirmed', body: `${clinic.name}: your appointment is confirmed for ${a.date} at ${a.time}. Ref ${a.ref}.`, status: 'not_configured', ref: a.ref, createdAt: hoursAgo(20) })),
  ]);

  await Invoice.insertMany(invoices);
  for (const [p, n] of Object.entries(refs)) await Counter.findOneAndUpdate({ _id: `${clinic._id}:${p}` }, { seq: n }, { upsert: true });
  return { labOrders: labOrders.length, invoices: invoices.length, items: items.length, admissions: admissions.length };
}
