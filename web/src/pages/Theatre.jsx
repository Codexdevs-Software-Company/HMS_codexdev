import { useEffect, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { Link } from '../lib/router.jsx';
import { fmtDateTime, fmtDay, pkr, ageSex, relTime } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner, Field, Alerts, Dialog, Pill, Kpi, Icon, ICONS } from '../components/ui.jsx';
import { PatientPicker } from '../features/PatientForm.jsx';

const OT_STATUS = { scheduled: ['Scheduled', 'info'], in_progress: ['In theatre', 'strong'], done: ['Done', 'ok'], cancelled: ['Cancelled', 'muted'] };
const todayYmd = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/* ============================ Operation theatre ============================ */
export function Theatre() {
  const ui = useUi();
  const { user } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const [from, setFrom] = useState(todayYmd());
  const { data, error, reload } = useAsync(() => api.get(`/ot/bookings${qs({ from, days: 7 })}`), [from, ui.version]);
  const [booking, setBooking] = useState(false);
  const [open, setOpen] = useState(null);
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const items = data?.items ?? [];
  const current = open && items.find((b) => b.id === open);
  return (
    <Layout title="Operation theatre" sub="Theatre bookings for the week, with the safety checklist before each operation.">
      <div className="stack">
        <div className="kpis">
          <Kpi label="Today" value={items.filter((b) => b.date === todayYmd() && b.status !== 'cancelled').length} sub="operations" />
          <Kpi label="In theatre now" value={items.filter((b) => b.status === 'in_progress').length} />
          <Kpi label="Checklist incomplete" value={items.filter((b) => b.status === 'scheduled' && b.missing.length).length} sub="this week" />
          <Kpi label="This week" value={items.filter((b) => b.status !== 'cancelled').length} sub="booked" />
        </div>
        <div className="row">
          <button className="btn sm" onClick={() => setFrom(addDays(from, -7))} aria-label="Previous week">‹</button>
          <b style={{ color: 'var(--ink)' }}>{fmtDay(from)} – {fmtDay(addDays(from, 6))}</b>
          <button className="btn sm" onClick={() => setFrom(addDays(from, 7))} aria-label="Next week">›</button>
          {from !== todayYmd() && <button className="btn sm ghost" onClick={() => setFrom(todayYmd())}>This week</button>}
          <span className="grow" />
          {can('ot.create') && <button className="btn navy" onClick={() => setBooking(true)}><Icon d={ICONS.plus} size={16} /> Book theatre</button>}
        </div>
        <ErrorBanner error={error} onRetry={reload} />
        {days.map((d) => {
          const list = items.filter((b) => b.date === d);
          if (!list.length) return null;
          return (
            <section key={d} className="card">
              <div className="h"><h2>{fmtDay(d)}</h2><span className="meta">{list.filter((b) => b.status !== 'cancelled').length} booked</span></div>
              <div className="list">
                {list.map((b) => (
                  <button key={b.id} className="li click rowbtn" onClick={() => setOpen(b.id)}>
                    <span className="time">{b.start}</span>
                    <span className="grow">
                      <b style={{ color: 'var(--ink)' }}>{b.procedure}</b> <span className="meta">· {b.patient?.name} · {b.theatre}</span>
                      <span className="meta" style={{ display: 'block' }}>{b.surgeon?.name ?? 'No surgeon set'} · {b.durationMin} min · {b.anaesthesia}{b.status === 'scheduled' && b.missing.length ? ` · checklist: ${b.missing.length} to do` : ''}</span>
                    </span>
                    <Pill tone={OT_STATUS[b.status][1]}>{OT_STATUS[b.status][0]}</Pill>
                  </button>
                ))}
              </div>
            </section>
          );
        })}
        {data && !items.length && <section className="card"><Empty title="No operations this week">{can('ot.create') ? 'Book a theatre slot with “Book theatre”.' : 'Bookings appear here.'}</Empty></section>}
      </div>
      <BookDialog open={booking} onClose={() => setBooking(false)} />
      <Dialog open={Boolean(current)} onClose={() => setOpen(null)} label="Theatre booking" wide>
        {current && <BookingPanel b={current} checklist={data.checklist} onClose={() => setOpen(null)} />}
      </Dialog>
    </Layout>
  );
}

