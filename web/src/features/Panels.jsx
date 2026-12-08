import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api.js';
import { useUi } from '../lib/context.jsx';
import { useAuth } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { fmtDay, fmtDateTime, pkr, PAY_METHODS, getCurrency } from '../lib/format.js';
import { StatusPill, PayPill, Field, ErrorBanner, Empty, Icon, ICONS } from '../components/ui.jsx';
import { runAction } from './actions.js';
import { RejectDialog } from './Dialogs.jsx';

/** Right-hand side panel with a backdrop; closes on Esc or backdrop click and returns focus. */
function Side({ title, onClose, children }) {
  const ref = useRef();
  const back = useRef(document.activeElement);
  useEffect(() => {
    ref.current?.querySelector('[data-close]')?.focus();
    const onKey = (e) => e.key === 'Escape' && !document.querySelector('dialog[open]') && onClose();
    window.addEventListener('keydown', onKey);
    const prev = back.current;
    return () => {
      window.removeEventListener('keydown', onKey);
      if (prev && document.contains(prev)) prev.focus();
    };
  }, [onClose]);
  return (
    <>
      <div className="scrim on" onClick={onClose} />
      <aside className="side open" ref={ref} role="dialog" aria-modal="true" aria-label={title}>
        <div className="h">
          <h2>{title}</h2>
          <button className="btn sm ghost" data-close aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        {children}
      </aside>
    </>
  );
}

