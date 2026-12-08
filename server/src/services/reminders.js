/**
 * Appointment reminders: one WhatsApp/SMS the day before each confirmed appointment.
 * Run once a day (npm run reminders, e.g. from cron at 6 pm). Safe to run again: an
 * appointment is claimed with reminderSentAt before sending, so no one gets two reminders.
 */
import { addDays } from '../lib/http.js';
import { notifyPatient } from './notify.js';

export async function sendReminders(req) {
  if (req.settings?.modules?.notifications === false || req.settings?.modules?.appointments === false) return { sent: 0, skipped: 'notifications off' };
  const tomorrow = addDays(req.today, 1);
  const list = await req.db.Appointment.find({ date: tomorrow, status: 'conf', reminderSentAt: { $exists: false } }).populate({ path: 'patient' }).populate({ path: 'doctor', select: 'name' }).lean();
  let sent = 0;
  for (const a of list) {
    const claimed = await req.db.Appointment.updateOne({ _id: a._id, reminderSentAt: { $exists: false } }, { $set: { reminderSentAt: new Date() } });
    if (!claimed.modifiedCount) continue;
    const n = await notifyPatient(req, a.patient, 'appointment_reminder', { date: a.date, time: a.time, doctor: a.doctor?.name ?? 'the doctor', ref: a.ref });
    if (n) sent += 1;
  }
  return { sent, due: list.length, date: tomorrow };
}
