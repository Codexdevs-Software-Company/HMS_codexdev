/** Shapes database documents for the API. Keeps internal fields (hashes, ip) out of responses. */

/** Age in whole years from a date of birth (as of today). */
export function ageOf(dob, now = new Date()) {
  if (!dob) return null;
  const d = new Date(dob);
  let y = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) y -= 1;
  return Math.max(0, y);
}
export const formatCnic = (c) => (c && c.length === 13 ? `${c.slice(0, 5)}-${c.slice(5, 12)}-${c.slice(12)}` : c || '');

export const toPatient = (p) =>
  p && {
    id: String(p._id),
    mrNumber: p.mrNumber || '',
    name: p.name,
    guardianName: p.guardianName || '',
    guardianRelation: p.guardianRelation || '',
    cnic: formatCnic(p.cnic),
    phone: p.phone,
    altPhone: p.altPhone || '',
    email: p.email || '',
    dob: p.dob ? new Date(p.dob).toISOString().slice(0, 10) : null,
    dobEstimated: Boolean(p.dobEstimated),
    age: ageOf(p.dob),
    gender: p.gender,
    address: p.address || '',
    city: p.city || '',
    bloodGroup: p.bloodGroup || '',
    emergencyContact: { name: p.emergencyContact?.name || '', phone: p.emergencyContact?.phone || '', relation: p.emergencyContact?.relation || '' },
    hasPhoto: Boolean(p.photo),
    allergies: p.allergies || [],
    conditions: p.conditions || [],
    consentMessages: p.consentMessages,
    onlineAccount: p.onlineAccount,
    firstContact: p.firstContact,
    notes: p.notes || '',
    erased: Boolean(p.erasedAt),
    createdAt: p.createdAt,
  };

export const toDoctor = (d) =>
  d && {
    id: String(d._id),
    name: d.name,
    title: d.title || '',
    department: d.department || '',
    qualifications: d.qualifications || '',
    registrationNo: d.registrationNo || '',
    bio: d.bio || '',
    onlineBooking: d.onlineBooking,
    active: d.active,
    treatments: (d.treatments || []).map(String),
    hours: d.hours || [],
    slotMinutes: d.slotMinutes,
    breaks: d.breaks || [],
    photoUrl: d.photo ? `/api/assets/${d.photo}` : null,
    leaves: (d.leaves || []).map((l) => ({ from: l.from, to: l.to, reason: l.reason || '' })),
  };

export const toTreatment = (t) =>
  t && { id: String(t._id), name: t.name, description: t.description || '', department: t.department || '', minutes: t.minutes, fee: t.fee, video: t.video, active: t.active };

/** Appointment with populated patient, doctor and treatment. */
export const toAppointment = (a) =>
  a && {
    id: String(a._id),
    ref: a.ref,
    date: a.date,
    time: a.time,
    status: a.status,
    source: a.source,
    video: a.video,
    fee: a.fee,
    payment: { status: a.payment?.status ?? 'due', amount: a.payment?.amount ?? null, method: a.payment?.method ?? null, paidAt: a.payment?.paidAt ?? null },
    moveRequest: a.moveRequest?.date ? { date: a.moveRequest.date, time: a.moveRequest.time, requestedAt: a.moveRequest.requestedAt } : null,
    patientNote: a.patientNote || '',
    rejectReason: a.rejectReason || '',
    staffNotes: (a.staffNotes || []).map((n) => ({ text: n.text, by: n.by, at: n.at })),
    requestedAt: a.requestedAt,
    walkIn: Boolean(a.walkIn),
    token: a.token ?? null,
    checkedInAt: a.checkedInAt ?? null,
    startedAt: a.startedAt ?? null,
    completedAt: a.completedAt ?? null,
    reminderSentAt: a.reminderSentAt ?? null,
    patient: a.patient?._id
      ? { id: String(a.patient._id), name: a.patient.name, phone: a.patient.phone, mrNumber: a.patient.mrNumber || '', age: ageOf(a.patient.dob), gender: a.patient.gender, allergies: a.patient.allergies || [], conditions: a.patient.conditions || [], consentMessages: a.patient.consentMessages, onlineAccount: a.patient.onlineAccount }
      : { id: String(a.patient) },
    doctor: a.doctor?._id ? { id: String(a.doctor._id), name: a.doctor.name } : { id: String(a.doctor) },
    treatment: { id: String(a.treatment?._id ?? a.treatment), name: a.treatmentName ?? a.treatment?.name },
  };

export const APPT_POPULATE = [
  { path: 'patient', select: 'name phone mrNumber consentMessages onlineAccount gender dob allergies conditions' },
  { path: 'doctor', select: 'name' },
];

/** A consultation for the API. */
export const toEncounter = (e) =>
  e && {
    id: String(e._id),
    appointmentId: String(e.appointment?._id ?? e.appointment),
    patientId: String(e.patient?._id ?? e.patient),
    doctor: e.doctor?._id ? { id: String(e.doctor._id), name: e.doctor.name, qualifications: e.doctor.qualifications || '', registrationNo: e.doctor.registrationNo || '', title: e.doctor.title || '' } : { id: String(e.doctor) },
    date: e.date,
    vitals: { ...(e.vitals || {}), bmi: bmiOf(e.vitals) },
    complaint: e.complaint || '',
    history: e.history || '',
    examination: e.examination || '',
    diagnoses: (e.diagnoses || []).map((d) => ({ code: d.code || '', text: d.text || '' })),
    investigations: e.investigations || [],
    notes: e.notes || '',
    rx: { number: e.rx?.number || '', items: e.rx?.items || [], advice: e.rx?.advice || '', adviceUr: e.rx?.adviceUr || '' },
    followUpDate: e.followUpDate || '',
    status: e.status,
    signedAt: e.signedAt ?? null,
    updatedAt: e.updatedAt,
  };

/** BMI from weight (kg) and height (cm), one decimal. */
export function bmiOf(v = {}) {
  if (!v?.weightKg || !v?.heightCm) return null;
  return Math.round((v.weightKg / (v.heightCm / 100) ** 2) * 10) / 10;
}