function AppointmentPanel({ id }) {
  const ui = useUi();
  const { brand } = useAuth();
  const { user } = useAuth();
  const perm = (p) => Boolean(user?.permissions?.includes(p));
  const billing = perm('billing.view');
  const canPay = perm('billing.create');
  const canEdit = perm('appointments.edit');
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 50);
    return () => (clearTimeout(t), window.removeEventListener('afterprint', done));
  }, [printing]);
  const { data: a, error, reload } = useAsync(() => api.get(`/appointments/${id}`), [id, ui.version]);
  const [note, setNote] = useState('');
  const [pay, setPay] = useState({ amount: '', method: 'Cash' });
  const [payErr, setPayErr] = useState('');
  const [rejecting, setRejecting] = useState(false);

  useEffect(() => {
    if (a) setPay((p) => ({ ...p, amount: p.amount || String(a.fee) }));
  }, [a]);

  if (error) return <Side title="Appointment" onClose={ui.closePanel}><div className="pad"><ErrorBanner error={error} onRetry={reload} /></div></Side>;
  if (!a) return <Side title="Appointment" onClose={ui.closePanel}><div className="pad"><div className="skeleton" /></div></Side>;

  const act = (action, body) => runAction(ui, a, action, body);
  const recordPayment = async () => {
    const amount = Number(pay.amount);
    if (!(amount > 0)) return setPayErr('Enter the amount received');
    try {
      await api.post(`/appointments/${a.id}/payment`, { amount, method: pay.method });
      ui.bump();
      ui.toast(`Payment recorded · ${pkr(amount)}`);
      setPayErr('');
    } catch (e) {
      setPayErr(e.message);
    }
  };
  const saveNote = async () => {
    if (!note.trim()) return ui.toast('Write a note first');
    try {
      await api.post(`/appointments/${a.id}/notes`, { text: note });
      setNote('');
      ui.bump();
      ui.toast('Note saved');
    } catch (e) {
      ui.toast(e.message);
    }
  };

  return (
    <Side title={a.patient.name} onClose={ui.closePanel}>
      <div className="pad stack">
        <div className="row">
          <StatusPill status={a.status} />
          <span className="code">{a.ref}</span>
          <button className="btn sm ghost" onClick={() => ui.openPatient(a.patient.id)}>
            Patient record →
          </button>
        </div>
        <dl className="kv">
          <dt>When</dt>
          <dd>
            {fmtDay(a.date)} · {a.time}
          </dd>
          {a.moveRequest && (
            <>
              <dt>Asks to move to</dt>
              <dd>
                {fmtDay(a.moveRequest.date)} · {a.moveRequest.time}
              </dd>
            </>
          )}
          <dt>Treatment</dt>
          <dd>
            {a.treatment.name}
            {a.video ? ' · Video call' : ''}
          </dd>
          <dt>Doctor</dt>
          <dd>{a.doctor.name}</dd>
          <dt>Booked via</dt>
          <dd>{a.source}</dd>
          <dt>Phone</dt>
          <dd>{a.patient.phone}</dd>
          <dt>Fee</dt>
          <dd>
            {pkr(a.fee)} · <PayPill status={a.payment.status} />
            {a.payment.method ? ` · ${a.payment.method}` : ''}
          </dd>
          {a.patientNote && (
            <>
              <dt>Patient note</dt>
              <dd>{a.patientNote}</dd>
            </>
          )}
        </dl>
        <div className="row" hidden={!canEdit}>
          {a.status === 'await' && (
            <>
              <button className="btn pri" onClick={() => act('approve')}>
                Approve
              </button>
              <button className="btn danger" onClick={() => setRejecting(true)}>
                Reject
              </button>
            </>
          )}
          {a.status === 'conf' && (
            <>
              <button className="btn pri" onClick={() => act('arrive')}>
                Arrived
              </button>
              <button className="btn" onClick={() => act('noshow')}>
                No-show
              </button>
              <button className="btn danger" onClick={() => act('cancel')}>
                Cancel
              </button>
            </>
          )}
          {a.status === 'arrived' && (
            <button className="btn navy" onClick={() => act('complete')}>
              Mark completed
            </button>
          )}
        </div>
        {billing && a.payment.status === 'paid' && (
          <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setPrinting(true)}>
            <Icon d={ICONS.print} size={16} /> Print receipt
          </button>
        )}
        {printing && <Receipt a={a} brand={brand} />}
        {canPay && ['arrived', 'conf', 'done'].includes(a.status) && ['due', 'pending'].includes(a.payment.status) && (
          <div className="card pad stack" style={{ gap: 10, background: 'var(--alt)' }}>
            <b style={{ color: 'var(--ink)' }}>Record payment</b>
            <div className="row">
              <Field label={`Amount (${getCurrency()})`} className="grow">
                {(p) => <input {...p} className="in" type="number" inputMode="numeric" min="0" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />}
              </Field>
              <Field label="Method" className="grow">
                {(p) => (
                  <select {...p} className="in" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                    {PAY_METHODS.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            {payErr && <span className="err">{payErr}</span>}
            <button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={recordPayment}>
              Record payment
            </button>
          </div>
        )}
        {canEdit && (
          <>
            <Field label="Staff note" hint="Administrative only — keep clinical notes in medical records.">
              {(p) => <textarea {...p} className="in" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
            <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={saveNote}>
              Save note
            </button>
          </>
        )}
        {a.staffNotes.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            {a.staffNotes
              .slice()
              .reverse()
              .map((n, i) => (
                <div key={i} className="card pad" style={{ padding: 12 }}>
                  <div>{n.text}</div>
                  <div className="meta">
                    {n.by} · {fmtDateTime(n.at)}
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>
      <RejectDialog open={rejecting} onClose={() => setRejecting(false)} onConfirm={(reason) => act('reject', { reason })} />
    </Side>
  );
}

function PatientPanel({ id }) {
  const ui = useUi();
  const { user } = useAuth();
  const { data, error, reload } = useAsync(() => api.get(`/patients/${id}`), [id, ui.version]);
  const [erase, setErase] = useState(false);
  const [confirm, setConfirm] = useState('');
  if (error) return <Side title="Patient" onClose={ui.closePanel}><div className="pad"><ErrorBanner error={error} onRetry={reload} /></div></Side>;
  if (!data) return <Side title="Patient" onClose={ui.closePanel}><div className="pad"><div className="skeleton" /></div></Side>;
  const p = data.patient;
  const doErase = async () => {
    try {
      await api.post(`/patients/${p.id}/erase`, { confirmName: confirm });
      ui.bump();
      ui.closePanel();
      ui.toast('Personal details erased');
    } catch (e) {
      ui.toast(e.message);
    }
  };
  return (
    <Side title={p.name} onClose={ui.closePanel}>
      <div className="pad stack">
        <dl className="kv">
          <dt>Phone</dt>
          <dd>{p.phone}</dd>
          <dt>Email</dt>
          <dd>{p.email || 'Not stated'}</dd>
          <dt>Date of birth</dt>
          <dd>{p.dob || 'Not stated'}</dd>
          <dt>Gender</dt>
          <dd>{p.gender}</dd>
          <dt>Account</dt>
          <dd>{p.onlineAccount ? 'Has an online account' : 'Desk only'}</dd>
          <dt>Messages</dt>
          <dd>{p.consentMessages ? 'Agrees to WhatsApp / SMS / email' : 'No messages'}</dd>
          <dt>Staff notes</dt>
          <dd>{p.notes || '—'}</dd>
        </dl>
        {user?.permissions?.includes('appointments.create') && (
          <div className="row">
            <button className="btn pri" onClick={() => ui.openBooking({ patient: p })}>
              Book appointment
            </button>
          </div>
        )}
        <b style={{ color: 'var(--ink)' }}>Appointments</b>
        <div className="list card">
          {data.appointments.length ? (
            data.appointments.slice(0, 12).map((a) => (
              <button key={a.id} className="li linkish" style={{ width: '100%' }} onClick={() => ui.openAppointment(a.id)}>
                <div className="grow">
                  <b style={{ color: 'var(--ink)' }}>
                    {fmtDay(a.date)} · {a.time}
                  </b>
                  <div className="meta">{a.treatment.name}</div>
                </div>
                <StatusPill status={a.status} />
              </button>
            ))
          ) : (
            <Empty title="No appointments yet" />
          )}
        </div>
        {user?.permissions?.includes('patients.delete') && !p.erased && (
          <div className="stack" style={{ gap: 8 }}>
            {!erase ? (
              <button className="btn danger" style={{ alignSelf: 'flex-start' }} onClick={() => setErase(true)}>
                Erase personal details
              </button>
            ) : (
              <div className="card pad stack" style={{ gap: 10, borderColor: 'var(--bad)' }}>
                <b style={{ color: 'var(--bad)' }}>Erase personal details?</b>
                <p className="meta">This removes the name, phone, email and date of birth. Anonymous visit history stays for reports. It cannot be undone.</p>
                <Field label={`Type “${p.name}” to confirm`}>{(x) => <input {...x} className="in" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}</Field>
                <div className="row">
                  <button className="btn" onClick={() => setErase(false)}>
                    Keep
                  </button>
                  <button className="btn danger" disabled={confirm !== p.name} onClick={doErase}>
                    Erase
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Side>
  );
}

export function Panels() {
  const { panel } = useUi();
  if (!panel) return null;
  return panel.kind === 'appointment' ? <AppointmentPanel key={panel.id} id={panel.id} /> : <PatientPanel key={panel.id} id={panel.id} />;
}

/** Printable receipt using the clinic's document header, footer, logo and signature. */
function Receipt({ a, brand }) {
  const doc = brand?.documents ?? {};
  // Rendered at the top of the page (not inside the side panel) so it prints full-width on A4.
  return createPortal(
    <div className="print-only receipt">
      <header>
        {doc.showLogo && brand?.logoUrl && <img src={api.url(brand.logoUrl)} alt="" />}
        <div>
          <h1>{brand?.name}</h1>
          {doc.header && <p>{doc.header}</p>}
        </div>
      </header>
      <h2>Receipt · {a.ref}</h2>
      <table>
        <tbody>
          <tr><th>Patient</th><td>{a.patient.name}</td></tr>
          <tr><th>Date</th><td>{fmtDay(a.date)} · {a.time}</td></tr>
          <tr><th>Doctor</th><td>{a.doctor.name}</td></tr>
          <tr><th>Service</th><td>{a.treatment.name}</td></tr>
          <tr><th>Paid</th><td>{pkr(a.payment.amount ?? a.fee)} · {a.payment.method}</td></tr>
          {a.payment.paidAt && <tr><th>Received</th><td>{fmtDateTime(a.payment.paidAt)}</td></tr>}
        </tbody>
      </table>
      <div className="sign">
        {doc.signatureUrl && <img src={api.url(doc.signatureUrl)} alt="" />}
        {doc.signatoryName && <span>{doc.signatoryName}</span>}
      </div>
      {doc.footer && <footer>{doc.footer}</footer>}
    </div>,
    document.body,
  );
}
