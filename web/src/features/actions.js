import { api } from '../lib/api.js';

/**
 * Appointment actions with built-in Undo. Each returns after the server confirms,
 * shows a toast and refreshes every screen via `bump`.
 */
const MESSAGES = {
  approve: 'Approved — the patient is being notified',
  reject: 'Request rejected',
  arrive: 'Checked in',
  complete: 'Marked completed',
  noshow: 'Marked no-show',
  cancel: 'Appointment cancelled',
};

export async function runAction(ui, appt, action, body = {}) {
  try {
    const { previous } = await api.post(`/appointments/${appt.id}/actions/${action}`, body);
    ui.bump();
    ui.toast(`${MESSAGES[action]}${action === 'arrive' ? ` · ${appt.patient.name}` : ''}`, async () => {
      try {
        await api.post(`/appointments/${appt.id}/revert`, { to: previous });
        ui.bump();
        ui.toast('Change undone');
      } catch (e) {
        ui.toast(e.message);
      }
    });
    return true;
  } catch (e) {
    ui.toast(e.message);
    return false;
  }
}

export async function decideMove(ui, appt, decision) {
  try {
    const { previous } = await api.post(`/appointments/${appt.id}/move/${decision}`);
    ui.bump();
    ui.toast(decision === 'approve' ? 'Move approved' : 'Move declined', async () => {
      try {
        await api.post(`/appointments/${appt.id}/move/undo`, { previous });
        ui.bump();
        ui.toast('Change undone');
      } catch (e) {
        ui.toast(e.message);
      }
    });
  } catch (e) {
    ui.toast(e.message);
  }
}
