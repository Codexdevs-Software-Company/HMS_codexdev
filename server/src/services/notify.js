/**
 * Patient notifications (WhatsApp / SMS). Messages go to one HTTP gateway configured with
 * NOTIFY_WEBHOOK_URL (any WhatsApp Business or SMS provider that accepts a JSON POST, or a small
 * adapter in front of one). Without it, messages are logged as "not configured" so staff can see
 * what would have gone out, and the dashboard offers a click-to-chat link instead.
 */
import { config } from '../config.js';

const fmtDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

export const TEMPLATES = {
  appointment_confirmed: (v, c) => `${c}: your appointment with ${v.doctor} is confirmed for ${fmtDate(v.date)} at ${v.time}. Ref ${v.ref}.`,
  appointment_reminder: (v, c) => `${c}: reminder of your appointment tomorrow, ${fmtDate(v.date)} at ${v.time} with ${v.doctor}. Ref ${v.ref}.`,
  lab_ready: (v, c) => `${c}: your lab report ${v.ref} is ready. Collect it at the desk or view it in the patient portal.`,
  radiology_ready: (v, c) => `${c}: your ${v.name} report ${v.ref} is ready.`,
  discharged: (v, c) => `${c}: discharge summary ${v.ref} is ready. Follow-up: ${v.followUp || 'as advised'}.`,
  portal_otp: (v, c) => `${c}: your sign-in code is ${v.code}. It expires in 10 minutes. Don't share it.`,
};

/** International form for Pakistani mobiles: 03001234567 → 923001234567. */
export const intl = (phone = '') => {
  const d = String(phone).replace(/\D/g, '');
  if (d.startsWith('92')) return d;
  if (d.startsWith('0092')) return d.slice(2);
  if (d.startsWith('0')) return `92${d.slice(1)}`;
  return d;
};

/** Sends one message through the gateway. Returns { status, error }. */
export async function deliver({ channel, to, body, clinic }) {
  if (!config.NOTIFY_WEBHOOK_URL) return { status: 'not_configured' };
  try {
    const res = await fetch(config.NOTIFY_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.NOTIFY_WEBHOOK_TOKEN ? { Authorization: `Bearer ${config.NOTIFY_WEBHOOK_TOKEN}` } : {}) },
      body: JSON.stringify({ channel, to: intl(to), body, clinic }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok ? { status: 'sent' } : { status: 'failed', error: `Gateway answered ${res.status}` };
  } catch (e) {
    return { status: 'failed', error: String(e.message || e).slice(0, 200) };
  }
}

/**
 * Sends a template to a patient when the clinic has notifications switched on and the patient agreed
 * to messages. Never throws: a failed message must not undo the work that triggered it.
 */
export async function notifyPatient(req, patient, template, vars = {}, { force = false } = {}) {
  try {
    if (!patient?.phone) return null;
    if (!force && req.settings?.modules?.notifications === false) return null;
    const clinicName = req.clinic?.name ?? req.user?.clinic?.name ?? 'Your clinic';
    const body = TEMPLATES[template](vars, clinicName);
    const consent = patient.consentMessages !== false || force;
    const out = consent ? await deliver({ channel: 'whatsapp', to: patient.phone, body, clinic: req.clinicId }) : { status: 'skipped', error: 'Patient has not agreed to messages' };
    // Sign-in codes are never stored: staff who can read the log must not be able to sign in as the patient.
    const logged = template === 'portal_otp' ? TEMPLATES.portal_otp({ ...vars, code: '••••••' }, clinicName) : body;
    return await req.db.Notification.create({ channel: 'whatsapp', to: patient.phone, patient: patient._id, template, body: logged, status: out.status, error: out.error, ref: vars.ref });
  } catch {
    return null;
  }
}
