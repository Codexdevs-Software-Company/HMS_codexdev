import { Router } from 'express';
import { z } from 'zod';
import { ah, HttpError, conflict, addDays } from '../lib/http.js';
import { requirePermission, validate, guardClinicId } from '../middleware/index.js';
import { deliver } from '../services/notify.js';
import { sendReminders } from '../services/reminders.js';
import { logActivity } from '../services/activity.js';
import { config } from '../config.js';

/** WhatsApp / SMS messages sent to patients: the log, a resend, and tomorrow's reminders on demand. */
const r = Router();
r.param('id', guardClinicId);
const oid = z.string().regex(/^[a-f\d]{24}$/i);

const toNote = (n) => ({ id: String(n._id), at: n.createdAt, to: n.to, patient: n.patient?._id ? { id: String(n.patient._id), name: n.patient.name } : null, template: n.template, body: n.body, status: n.status, error: n.error || '', ref: n.ref || '' });

r.get(
  '/',
  requirePermission('notifications.view'),
  validate({ query: z.object({ status: z.enum(['all', 'sent', 'failed', 'not_configured', 'skipped']).default('all'), days: z.coerce.number().int().min(1).max(365).default(30) }) }),
  ah(async (req, res) => {
    const since = new Date(Date.now() - req.q.days * 86400000);
    const q = { createdAt: { $gte: since }, ...(req.q.status === 'all' ? {} : { status: req.q.status }) };
    const [list, all] = await Promise.all([req.db.Notification.find(q).sort({ createdAt: -1 }).limit(300).populate({ path: 'patient', select: 'name' }).lean(), req.db.Notification.find({ createdAt: { $gte: since } }).select('status').lean()]);
    const counts = all.reduce((m, n) => ({ ...m, [n.status]: (m[n.status] ?? 0) + 1 }), {});
    res.json({ configured: Boolean(config.NOTIFY_WEBHOOK_URL), counts, list: list.map(toNote) });
  }),
);

r.post(
  '/:id/resend',
  requirePermission('notifications.edit'),
  validate({ params: z.object({ id: oid }) }),
  ah(async (req, res) => {
    const n = await req.db.Notification.findById(req.params.id).populate({ path: 'patient', select: 'name consentMessages' }).lean();
    if (!n) throw new HttpError(404, 'Message not found');
    if (n.template === 'portal_otp') throw conflict('Sign-in codes cannot be resent. The patient asks for a new one.');
    if (n.patient && n.patient.consentMessages === false) throw conflict('This patient has not agreed to messages');
    const out = await deliver({ channel: n.channel, to: n.to, body: n.body, clinic: req.clinicId });
    const created = await req.db.Notification.create({ channel: n.channel, to: n.to, patient: n.patient?._id, template: n.template, body: n.body, status: out.status, error: out.error, ref: n.ref });
    await logActivity(req, { action: 'notify.resend', label: 'Resent a message', ref: n.ref, detail: `${n.template} to …${String(n.to).slice(-4)} · ${out.status}` });
    res.status(201).json(toNote({ ...created.toObject(), patient: n.patient }));
  }),
);

/** Sends tomorrow's reminders now (the daily script does the same for every clinic). */
r.post(
  '/reminders',
  requirePermission('notifications.edit'),
  ah(async (req, res) => {
    const out = await sendReminders(req);
    await logActivity(req, { action: 'notify.reminders', label: 'Sent appointment reminders', detail: out.skipped ?? `${out.sent} for ${out.date}` });
    res.json(out);
  }),
);

/** How many reminders are due for tomorrow (shown next to the button). */
r.get(
  '/reminders',
  requirePermission('notifications.view'),
  ah(async (req, res) => {
    const date = addDays(req.today, 1);
    const [due, sent] = await Promise.all([req.db.Appointment.countDocuments({ date, status: 'conf', reminderSentAt: { $exists: false } }), req.db.Appointment.countDocuments({ date, status: 'conf', reminderSentAt: { $exists: true } })]);
    res.json({ date, due, sent });
  }),
);

export default r;
