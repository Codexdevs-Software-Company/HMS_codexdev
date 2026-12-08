import { Router } from 'express';
import { z } from 'zod';
import { ACTIVE_STATUSES } from '../models/index.js';
import { ah, addDays, badRequest } from '../lib/http.js';
import { requirePermission, validate } from '../middleware/index.js';
import { toAppointment, APPT_POPULATE } from '../lib/serialize.js';
import { clinicFreeSlots, workingSlots } from '../services/slots.js';

const r = Router();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** A week of bookings plus each doctor's working and free slots per day. */
r.get(
  '/week',
  requirePermission('appointments.view'),
  validate({ query: z.object({ start: dateStr, doctor: z.string().optional().default('all') }) }),
  ah(async (req, res) => {
    const { start, doctor } = req.q;
    const end = addDays(start, 6);
    // A doctor's login sees only their own week.
    const own = req.user.doctorId;
    const docFilter = own ? { _id: own, active: true } : doctor === 'all' ? { active: true } : { _id: doctor, active: true };
    const doctors = await req.db.Doctor.find(docFilter).lean();
    if (!doctors.length) return res.json({ start, end, days: [], appointments: [], doctors: [] });
    const appts = await req.db.Appointment.find({ date: { $gte: start, $lte: end }, doctor: { $in: doctors.map((d) => d._id) }, status: { $nin: ['rej', 'cancel'] } })
      .sort({ date: 1, time: 1 })
      .populate(APPT_POPULATE)
      .lean();
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((date) => ({
      date,
      doctors: doctors.map((d) => {
        const booked = appts.filter((a) => String(a.doctor._id) === String(d._id) && a.date === date && ACTIVE_STATUSES.includes(a.status)).map((a) => a.time);
        return { id: String(d._id), working: workingSlots(d, date), free: clinicFreeSlots(req, d, date, booked) };
      }),
    }));
    res.json({ start, end, days, appointments: appts.map(toAppointment), doctors: doctors.map((d) => ({ id: String(d._id), name: d.name })) });
  }),
);

/** Free times for one doctor on one day (booking dialog). */
r.get(
  '/free',
  requirePermission('appointments.view'),
  validate({ query: z.object({ doctor: z.string().regex(/^[a-f\d]{24}$/i, 'Choose a doctor'), date: dateStr }) }),
  ah(async (req, res) => {
    const d = await req.db.Doctor.findById(req.q.doctor).lean();
    if (!d?.active) throw badRequest('Choose an active doctor');
    const booked = await req.db.Appointment.find({ doctor: d._id, date: req.q.date, status: { $in: ACTIVE_STATUSES } }).distinct('time');
    res.json({ date: req.q.date, free: clinicFreeSlots(req, d, req.q.date, booked) });
  }),
);

export default r;
