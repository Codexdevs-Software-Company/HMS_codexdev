/**
 * Appointment status machine. Pure: no database access, unit-tested.
 * Each action lists the statuses it may start from, the status it leads to and its audit labels.
 */
export const ACTIONS = {
  approve: { from: ['await'], to: 'conf', code: 'appointment.approve', label: 'Approved' },
  reject: { from: ['await'], to: 'rej', code: 'appointment.reject', label: 'Rejected' },
  arrive: { from: ['conf'], to: 'arrived', code: 'appointment.arrive', label: 'Checked in' },
  start: { from: ['arrived'], to: 'consult', code: 'appointment.start', label: 'Consultation started' },
  complete: { from: ['conf', 'arrived', 'consult'], to: 'done', code: 'appointment.complete', label: 'Completed' },
  noshow: { from: ['conf'], to: 'noshow', code: 'appointment.noshow', label: 'Marked no-show' },
  cancel: { from: ['await', 'conf'], to: 'cancel', code: 'appointment.cancel', label: 'Cancelled' },
};

/** Reversals allowed by "Undo": [from, to]. */
export const REVERTS = [
  ['conf', 'await'],
  ['rej', 'await'],
  ['arrived', 'conf'],
  ['consult', 'arrived'],
  ['done', 'consult'],
  ['done', 'arrived'],
  ['done', 'conf'],
  ['noshow', 'conf'],
  ['cancel', 'conf'],
  ['cancel', 'await'],
];

export function planAction(current, action) {
  const a = ACTIONS[action];
  if (!a) return { ok: false, error: `Unknown action "${action}"` };
  if (!a.from.includes(current)) return { ok: false, error: `Cannot ${action} an appointment that is ${current}` };
  return { ok: true, to: a.to, code: a.code, label: a.label };
}

export function planRevert(current, to) {
  return REVERTS.some(([f, t]) => f === current && t === to)
    ? { ok: true, to, code: 'appointment.revert', label: 'Undid change' }
    : { ok: false, error: `Cannot change ${current} back to ${to}` };
}

/** Payment side-effects of a status change. */
export function paymentAfter(status, payment) {
  const p = { ...payment };
  if (status === 'done' && p.status === 'due') p.status = 'pending';
  if (['noshow', 'cancel', 'rej'].includes(status) && ['due', 'pending'].includes(p.status)) p.status = 'none';
  if (['conf', 'await', 'arrived', 'consult'].includes(status) && ['none', 'pending'].includes(p.status)) p.status = 'due';
  return p;
}
