import { Activity, Counter } from '../models/index.js';

const CATEGORY = {
  appointment: 'Appointments',
  payment: 'Payments',
  patient: 'Patients',
  doctor: 'Doctors & services',
  treatment: 'Doctors & services',
  report: 'Reports',
  auth: 'Sign-in',
  staff: 'Staff',
  message: 'Inbox',
  settings: 'Settings',
  clinic: 'Clinics',
  security: 'Security',
  emr: 'Consultations',
  opd: 'Appointments',
  lab: 'Laboratory',
  radiology: 'Radiology',
  billing: 'Billing',
  invoice: 'Billing',
  cash: 'Billing',
  pharmacy: 'Pharmacy',
  stock: 'Pharmacy',
  ipd: 'IPD',
  ot: 'OT & emergency',
  er: 'OT & emergency',
  accounts: 'Accounts & HR',
  hr: 'Accounts & HR',
  portal: 'Patient portal',
  notify: 'Notifications',
};

/**
 * Writes one audit entry. Never throws: a logging failure must not fail the user's action.
 * @param {import('express').Request|null} req
 * Entries carry the clinic they belong to; platform events (super admin) have no clinic.
 * @param {{action:string,label:string,ref?:string,detail?:string,actorName?:string,clinic?:string|null}} e
 */
export async function logActivity(req, e) {
  try {
    await Activity.create({
      clinic: e.clinic !== undefined ? e.clinic ?? undefined : req?.clinicId,
      actorId: req?.user?.id,
      actorName: e.actorName ?? req?.user?.name ?? 'System',
      action: e.action,
      label: e.label,
      category: CATEGORY[e.action.split('.')[0]] ?? 'Other',
      ref: e.ref,
      detail: e.detail?.slice(0, 300),
      ip: req?.ip,
    });
  } catch (err) {
    console.error('activity log failed', err.message);
  }
}

/** Next queue token for a doctor on a day (1, 2, 3…). Atomic, so two receptionists never give the same number. */
export async function nextToken(clinicId, doctorId, date) {
  const c = await Counter.findOneAndUpdate({ _id: `${clinicId}:T:${doctorId}:${date}` }, { $inc: { seq: 1 } }, { new: true, upsert: true });
  return c.seq;
}

/** Next MR (medical record) number for a clinic: MR-000001. */
export async function nextMr(clinicId) {
  const c = await Counter.findOneAndUpdate({ _id: `${clinicId}:MR` }, { $inc: { seq: 1 } }, { new: true, upsert: true });
  return `MR-${String(c.seq).padStart(6, '0')}`;
}

/**
 * Creates an appointment with the next BK- reference. If the counter is behind the data (for
 * example after an import) the duplicate reference is skipped instead of failing the booking.
 */
export async function createWithRef(db, doc, tries = 20) {
  for (let i = 0; ; i++) {
    try {
      return await db.Appointment.create({ ...doc, ref: await nextRef(db.clinicId) });
    } catch (e) {
      const refClash = e?.code === 11000 && (e.keyPattern?.ref || /ref/.test(e.message));
      if (!refClash || i >= tries) throw e;
    }
  }
}

/** Next human-readable booking reference for a clinic, e.g. BK-1043. Atomic across concurrent requests. */
export async function nextRef(clinicId, prefix = 'BK') {
  if (!clinicId) throw new Error('nextRef needs a clinic');
  const c = await Counter.findOneAndUpdate({ _id: `${clinicId}:${prefix}` }, { $inc: { seq: 1 } }, { new: true, upsert: true });
  return `${prefix}-${1000 + c.seq}`;
}