function BookDialog({ open, onClose }) {
  const ui = useUi();
  const docs = useAsync(() => (open ? api.get('/doctors') : Promise.resolve(null)), [open]);
  const blank = { surgeonId: '', anaesthetist: '', procedure: '', theatre: 'OT 1', date: todayYmd(), start: '09:00', durationMin: 60, anaesthesia: 'General', fee: '' };
  const [patient, setPatient] = useState(null);
  const [v, setV] = useState(blank);
  const [errors, setErrors] = useState({});
  useEffect(() => {
    if (open) (setPatient(null), setV(blank), setErrors({}));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    if (!patient) return setErrors({ patient: 'Find the patient first' });
    try {
      const b = await api.post('/ot/bookings', { ...v, patientId: patient.id, surgeonId: v.surgeonId || undefined, durationMin: Number(v.durationMin), fee: Number(v.fee || 0) });
      ui.bump();
      ui.toast(`Theatre booked: ${b.ref}`);
      onClose();
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
    }
  };
  return (
    <Dialog open={open} onClose={onClose} label="Book theatre" wide>
      <form className="pad stack" onSubmit={save} noValidate>
        <h2 style={{ fontSize: 20 }}>Book theatre</h2>
        <PatientPicker value={patient} onChange={setPatient} error={errors.patient} />
        <Field label="Procedure" error={errors.procedure}>{(p) => <input {...p} className="in" value={v.procedure} onChange={set('procedure')} placeholder="e.g. Laparoscopic cholecystectomy" />}</Field>
        <div className="formgrid">
          <Field label="Surgeon">{(p) => <select {...p} className="in" value={v.surgeonId} onChange={set('surgeonId')}><option value="">Choose</option>{(docs.data ?? []).filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</Field>
          <Field label="Anaesthetist (optional)">{(p) => <input {...p} className="in" value={v.anaesthetist} onChange={set('anaesthetist')} />}</Field>
          <Field label="Anaesthesia">{(p) => <select {...p} className="in" value={v.anaesthesia} onChange={set('anaesthesia')}>{['General', 'Spinal', 'Local', 'Sedation', 'Other'].map((x) => <option key={x}>{x}</option>)}</select>}</Field>
          <Field label="Theatre">{(p) => <select {...p} className="in" value={v.theatre} onChange={set('theatre')}>{['OT 1', 'OT 2', 'Minor OT'].map((x) => <option key={x}>{x}</option>)}</select>}</Field>
          <Field label="Date" error={errors.date}>{(p) => <input {...p} className="in" type="date" min={todayYmd()} value={v.date} onChange={set('date')} />}</Field>
          <Field label="Start" error={errors.start}>{(p) => <input {...p} className="in" type="time" value={v.start} onChange={set('start')} />}</Field>
          <Field label="Minutes" error={errors.durationMin}>{(p) => <input {...p} className="in" type="number" min="10" max="720" step="5" value={v.durationMin} onChange={set('durationMin')} />}</Field>
          <Field label="Theatre fee (optional)">{(p) => <input {...p} className="in" type="number" min="0" value={v.fee} onChange={set('fee')} />}</Field>
        </div>
        {errors.form && <div className="banner err" role="alert">{errors.form}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn pri">Book</button>
        </div>
      </form>
    </Dialog>
  );
}

function BookingPanel({ b, checklist, onClose }) {
  const ui = useUi();
  const { user } = useAuth();
  const edit = user?.permissions?.includes('ot.edit');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const act = async (fn, msg) => {
    try {
      await fn();
      setErr('');
      ui.bump();
      if (msg) ui.toast(msg);
    } catch (e) {
      setErr(Object.values(e.fields ?? {})[0] || e.message);
    }
  };
  return (
    <div className="pad stack">
      <div className="row">
        <h2 style={{ fontSize: 20 }} className="grow">{b.procedure}</h2>
        <Pill tone={OT_STATUS[b.status][1]}>{OT_STATUS[b.status][0]}</Pill>
      </div>
      <dl className="kv">
        <dt>Patient</dt><dd>{b.patient && <Link to={`/patients/${b.patient.id}`}>{b.patient.name}</Link>} · {b.patient?.mrNumber} · {b.patient && ageSex(b.patient)}</dd>
        <dt>Alerts</dt><dd>{b.patient && <Alerts patient={b.patient} />}</dd>
        <dt>When</dt><dd>{fmtDay(b.date)} · {b.start} · {b.durationMin} min · {b.theatre}</dd>
        <dt>Team</dt><dd>{b.surgeon?.name ?? '—'}{b.anaesthetist ? ` · anaesthetist ${b.anaesthetist}` : ''} · {b.anaesthesia} anaesthesia</dd>
        {b.fee > 0 && (<><dt>Theatre fee</dt><dd>{pkr(b.fee)}{b.admissionId ? ' · to the admission' : ' · billed when finished'}</dd></>)}
        {b.notes && (<><dt>Notes</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{b.notes}</dd></>)}
      </dl>
      <b style={{ color: 'var(--ink)' }}>Safety checklist</b>
      <div className="checklist">
        {Object.entries(checklist).map(([k, label]) => (
          <label key={k}>
            <input type="checkbox" checked={b.checklist[k]} disabled={!edit || b.status !== 'scheduled'} onChange={(e) => act(() => api.patch(`/ot/bookings/${b.id}/checklist`, { [k]: e.target.checked }))} /> {label}
          </label>
        ))}
      </div>
      {b.status === 'scheduled' && b.missing.length > 0 && <p className="meta" style={{ margin: 0 }}>Needed before starting: {b.missing.join(', ')}.</p>}
      {b.status === 'in_progress' && edit && (
        <Field label="Operation notes">{(p) => <textarea {...p} className="in" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Procedure, findings, complications, plan" />}</Field>
      )}
      {b.status === 'scheduled' && edit && (
        <Field label="Reason, if cancelling">{(p) => <input {...p} className="in" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      )}
      {err && <div className="banner err" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onClose}>Close</button>
        {edit && b.status === 'scheduled' && <button className="btn ghost danger" disabled={reason.trim().length < 3} onClick={() => act(() => api.post(`/ot/bookings/${b.id}/cancel`, { reason }), 'Booking cancelled')}>Cancel booking</button>}
        {edit && b.status === 'scheduled' && <button className="btn pri" disabled={b.missing.length > 0} onClick={() => act(() => api.post(`/ot/bookings/${b.id}/start`), 'Operation started')}>Start operation</button>}
        {edit && b.status === 'in_progress' && <button className="btn pri" onClick={() => act(() => api.post(`/ot/bookings/${b.id}/finish`, { notes }), 'Operation finished')}>Finish operation</button>}
      </div>
    </div>
  );
}

/* ============================ Emergency ============================ */
const TRIAGE_TONE = { 1: 'tri-1', 2: 'tri-2', 3: 'tri-3', 4: 'tri-4', 5: 'tri-5' };
const TRIAGE = { 1: 'Immediate', 2: 'Very urgent', 3: 'Urgent', 4: 'Standard', 5: 'Non-urgent' };

export function Emergency() {
  const ui = useUi();
  const { user } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const [tab, setTab] = useState('open');
  const { data, error, reload } = useAsync(() => api.get(`/ot/er?status=${tab}`), [tab, ui.version]);
  const [arrive, setArrive] = useState(false);
  const [open, setOpen] = useState(null);
  const items = data?.items ?? [];
  const current = open && items.find((v) => v.id === open);
  useEffect(() => {
    if (tab !== 'open') return undefined;
    const t = setInterval(() => ui.bump(), 60000); // the board refreshes itself every minute
    return () => clearInterval(t);
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Layout title="Emergency" sub="Patients in the emergency room, most urgent first.">
      <div className="stack">
        <div className="row">
          <div className="tabs" role="tablist">
            <button className="tab" role="tab" aria-selected={tab === 'open'} onClick={() => setTab('open')}>In the ER</button>
            <button className="tab" role="tab" aria-selected={tab === 'closed'} onClick={() => setTab('closed')}>Closed (7 days)</button>
          </div>
          <span className="grow" />
          {can('ot.create') && <button className="btn navy" onClick={() => setArrive(true)}><Icon d={ICONS.plus} size={16} /> New arrival</button>}
        </div>
        {tab === 'open' && (
          <div className="kpis">
            {[1, 2, 3].map((t) => <Kpi key={t} label={`Triage ${t} · ${TRIAGE[t]}`} value={items.filter((v) => v.triage === t).length} />)}
            <Kpi label="Waiting for a doctor" value={items.filter((v) => v.status === 'waiting').length} />
          </div>
        )}
        <ErrorBanner error={error} onRetry={reload} />
        <section className="card">
          <div className="list">
            {items.map((v) => (
              <button key={v.id} className="li click rowbtn" onClick={() => setOpen(v.id)}>
                <span className={`triage ${TRIAGE_TONE[v.triage]}`} title={TRIAGE[v.triage]}>{v.triage}</span>
                <span className="grow">
                  <b style={{ color: 'var(--ink)' }}>{v.name}</b> {!v.identified && <Pill tone="warn">Not registered</Pill>} <span className="meta">· {v.ref}</span>
                  <span className="meta" style={{ display: 'block' }}>{v.complaint} · arrived {relTime(v.arrivedAt)}{v.doctor ? ` · ${v.doctor.name}` : ' · no doctor yet'}</span>
                </span>
                {tab === 'closed' ? <Pill tone="muted">{v.disposition}</Pill> : <Pill tone={v.status === 'waiting' ? 'warn' : 'info'}>{v.status === 'waiting' ? 'Waiting' : 'In treatment'}</Pill>}
              </button>
            ))}
            {data && !items.length && <Empty title={tab === 'open' ? 'The emergency room is empty' : 'No closed visits this week'} />}
          </div>
        </section>
      </div>
      <ArrivalDialog open={arrive} onClose={() => setArrive(false)} />
      <Dialog open={Boolean(current)} onClose={() => setOpen(null)} label="Emergency visit" wide>
        {current && <ErPanel v={current} onClose={() => setOpen(null)} />}
      </Dialog>
    </Layout>
  );
}

const ER_VITALS = [['bpSys', 'BP sys'], ['bpDia', 'BP dia'], ['pulse', 'Pulse'], ['spo2', 'SpO₂ %'], ['tempC', 'Temp °C'], ['gcs', 'GCS']];
const cleanVitals = (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x != null).map(([k, x]) => [k, Number(x)]));

function ArrivalDialog({ open, onClose }) {
  const ui = useUi();
  const docs = useAsync(() => (open ? api.get('/doctors') : Promise.resolve(null)), [open]);
  const [patient, setPatient] = useState(null);
  const [unknown, setUnknown] = useState(false);
  const [v, setV] = useState({ unknownName: '', triage: '', complaint: '', doctorId: '' });
  const [vit, setVit] = useState({});
  const [errors, setErrors] = useState({});
  useEffect(() => {
    if (open) (setPatient(null), setUnknown(false), setV({ unknownName: '', triage: '', complaint: '', doctorId: '' }), setVit({}), setErrors({}));
  }, [open]);
  const save = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/ot/er', { patientId: unknown ? undefined : patient?.id, unknownName: unknown ? v.unknownName : undefined, triage: Number(v.triage), complaint: v.complaint, doctorId: v.doctorId || undefined, vitals: cleanVitals(vit) });
      ui.bump();
      ui.toast(`${r.name} added to the ER board`);
      onClose();
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
    }
  };
  return (
    <Dialog open={open} onClose={onClose} label="New emergency arrival" wide>
      <form className="pad stack" onSubmit={save} noValidate>
        <h2 style={{ fontSize: 20 }}>New arrival</h2>
        {unknown ? (
          <Field label="Description" error={errors.patientId || errors.unknownName}>{(p) => <input {...p} className="in" value={v.unknownName} onChange={(e) => setV({ ...v, unknownName: e.target.value })} placeholder="e.g. Unknown male, about 40" />}</Field>
        ) : (
          <PatientPicker value={patient} onChange={setPatient} error={errors.patientId} />
        )}
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={unknown} onChange={(e) => setUnknown(e.target.checked)} /> Not known yet (register later)</label>
        <fieldset className="s-fs" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, color: 'var(--ink)', marginBottom: 8 }}>Triage</legend>
          <div className="chips">
            {[1, 2, 3, 4, 5].map((t) => (
              <button type="button" key={t} className="chip" aria-pressed={Number(v.triage) === t} onClick={() => setV({ ...v, triage: t })}>
                <span className={`triage ${TRIAGE_TONE[t]}`}>{t}</span> {TRIAGE[t]}
              </button>
            ))}
          </div>
          {errors.triage && <span className="err">{errors.triage}</span>}
        </fieldset>
        <Field label="Main complaint" error={errors.complaint}>{(p) => <input {...p} className="in" value={v.complaint} onChange={(e) => setV({ ...v, complaint: e.target.value })} placeholder="e.g. Chest pain for 1 hour" />}</Field>
        <div className="vitals" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))' }}>
          {ER_VITALS.map(([k, l]) => <Field key={k} label={l}>{(p) => <input {...p} className="in" type="number" step="any" value={vit[k] ?? ''} onChange={(e) => setVit({ ...vit, [k]: e.target.value })} />}</Field>)}
        </div>
        <Field label="Doctor (optional)">{(p) => <select {...p} className="in" value={v.doctorId} onChange={(e) => setV({ ...v, doctorId: e.target.value })}><option value="">Not yet</option>{(docs.data ?? []).filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</Field>
        {errors.form && <div className="banner err" role="alert">{errors.form}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn pri" disabled={!v.triage}>Add to board</button>
        </div>
      </form>
    </Dialog>
  );
}

function ErPanel({ v, onClose }) {
  const ui = useUi();
  const { user } = useAuth();
  const edit = user?.permissions?.includes('ot.edit') && v.status !== 'closed';
  const docs = useAsync(() => api.get('/doctors'), []);
  const [note, setNote] = useState('');
  const [who, setWho] = useState(null);
  const [close, setClose] = useState({ disposition: 'Discharged', fee: '' });
  const [err, setErr] = useState('');
  const act = async (fn, msg, after) => {
    try {
      await fn();
      setErr('');
      ui.bump();
      if (msg) ui.toast(msg);
      after?.();
    } catch (e) {
      setErr(Object.values(e.fields ?? {})[0] || e.message);
    }
  };
  return (
    <div className="pad stack">
      <div className="row">
        <span className={`triage ${TRIAGE_TONE[v.triage]}`}>{v.triage}</span>
        <h2 style={{ fontSize: 20 }} className="grow">{v.name} <span className="meta">· {v.ref}</span></h2>
        {v.patient && <Link to={`/patients/${v.patient.id}`} className="btn sm">Patient record</Link>}
      </div>
      <dl className="kv">
        <dt>Complaint</dt><dd>{v.complaint}</dd>
        <dt>Arrived</dt><dd>{fmtDateTime(v.arrivedAt)}</dd>
        {v.patient && (<><dt>Alerts</dt><dd><Alerts patient={v.patient} /></dd></>)}
        <dt>Vitals</dt><dd>{ER_VITALS.filter(([k]) => v.vitals?.[k] != null).map(([k, l]) => `${l} ${v.vitals[k]}`).join(' · ') || '—'}</dd>
        {v.disposition && (<><dt>Outcome</dt><dd>{v.disposition}{v.fee ? ` · ${pkr(v.fee)} billed` : ''}</dd></>)}
      </dl>
      {edit && (
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Field label="Triage">{(p) => <select {...p} className="in" value={v.triage} onChange={(e) => act(() => api.patch(`/ot/er/${v.id}`, { triage: Number(e.target.value) }), 'Triage changed')}>{[1, 2, 3, 4, 5].map((t) => <option key={t} value={t}>{t} · {TRIAGE[t]}</option>)}</select>}</Field>
          <Field label="Doctor" className="grow">{(p) => <select {...p} className="in" value={v.doctor?.id ?? ''} onChange={(e) => e.target.value && act(() => api.patch(`/ot/er/${v.id}`, { doctorId: e.target.value }), 'Doctor assigned')}><option value="">Not yet</option>{(docs.data ?? []).filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</Field>
        </div>
      )}
      {edit && !v.identified && (
        <div className="stack" style={{ gap: 8 }}>
          <b style={{ color: 'var(--ink)' }}>Identify the patient</b>
          <PatientPicker value={who} onChange={setWho} />
          <button className="btn sm" style={{ alignSelf: 'flex-start' }} disabled={!who} onClick={() => act(() => api.patch(`/ot/er/${v.id}`, { patientId: who.id }), 'Patient identified')}>Link to this patient</button>
        </div>
      )}
      <b style={{ color: 'var(--ink)' }}>Notes</b>
      <div className="list timeline">
        {v.notes.map((n, i) => <div key={i} className="li"><span className="grow"><b style={{ color: 'var(--ink)' }}>{n.byName}</b> <span className="meta">{fmtDateTime(n.at)}</span><span style={{ display: 'block' }}>{n.text}</span></span></div>)}
        {!v.notes.length && <p className="meta" style={{ margin: 0 }}>No notes yet.</p>}
      </div>
      {edit && (
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Field label="Add a note" className="grow">{(p) => <input {...p} className="in" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Assessment, treatment given…" />}</Field>
          <button className="btn" disabled={note.trim().length < 2} onClick={() => act(() => api.post(`/ot/er/${v.id}/notes`, { text: note }), 'Note added', () => setNote(''))}>Add</button>
        </div>
      )}
      {edit && (
        <section className="card pad stack" style={{ gap: 10 }}>
          <b style={{ color: 'var(--ink)' }}>Close the visit</b>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <Field label="Outcome">{(p) => <select {...p} className="in" value={close.disposition} onChange={(e) => setClose({ ...close, disposition: e.target.value })}>{['Discharged', 'Admitted', 'Referred', 'LAMA', 'Expired'].map((d) => <option key={d} value={d}>{d === 'LAMA' ? 'Left against medical advice' : d}</option>)}</select>}</Field>
            <Field label="Emergency fee (optional)">{(p) => <input {...p} className="in" type="number" min="0" value={close.fee} onChange={(e) => setClose({ ...close, fee: e.target.value })} />}</Field>
            <button className="btn pri" onClick={() => act(() => api.post(`/ot/er/${v.id}/close`, { disposition: close.disposition, fee: Number(close.fee || 0) }), 'Visit closed', onClose)}>Close visit</button>
          </div>
          {close.disposition === 'Admitted' && <p className="meta" style={{ margin: 0 }}>Then give the patient a bed under Wards &amp; admissions.</p>}
        </section>
      )}
      {err && <div className="banner err" role="alert">{err}</div>}
    </div>
  );
}
