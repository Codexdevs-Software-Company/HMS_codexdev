import { Router } from 'express';
import { z } from 'zod';
import { ITEM_FORMS, PAY_METHODS_ALL } from '../models/index.js';
import { ah, notFound, badRequest, conflict, escapeRegex, addDays, newId, subById } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';
import { toPatient } from '../lib/serialize.js';
import { logActivity, nextRef } from '../services/activity.js';
import { createInvoice, pay, openSession } from '../services/billing.js';
import { takeStock, putBack, summarise, suggestQty, daysTo } from '../services/stock.js';
import { FREQUENCIES } from '../data/medicines.js';

/**
 * Stock for one store. Mounted twice: /api/pharmacy (medicines, sales and dispensing; pharmacy.*)
 * and /api/inventory (consumables and supplies issued to departments; inventory.*).
 */
export function stockRouter(store) {
  const mod = store === 'pharmacy' ? 'pharmacy' : 'inventory';
  const perm = (a) => requirePermission(`${mod}.${a}`);
  const r = Router();
  for (const p of ['id', 'itemId', 'batchId', 'saleId', 'supplierId']) r.param(p, guardClinicId);
  const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
  const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');
  const qty = z.coerce.number().positive('Enter a quantity above zero').max(1_000_000);
  const r2 = (n) => Math.round(n * 100) / 100;

  /* ---------- items ---------- */
  const itemBody = z.object({
    name: z.string().trim().min(2, 'Enter the name').max(120),
    generic: z.string().trim().max(120).optional(),
    strength: z.string().trim().max(40).optional(),
    form: z.enum(ITEM_FORMS).default(store === 'pharmacy' ? 'Tablet' : 'Supply'),
    category: z.string().trim().max(60).optional(),
    unit: z.string().trim().min(1).max(20).default('unit'),
    salePrice: z.coerce.number().min(0, 'Price can’t be negative').max(10_000_000).default(0),
    reorderLevel: z.coerce.number().int().min(0).max(1_000_000).default(10),
    barcode: z.string().trim().max(40).optional(),
    active: z.boolean().optional(),
  });
  const toItem = (s) => ({ id: String(s.item._id), name: s.item.name, generic: s.item.generic || '', strength: s.item.strength || '', form: s.item.form, category: s.item.category || '', unit: s.item.unit, salePrice: s.item.salePrice, reorderLevel: s.item.reorderLevel, barcode: s.item.barcode || '', active: s.item.active, onHand: s.onHand, expiredQty: s.expiredQty, nearestExpiry: s.nearestExpiry, low: s.low, expiringSoon: s.expiringSoon, stockValue: s.stockValue });

  async function listItems(req, filter = {}) {
    const items = await req.db.Item.find({ store, ...filter }).sort({ name: 1 }).lean();
    const batches = await req.db.Batch.find({ item: { $in: items.map((i) => i._id) }, qty: { $gt: 0 } }).lean();
    return summarise(items, batches, req.today);
  }

  r.get(
    '/items',
    perm('view'),
    validate({ query: z.object({ q: z.string().trim().max(80).default(''), show: z.enum(['all', 'low', 'expiring', 'expired', 'in_stock']).default('all') }) }),
    ah(async (req, res) => {
      const { q, show } = req.q;
      const f = q ? { $or: [{ name: new RegExp(escapeRegex(q), 'i') }, { generic: new RegExp(escapeRegex(q), 'i') }, { barcode: q }] } : {};
      let rows = await listItems(req, f);
      if (show === 'low') rows = rows.filter((s) => s.item.active && s.low);
      if (show === 'expiring') rows = rows.filter((s) => s.expiringSoon);
      if (show === 'expired') rows = rows.filter((s) => s.expiredQty > 0);
      if (show === 'in_stock') rows = rows.filter((s) => s.onHand > 0);
      const all = await listItems(req);
      res.json({
        items: rows.map(toItem),
        alerts: { low: all.filter((s) => s.item.active && s.low).length, expiring: all.filter((s) => s.expiringSoon).length, expired: all.filter((s) => s.expiredQty > 0).length },
        stockValue: all.reduce((s, x) => s + x.stockValue, 0),
      });
    }),
  );
  r.post('/items', perm('create'), validate({ body: itemBody }), ah(async (req, res) => {
    if (await req.db.Item.exists({ store, name: new RegExp(`^${escapeRegex(req.body.name)}$`, 'i'), strength: req.body.strength || undefined, form: req.body.form })) throw conflict('This item is already in the list');
    const it = await req.db.Item.create({ ...req.body, store });
    await logActivity(req, { action: 'stock.item', label: `Added ${store === 'pharmacy' ? 'medicine' : 'stock item'}`, detail: `${it.name} ${it.strength || ''}`.trim() });
    res.status(201).json(toItem({ item: it.toObject(), onHand: 0, expiredQty: 0, nearestExpiry: null, low: true, expiringSoon: false, stockValue: 0 }));
  }));
  r.patch('/items/:itemId', perm('edit'), validate({ params: z.object({ itemId: oid }), body: itemBody.partial() }), ah(async (req, res) => {
    const it = await req.db.Item.findOne({ _id: req.params.itemId, store });
    if (!it) throw notFound('Item not found');
    Object.assign(it, req.body);
    await it.save();
    await logActivity(req, { action: 'stock.item', label: 'Edited stock item', detail: it.name });
    res.json(toItem((await listItems(req, { _id: it._id }))[0]));
  }));
  r.get('/items/:itemId', perm('view'), validate({ params: z.object({ itemId: oid }) }), ah(async (req, res) => {
    const it = await req.db.Item.findOne({ _id: req.params.itemId, store }).lean();
    if (!it) throw notFound('Item not found');
    const [batches, moves] = await Promise.all([req.db.Batch.find({ item: it._id }).sort({ expiry: 1 }).lean(), req.db.StockMove.find({ item: it._id }).sort({ createdAt: -1 }).limit(100).lean()]);
    res.json({
      item: toItem((await listItems(req, { _id: it._id }))[0]),
      batches: batches.map((b) => ({ id: String(b._id), batchNo: b.batchNo, expiry: b.expiry, qty: b.qty, received: b.received, costPrice: b.costPrice, daysToExpiry: daysTo(req.today, b.expiry) })),
      moves: moves.map((m) => ({ at: m.createdAt, qty: m.qty, kind: m.kind, ref: m.ref || '', note: m.note || '', by: m.byName || '' })),
    });
  }));

  /* ---------- suppliers ---------- */
  const toSupplier = (s) => ({ id: String(s._id), name: s.name, phone: s.phone || '', contact: s.contact || '', address: s.address || '', active: s.active });
  r.get('/suppliers', perm('view'), ah(async (req, res) => res.json((await req.db.Supplier.find().sort({ name: 1 }).lean()).map(toSupplier))));
  r.post('/suppliers', perm('create'), validate({ body: z.object({ name: z.string().trim().min(2, 'Enter the supplier’s name').max(120), phone: z.string().trim().max(20).optional(), contact: z.string().trim().max(80).optional(), address: z.string().trim().max(200).optional() }) }), ah(async (req, res) => {
    const s = await req.db.Supplier.create(req.body);
    res.status(201).json(toSupplier(s.toObject()));
  }));

  /* ---------- receive stock (goods received note) ---------- */
  r.get('/receipts', perm('view'), ah(async (req, res) => {
    const list = await req.db.StockReceipt.find({ 'lines.0': { $exists: true } }).sort({ createdAt: -1 }).limit(60).lean();
    const mine = [];
    for (const g of list) {
      const its = await req.db.Item.find({ _id: { $in: g.lines.map((l) => l.item) }, store }).select('_id').lean();
      if (its.length) mine.push({ id: String(g._id), ref: g.ref, date: g.date, supplier: g.supplierName || '', supplierInvoice: g.supplierInvoice || '', lines: g.lines.length, total: g.total, by: g.byName || '' });
    }
    res.json(mine);
  }));
  r.post(
    '/receipts',
    perm('create'),
    validate({ body: z.object({ supplierId: oid.optional(), supplierInvoice: z.string().trim().max(40).optional(), lines: z.array(z.object({ itemId: oid, batchNo: z.string().trim().min(1, 'Enter the batch number').max(40), expiry: ymd, qty, costPrice: z.coerce.number().min(0).max(10_000_000), salePrice: z.coerce.number().min(0).max(10_000_000).optional() })).min(1, 'Add at least one line').max(100) }) }),
    ah(async (req, res) => {
      const b = req.body;
      const sup = b.supplierId ? await req.db.Supplier.findById(b.supplierId).lean() : null;
      if (b.supplierId && !sup) throw badRequest('Choose a supplier from the list');
      const items = await req.db.Item.find({ _id: { $in: b.lines.map((l) => l.itemId) }, store }).lean();
      for (const l of b.lines) {
        const it = items.find((i) => String(i._id) === l.itemId);
        if (!it) throw badRequest('Choose items from this store’s list');
        if (l.expiry <= req.today) throw badRequest(`${it.name}: batch ${l.batchNo} is already expired`);
      }
      const g = await req.db.StockReceipt.create({ ref: await nextRef(req.clinicId, 'GRN'), supplier: sup?._id, supplierName: sup?.name, supplierInvoice: b.supplierInvoice, date: req.today, byName: req.user.name, total: r2(b.lines.reduce((s, l) => s + l.qty * l.costPrice, 0)), lines: b.lines.map((l) => ({ _id: newId(), item: l.itemId, name: items.find((i) => String(i._id) === l.itemId).name, batchNo: l.batchNo, expiry: l.expiry, qty: l.qty, costPrice: l.costPrice })) });
      for (const l of b.lines) {
        const batch = await req.db.Batch.create({ item: l.itemId, batchNo: l.batchNo, expiry: l.expiry, qty: l.qty, received: l.qty, costPrice: l.costPrice, supplier: sup?._id, receipt: g._id });
        await req.db.StockMove.create({ item: l.itemId, batch: batch._id, qty: l.qty, kind: 'receive', ref: g.ref, byName: req.user.name });
        if (l.salePrice !== undefined) await req.db.Item.updateOne({ _id: l.itemId }, { $set: { salePrice: l.salePrice } });
      }
      await logActivity(req, { action: 'stock.receive', label: 'Received stock', ref: g.ref, detail: `${sup?.name || 'No supplier'} · ${b.lines.length} lines · ${g.total}` });
      res.status(201).json({ id: String(g._id), ref: g.ref, total: g.total });
    }),
  );

  /** Correct a count, or write off damaged or expired stock. Needs a reason; logged in the ledger. */
  r.post(
    '/batches/:batchId/adjust',
    perm('edit'),
    validate({ params: z.object({ batchId: oid }), body: z.object({ change: z.coerce.number().int().refine((n) => n !== 0, 'Enter how many to add or remove'), reason: z.string().trim().min(3, 'Give a reason').max(200), expired: z.boolean().optional() }) }),
    ah(async (req, res) => {
      const bt = await req.db.Batch.findById(req.params.batchId).lean();
      const it = bt && (await req.db.Item.findOne({ _id: bt.item, store }).lean());
      if (!it) throw notFound('Batch not found');
      const { change } = req.body;
      if (change < 0) {
        const r0 = await req.db.Batch.updateOne({ _id: bt._id, qty: { $gte: -change } }, { $inc: { qty: change } });
        if (!r0.modifiedCount) throw conflict(`Batch ${bt.batchNo} has only ${bt.qty}`);
      } else await req.db.Batch.updateOne({ _id: bt._id }, { $inc: { qty: change } });
      await req.db.StockMove.create({ item: it._id, batch: bt._id, qty: change, kind: req.body.expired ? 'expired' : 'adjust', note: req.body.reason, byName: req.user.name });
      await logActivity(req, { action: 'stock.adjust', label: req.body.expired ? 'Wrote off expired stock' : 'Adjusted stock', detail: `${it.name} · batch ${bt.batchNo} · ${change > 0 ? '+' : ''}${change} · ${req.body.reason}` });
      res.json({ ok: true });
    }),
  );

  /* ---------- inventory: issue to a department ---------- */
  if (store === 'general') {
    r.post(
      '/issue',
      perm('edit'),
      validate({ body: z.object({ itemId: oid, qty, to: z.string().trim().min(2, 'Say where it goes, e.g. Ward A').max(60), note: z.string().trim().max(200).optional() }) }),
      ah(async (req, res) => {
        const it = await req.db.Item.findOne({ _id: req.body.itemId, store }).lean();
        if (!it) throw notFound('Item not found');
        const taken = await takeStock(req, it, req.body.qty, { kind: 'issue', note: `To ${req.body.to}${req.body.note ? ` · ${req.body.note}` : ''}` });
        await logActivity(req, { action: 'stock.issue', label: 'Issued stock', detail: `${it.name} × ${req.body.qty} → ${req.body.to}` });
        res.json({ taken });
      }),
    );
    return r;
  }

  /* ---------- pharmacy: prescriptions waiting, sales and returns ---------- */
  const perDay = Object.fromEntries(FREQUENCIES.map((f) => [f.en, f.perDay]));
  r.get('/prescriptions', perm('view'), validate({ query: z.object({ days: z.coerce.number().int().min(1).max(30).default(3) }) }), ah(async (req, res) => {
    const from = addDays(req.today, -(req.q.days - 1));
    const encs = await req.db.Encounter.find({ status: 'signed', date: { $gte: from }, 'rx.items.0': { $exists: true } }).sort({ signedAt: -1 }).limit(100).populate({ path: 'patient', select: 'name mrNumber phone gender dob allergies conditions' }).populate({ path: 'doctor', select: 'name' }).lean();
    const dispensed = new Set((await req.db.Sale.find({ encounter: { $in: encs.map((e) => e._id) } }).select('encounter').lean()).map((s) => String(s.encounter)));
    const catalog = (await listItems(req, { active: true })).map(toItem);
    const match = (name) => catalog.find((c) => c.name.toLowerCase() === name.toLowerCase()) || catalog.find((c) => c.name.toLowerCase().startsWith(name.toLowerCase().split(' ')[0]));
    res.json(
      encs.map((e) => ({
        id: String(e._id),
        rxNumber: e.rx.number,
        date: e.date,
        signedAt: e.signedAt,
        doctor: e.doctor?.name || '',
        patient: toPatient(e.patient),
        dispensed: dispensed.has(String(e._id)),
        lines: e.rx.items.map((l) => {
          const m = match(l.name);
          return { name: l.name, strength: l.strength || '', dose: l.dose || '', frequency: l.frequency || '', durationDays: l.durationDays ?? null, instructionsUr: l.instructionsUr || '', match: m ? { id: m.id, name: m.name, strength: m.strength, onHand: m.onHand, salePrice: m.salePrice, unit: m.unit } : null, qty: m && ['Tablet', 'Capsule'].includes(m.form) ? suggestQty(l, perDay) : 1 };
        }),
      })),
    );
  }));

  const toSale = (s) => ({ id: String(s._id), ref: s.ref, date: s.date, customer: s.patient?.name || s.customerName || 'Walk-in customer', patientId: s.patient?._id ? String(s.patient._id) : s.patient ? String(s.patient) : null, encounterId: s.encounter ? String(s.encounter) : null, admissionId: s.admission ? String(s.admission) : null, items: s.items.map((i) => ({ id: String(i._id), name: i.name, batchNo: i.batchNo, expiry: i.expiry, qty: i.qty, returned: i.returned || 0, unitPrice: i.unitPrice, amount: i.amount })), subtotal: s.subtotal, discount: s.discount, total: s.total, status: s.status, invoiceId: s.invoice ? String(s.invoice) : null, by: s.byName || '', at: s.createdAt });
  r.get('/sales', perm('view'), validate({ query: z.object({ days: z.coerce.number().int().min(1).max(366).default(7) }) }), ah(async (req, res) => {
    const list = await req.db.Sale.find({ date: { $gte: addDays(req.today, -(req.q.days - 1)) } }).sort({ createdAt: -1 }).limit(200).populate({ path: 'patient', select: 'name' }).lean();
    res.json({ items: list.map(toSale), total: r2(list.reduce((s, x) => s + x.total, 0)) });
  }));
  r.get('/sales/:saleId', perm('view'), validate({ params: z.object({ saleId: oid }) }), ah(async (req, res) => {
    const s = await req.db.Sale.findById(req.params.saleId).populate({ path: 'patient', select: 'name' }).lean();
    if (!s) throw notFound('Sale not found');
    res.json(toSale(s));
  }));

  r.post(
    '/sales',
    perm('create'),
    validate({ body: z.object({ patientId: oid.optional(), customerName: z.string().trim().max(80).optional(), encounterId: oid.optional(), admissionId: oid.optional(), items: z.array(z.object({ itemId: oid, qty, unitPrice: z.coerce.number().min(0).max(10_000_000).optional() })).min(1, 'Add at least one medicine').max(60), discount: z.coerce.number().min(0).max(100_000_000).default(0), method: z.enum(PAY_METHODS_ALL).default('Cash') }) }),
    ah(async (req, res) => {
      const b = req.body;
      const patient = b.patientId ? await req.db.Patient.findOne({ _id: b.patientId, deletedAt: { $exists: false } }).lean() : null;
      if (b.patientId && !patient) throw notFound('Patient not found');
      if (b.encounterId) {
        const e = await req.db.Encounter.findOne({ _id: b.encounterId, status: 'signed' }).lean();
        if (!e || (patient && String(e.patient) !== String(patient._id))) throw badRequest('That prescription is not this patient’s');
        if (await req.db.Sale.exists({ encounter: e._id })) throw conflict('This prescription is already dispensed');
      }
      let admission = null;
      if (b.admissionId) {
        admission = await req.db.Admission.findOne({ _id: b.admissionId, status: 'admitted', ...(patient ? { patient: patient._id } : {}) }).lean();
        if (!admission) throw badRequest('The patient is not admitted');
      }
      if (b.discount && !req.user.permissions.includes('pharmacy.edit')) throw badRequest('Your role can’t give discounts');
      const items = await req.db.Item.find({ _id: { $in: b.items.map((i) => i.itemId) }, store, active: true }).lean();
      if (items.length !== new Set(b.items.map((i) => i.itemId)).size) throw badRequest('Choose medicines from the pharmacy list');
      const ref = await nextRef(req.clinicId, 'PH');
      const lines = [];
      const takenAll = [];
      try {
        for (const l of b.items) {
          const it = items.find((i) => String(i._id) === l.itemId);
          const taken = await takeStock(req, it, l.qty, { kind: b.encounterId ? 'dispense' : 'sale', ref });
          takenAll.push({ it, taken });
          const price = l.unitPrice ?? it.salePrice;
          for (const t of taken) lines.push({ _id: newId(), item: it._id, name: `${it.name}${it.strength ? ` ${it.strength}` : ''}`, batch: t.batch, batchNo: t.batchNo, expiry: t.expiry, qty: t.qty, unitPrice: price, amount: r2(t.qty * price) });
        }
      } catch (e) {
        // Put back anything taken before the line that was short.
        for (const { it, taken } of takenAll) for (const t of taken) await putBack(req, it._id, t.batch, t.qty, { kind: 'return', ref, note: 'Sale not completed' });
        throw e;
      }
      const subtotal = r2(lines.reduce((s, l) => s + l.amount, 0));
      const total = r2(Math.max(0, subtotal - b.discount));
      const sale = await req.db.Sale.create({ ref, patient: patient?._id, customerName: b.customerName, encounter: b.encounterId, admission: admission?._id, items: lines, subtotal, discount: b.discount, total, byName: req.user.name, date: req.today });
      if (admission) {
        await req.db.Admission.updateOne({ _id: admission._id }, { $push: { charges: { _id: newId(), date: req.today, kind: 'pharmacy', description: `Pharmacy ${ref}`, amount: total, byName: req.user.name } } });
      } else if (patient) {
        const inv = await createInvoice(req, { patient: patient._id, items: [{ kind: 'pharmacy', refId: sale._id, description: `Pharmacy ${ref}: ${lines.map((l) => `${l.name} × ${l.qty}`).join(', ')}`.slice(0, 200), qty: 1, unitPrice: subtotal }], discount: b.discount ? { amount: b.discount, reason: 'Pharmacy discount', byName: req.user.name } : undefined });
        if (inv.total > 0) {
          const s = await openSession(req);
          await pay(req, inv, { amount: inv.total, method: b.method, session: s?._id });
        }
        sale.invoice = inv._id;
        await sale.save();
      }
      await logActivity(req, { action: b.encounterId ? 'pharmacy.dispense' : 'pharmacy.sale', label: b.encounterId ? 'Dispensed prescription' : 'Pharmacy sale', ref, detail: `${patient?.name || b.customerName || 'Walk-in'} · ${total}` });
      res.status(201).json(toSale({ ...sale.toObject(), patient }));
    }),
  );

  r.post(
    '/sales/:saleId/return',
    perm('edit'),
    validate({ params: z.object({ saleId: oid }), body: z.object({ lines: z.array(z.object({ lineId: oid, qty })).min(1).max(60), reason: z.string().trim().min(3, 'Give a reason').max(200), method: z.enum(['Cash', 'Card', 'JazzCash / Easypaisa', 'Bank transfer']).default('Cash') }) }),
    ah(async (req, res) => {
      const s = await req.db.Sale.findById(req.params.saleId);
      if (!s) throw notFound('Sale not found');
      let refund = 0;
      for (const rl of req.body.lines) {
        const line = subById(s.items, rl.lineId);
        if (!line) throw badRequest('That medicine is not on this sale');
        if (rl.qty > line.qty - (line.returned || 0)) throw conflict(`Only ${line.qty - (line.returned || 0)} of ${line.name} can be returned`);
        line.returned = (line.returned || 0) + rl.qty;
        refund = r2(refund + rl.qty * line.unitPrice);
        await putBack(req, line.item, line.batch, rl.qty, { kind: 'return', ref: s.ref, note: req.body.reason });
      }
      s.status = s.items.every((l) => (l.returned || 0) >= l.qty) ? 'returned' : 'partly_returned';
      s.markModified?.('items');
      await s.save();
      if (s.invoice) {
        const inv = await req.db.Invoice.findById(s.invoice);
        const can = r2(inv.paid - inv.refunded);
        if (inv && can > 0) {
          const sess = await openSession(req);
          await pay(req, inv, { kind: 'refund', amount: Math.min(refund, can), method: req.body.method, note: `Return: ${req.body.reason}`, session: sess?._id });
        }
      } else if (s.admission) {
        await req.db.Admission.updateOne({ _id: s.admission }, { $push: { charges: { _id: newId(), date: req.today, kind: 'pharmacy', description: `Return to pharmacy ${s.ref}`, amount: -refund, byName: req.user.name } } });
      }
      await logActivity(req, { action: 'pharmacy.return', label: 'Medicines returned', ref: s.ref, detail: `${refund} · ${req.body.reason}` });
      res.json(toSale((await req.db.Sale.findById(s._id).populate({ path: 'patient', select: 'name' }).lean())));
    }),
  );

  return r;
}
