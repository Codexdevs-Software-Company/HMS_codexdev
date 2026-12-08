import { Router } from 'express';
import { z } from 'zod';

import { ah, escapeRegex } from '../lib/http.js';
import { requirePermission, validate } from '../middleware/index.js';

const r = Router();

/** Global search box: patients by name/phone and appointments by BK- reference. */
r.get(
  '/',
  requirePermission('patients.view'),
  validate({ query: z.object({ q: z.string().trim().min(2).max(60) }) }),
  ah(async (req, res) => {
    const q = req.q.q;
    const digits = q.replace(/\D/g, '');
    const refQ = /^bk/i.test(q) || /^\d{3,}$/.test(q);
    const [patients, appts] = await Promise.all([
      req.db.Patient.find({ erasedAt: { $exists: false }, $or: [{ name: new RegExp(escapeRegex(q), 'i') }, ...(digits.length >= 4 ? [{ phone: new RegExp(escapeRegex(digits)) }] : [])] })
        .limit(6)
        .lean(),
      refQ ? req.db.Appointment.find({ ref: new RegExp(`^BK-?${escapeRegex(digits)}`, 'i') }).limit(4).populate('patient', 'name').lean() : [],
    ]);
    res.json({
      patients: patients.map((p) => ({ id: String(p._id), name: p.name, phone: p.phone })),
      appointments: appts.map((a) => ({ id: String(a._id), ref: a.ref, date: a.date, time: a.time, treatment: a.treatmentName, patientName: a.patient?.name })),
    });
  }),
);

export default r;
