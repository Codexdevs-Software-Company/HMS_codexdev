import { Router } from 'express';

import { ah, addDays } from '../lib/http.js';
import { toAppointment, APPT_POPULATE } from '../lib/serialize.js';
import { summarise } from '../services/stock.js';

const r = Router();

/** Everything the Today screen needs in one request. */
r.get(
  '/today',
  ah(async (req, res) => {
    const today = req.today;
    // Each role sees only what its permissions allow (a lab technician sees no bookings, for example).
    const appts = req.user.permissions.includes('appointments.view');
    const inbox = req.user.permissions.includes('inbox.view');
    const [todays, next7, requests, unread] = await Promise.all([
      !appts ? [] : req.db.Appointment.find({ date: today, status: { $nin: ['rej', 'cancel'] } }).sort({ time: 1 }).populate(APPT_POPULATE).lean(),
      !appts ? 0 : req.db.Appointment.countDocuments({ date: { $gt: today, $lte: addDays(today, 7) }, status: { $in: ['conf', 'await'] } }),
      !appts ? [] : req.db.Appointment.find({ $or: [{ status: 'await' }, { 'moveRequest.date': { $exists: true, $ne: null } }], date: { $gte: today } })
        .sort({ requestedAt: 1 })
        .populate(APPT_POPULATE)
        .lean(),
      !inbox ? [] : req.db.Message.find({ unread: true, archived: false }).sort({ createdAt: -1 }).limit(5).lean(),
    ]);
    res.json({
      today,
      appointments: todays.map(toAppointment),
      stillToSee: todays.filter((a) => ['conf', 'arrived'].includes(a.status)).length,
      next7,
      requestCount: requests.length,
      requests: requests.slice(0, 3).map(toAppointment),
      messages: unread.map((m) => ({ id: String(m._id), name: m.name, subject: m.subject, createdAt: m.createdAt })),
    });
  }),
);

/** Badge counts for the navigation. */
r.get(
  '/counts',
  ah(async (req, res) => {
    const today = req.today;
    const p = req.user.permissions;
    const [requests, inbox] = await Promise.all([
      !p.includes('appointments.view') ? 0 : req.db.Appointment.countDocuments({ $or: [{ status: 'await' }, { 'moveRequest.date': { $exists: true, $ne: null } }], date: { $gte: today } }),
      !p.includes('inbox.view') ? 0 : req.db.Message.countDocuments({ unread: true, archived: false }),
    ]);
    res.json({ requests, inbox });
  }),
);

/**
 * Staff alerts: things waiting on someone, filtered by what the user's role may see and which
 * modules the clinic uses. Each alert links to the screen that resolves it.
 */
r.get(
  '/alerts',
  ah(async (req, res) => {
    const can = (p) => req.user.permissions.includes(p);
    const out = [];
    const add = (level, text, to) => out.push({ level, text, to });
    const jobs = [];
    for (const store of ['pharmacy', 'inventory'])
      if (can(`${store}.view`))
        jobs.push(
          (async () => {
            const items = await req.db.Item.find({ store: store === 'pharmacy' ? 'pharmacy' : 'general', active: true }).lean();
            if (!items.length) return;
            const batches = await req.db.Batch.find({ item: { $in: items.map((i) => i._id) }, qty: { $gt: 0 } }).lean();
            const s = summarise(items, batches, req.today);
            const low = s.filter((x) => x.low).length;
            const expired = s.filter((x) => x.expiredQty > 0).length;
            const soon = s.filter((x) => x.expiringSoon).length;
            const where = store === 'pharmacy' ? 'Pharmacy' : 'Inventory';
            if (expired) add('bad', `${where}: ${expired} item${expired > 1 ? 's have' : ' has'} expired stock to remove`, `/${store}`);
            if (low) add('warn', `${where}: ${low} item${low > 1 ? 's are' : ' is'} at or below the reorder level`, `/${store}`);
            if (soon) add('info', `${where}: ${soon} item${soon > 1 ? 's expire' : ' expires'} within 90 days`, `/${store}`);
          })(),
        );
    if (can('lab.edit'))
      jobs.push(
        (async () => {
          const [toVerify, urgent] = await Promise.all([req.db.LabOrder.countDocuments({ status: 'resulted' }), req.db.LabOrder.countDocuments({ priority: 'urgent', status: { $in: ['ordered', 'collected', 'in_progress'] } })]);
          if (urgent) add('bad', `Laboratory: ${urgent} urgent order${urgent > 1 ? 's' : ''} not finished`, '/lab');
          if (toVerify) add('warn', `Laboratory: ${toVerify} report${toVerify > 1 ? 's' : ''} waiting to be verified`, '/lab');
        })(),
      );
    if (can('ipd.edit'))
      jobs.push(
        (async () => {
          const cleaning = await req.db.Bed.countDocuments({ status: 'cleaning' });
          if (cleaning) add('info', `Wards: ${cleaning} bed${cleaning > 1 ? 's' : ''} waiting to be marked ready after cleaning`, '/ipd');
        })(),
      );
    if (can('billing.view'))
      jobs.push(
        (async () => {
          const due = await req.db.Invoice.find({ status: { $in: ['unpaid', 'partial'] }, date: { $lt: req.today } }).select('balance').lean();
          if (due.length) add('warn', `Billing: ${due.length} unpaid bill${due.length > 1 ? 's' : ''} from earlier days (${Math.round(due.reduce((t, i) => t + (i.balance || 0), 0)).toLocaleString('en-PK')} due)`, '/billing');
        })(),
      );
    if (can('notifications.view'))
      jobs.push(
        (async () => {
          const failed = await req.db.Notification.countDocuments({ status: 'failed', createdAt: { $gte: new Date(Date.now() - 7 * 86400000) } });
          if (failed) add('warn', `Messages: ${failed} failed to send in the last 7 days`, '/notifications');
        })(),
      );
    await Promise.all(jobs);
    const order = { bad: 0, warn: 1, info: 2 };
    res.json(out.sort((a, b) => order[a.level] - order[b.level]));
  }),
);

export default r;
