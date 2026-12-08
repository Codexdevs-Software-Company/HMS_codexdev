import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { fmtDateTime, fmtDay } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner, Pill, Kpi } from '../components/ui.jsx';

const STATUS = { sent: ['Sent', 'ok'], failed: ['Failed', 'bad'], not_configured: ['Not sent: no gateway', 'muted'], skipped: ['Skipped: no consent', 'warn'] };
const TEMPLATE = { appointment_confirmed: 'Booking confirmed', appointment_reminder: 'Reminder', lab_ready: 'Lab report ready', radiology_ready: 'Imaging report ready', discharged: 'Discharge', portal_otp: 'Portal sign-in code' };

/** WhatsApp / SMS messages sent to patients, with resend and tomorrow's reminders. */
export function Notifications() {
  const ui = useUi();
  const { user } = useAuth();
  const canSend = user?.permissions?.includes('notifications.edit');
  const [status, setStatus] = useState('all');
  const { data, error, reload } = useAsync(() => api.get(`/notifications?status=${status}`), [status, ui.version]);
  const rem = useAsync(() => api.get('/notifications/reminders'), [ui.version]);
  const resend = async (n) => {
    try {
      const r = await api.post(`/notifications/${n.id}/resend`);
      ui.toast(r.status === 'sent' ? 'Sent again' : `Not sent: ${STATUS[r.status][0].toLowerCase()}`);
      ui.bump();
    } catch (e) {
      ui.toast(e.message);
    }
  };
  const remind = async () => {
    try {
      const r = await api.post('/notifications/reminders');
      ui.toast(r.skipped ? 'Messages are switched off for this clinic' : `${r.sent} reminder${r.sent === 1 ? '' : 's'} sent for ${fmtDay(r.date)}`);
      ui.bump();
    } catch (e) {
      ui.toast(e.message);
    }
  };
  const c = data?.counts ?? {};
  return (
    <Layout title="Messages sent" sub="WhatsApp and SMS messages to patients in the last 30 days.">
      <div className="stack">
        {data && !data.configured && (
          <div className="banner" role="status">
            No WhatsApp/SMS gateway is connected yet, so messages are recorded here but not delivered. Your system administrator sets the gateway (NOTIFY_WEBHOOK_URL) on the server.
          </div>
        )}
        <div className="kpis">
          <Kpi label="Sent" value={c.sent ?? 0} />
          <Kpi label="Failed" value={c.failed ?? 0} />
          <Kpi label="Not sent (no gateway)" value={c.not_configured ?? 0} />
          <Kpi label="Tomorrow’s reminders" value={rem.data ? rem.data.due : '—'} sub={rem.data ? `${rem.data.sent} already sent for ${fmtDay(rem.data.date)}` : ''}>
            {canSend && rem.data?.due > 0 && (
              <button className="btn sm pri" style={{ marginTop: 8, alignSelf: 'flex-start' }} onClick={remind}>
                Send now
              </button>
            )}
          </Kpi>
        </div>
        <div className="tabs" role="tablist" style={{ alignSelf: 'flex-start' }}>
          {[['all', 'All'], ['sent', 'Sent'], ['failed', 'Failed'], ['not_configured', 'Not sent'], ['skipped', 'Skipped']].map(([k, l]) => (
            <button key={k} className="tab" role="tab" aria-selected={status === k} onClick={() => setStatus(k)}>
              {l}
            </button>
          ))}
        </div>
        <ErrorBanner error={error} onRetry={reload} />
        <section className="card">
          <div className="scroll">
            <table className="stackt">
              <thead>
                <tr><th>When</th><th>Patient</th><th>Message</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {data?.list.map((n) => (
                  <tr key={n.id}>
                    <td data-l="When" className="nw">{fmtDateTime(n.at)}</td>
                    <td data-l="Patient">{n.patient?.name ?? '—'}<div className="meta">…{n.to.slice(-4)}</div></td>
                    <td data-l="Message"><b style={{ color: 'var(--ink)' }}>{TEMPLATE[n.template] ?? n.template}</b><div className="meta" style={{ maxWidth: 520 }}>{n.body}</div></td>
                    <td data-l="Status"><Pill tone={STATUS[n.status]?.[1]}>{STATUS[n.status]?.[0] ?? n.status}</Pill>{n.error && <div className="meta">{n.error}</div>}</td>
                    <td>{canSend && n.template !== 'portal_otp' && n.status !== 'sent' && <button className="btn sm ghost" onClick={() => resend(n)}>Resend</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && !data.list.length && <Empty title="No messages in this list">Messages appear when bookings are confirmed, reminders go out, lab reports are verified and patients are discharged.</Empty>}
          </div>
        </section>
      </div>
    </Layout>
  );
}
