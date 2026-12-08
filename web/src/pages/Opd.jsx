import { useEffect, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { useRouter, Link } from '../lib/router.jsx';
import { ageSex } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { StatusPill, Empty, ErrorBanner, Field, Kpi, Alerts, Icon, ICONS, Dialog } from '../components/ui.jsx';
import { runAction } from '../features/actions.js';
import { WalkinDialog } from '../features/Walkin.jsx';

/** Re-reads every `ms` while the tab is visible, so the queue stays current on every desk. */
function useTicker(ms) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && setN((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return n;
}

const GROUPS = [
  ['consult', 'With the doctor'],
  ['arrived', 'Waiting'],
  ['conf', 'Booked, not arrived yet'],
  ['done', 'Seen today'],
  ['noshow', 'Did not come'],
];

/** Today's OPD: tokens per doctor, check-in, vitals, and the doctor's "next patient". */
export function Opd() {
  const ui = useUi();
  const { user } = useAuth();
  const { navigate } = useRouter();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const [doctor, setDoctor] = useState('all');
  const tick = useTicker(20000);
  const { data, error, reload } = useAsync(() => api.get(`/opd/queue${qs({ doctor })}`), [doctor, ui.version, tick]);
  const [walkin, setWalkin] = useState(false);
  const [vitalsFor, setVitalsFor] = useState(null);
  const isDoctor = Boolean(data?.mine);
  const consultOk = can('emr.view');

  const next = async () => {
    try {
      const a = await api.post('/opd/next', {});
      ui.bump();
      navigate(`/consult/${a.id}`);
    } catch (e) {
      ui.toast(e.message);
    }
  };
  const current = data?.items.find((a) => a.status === 'consult');

  return (
    <Layout title={isDoctor ? 'My queue' : 'OPD queue'} sub={isDoctor ? 'Your patients today, in token order.' : 'Today’s patients by doctor: check in, give tokens and see who is waiting.'}>
      <div className="stack">
        <div className="row">
          {!isDoctor && (
            <Field label="Doctor">
              {(p) => (
                <select {...p} className="in" value={doctor} onChange={(e) => setDoctor(e.target.value)}>
                  <option value="all">All doctors</option>
                  {data?.doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                      {d.onLeave ? ' (on leave)' : ''}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          <span className="row grow" style={{ alignSelf: 'flex-end', justifyContent: 'flex-end' }}>
            <Link to="/opd/display" className="btn ghost">
              <Icon d={ICONS.tv} size={16} /> Waiting-room screen
            </Link>
            {can('appointments.create') && (
              <button className="btn navy" onClick={() => setWalkin(true)}>
                <Icon d={ICONS.plus} size={16} /> Add walk-in
              </button>
            )}
            {isDoctor && can('emr.create') && (
              <button className="btn pri" onClick={current ? () => navigate(`/consult/${current.id}`) : next} disabled={!current && !data?.counts.waiting}>
                {current ? `Continue token ${current.token}` : 'Call next patient'}
              </button>
            )}
          </span>
        </div>
        {data && (
          <div className="kpis">
            <Kpi label="Waiting" value={data.counts.waiting} sub="Checked in, not seen yet" />
            <Kpi label="With the doctor" value={data.counts.inConsultation} />
            <Kpi label="Booked, not arrived" value={data.counts.booked} />
            <Kpi label="Seen today" value={data.counts.done} sub={data.counts.noshow ? `${data.counts.noshow} did not come` : undefined} />
          </div>
        )}
        <ErrorBanner error={error} onRetry={reload} />
        <section className="card">
          {data && !data.items.length && (
            <Empty title="No patients today yet">{can('appointments.create') ? 'Add a walk-in, or check in patients as they arrive for their bookings.' : 'Patients appear here when the desk checks them in.'}</Empty>
          )}
          {!data && !error && <div className="skeleton" style={{ margin: 16 }} />}
          {GROUPS.map(([status, label]) => {
            const rows = data?.items.filter((a) => a.status === status) ?? [];
            if (!rows.length) return null;
            return (
              <div key={status} role="group" aria-label={label}>
                <div className="qgroup">
                  {label} · {rows.length}
                </div>
                {rows.map((a) => (
                  <div key={a.id} className={`qrow ${a.status === 'consult' ? 'cur' : ''}`}>
                    <span className={`token ${a.status === 'consult' ? 'on' : ''}`} aria-label={a.token ? `Token ${a.token}` : `Booked ${a.time}`}>
                      {a.token ?? <small style={{ fontSize: 12, fontWeight: 600 }}>{a.time}</small>}
                    </span>
                    <div>
                      <button className="linkish" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => navigate(`/patients/${a.patient.id}`)}>
                        <b style={{ color: 'var(--ink)' }}>{a.patient.name}</b>
                      </button>{' '}
                      <span className="meta">
                        {a.patient.mrNumber} · {ageSex(a.patient)}
                      </span>
                      <div>
                        <Alerts patient={a.patient} compact />
                      </div>
                    </div>
                    <div className="qdoc meta">
                      {!isDoctor && <div style={{ color: 'var(--ink)' }}>{a.doctor.name}</div>}
                      {a.treatment.name}
                      {a.walkIn ? ' · walk-in' : ` · booked ${a.time}`}
                    </div>
                    <StatusPill status={a.status} />
                    <div className="row qact" style={{ gap: 6 }}>
                      {a.status === 'conf' && can('appointments.edit') && (
                        <button className="btn sm" onClick={() => runAction(ui, a, 'arrive')}>
                          Check in
                        </button>
                      )}
                      {a.status === 'conf' && can('appointments.edit') && (
                        <button className="btn sm ghost" onClick={() => runAction(ui, a, 'noshow')}>
                          No-show
                        </button>
                      )}
                      {['arrived', 'consult'].includes(a.status) && can('emr.edit') && !can('emr.create') && (
                        <button className="btn sm" onClick={() => setVitalsFor(a)}>
                          Vitals
                        </button>
                      )}
                      {['arrived', 'consult', 'done'].includes(a.status) && consultOk && (can('emr.create') || a.status === 'done') && (
                        <button className={`btn sm ${a.status === 'consult' ? 'pri' : ''}`} onClick={() => navigate(`/consult/${a.id}`)}>
                          {a.status === 'done' ? 'View notes' : a.status === 'consult' ? 'Continue' : 'Start'}
                        </button>
                      )}
                      {!consultOk && (
                        <button className="btn sm ghost" onClick={() => ui.openAppointment(a.id)}>
                          Details
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
        </section>
        <p className="meta">The queue refreshes every 20 seconds.</p>
      </div>
      <WalkinDialog open={walkin} onClose={() => setWalkin(false)} doctorId={doctor !== 'all' ? doctor : undefined} />
      <VitalsDialog appt={vitalsFor} onClose={() => setVitalsFor(null)} />
    </Layout>
  );
}

export const VITAL_FIELDS = [
  ['bpSys', 'BP systolic', 'mmHg'],
  ['bpDia', 'BP diastolic', 'mmHg'],
  ['pulse', 'Pulse', '/min'],
  ['tempC', 'Temperature', '°C'],
  ['spo2', 'SpO₂', '%'],
  ['weightKg', 'Weight', 'kg'],
  ['heightCm', 'Height', 'cm'],
  ['sugarMgDl', 'Blood sugar', 'mg/dL'],
];
export const bmi = (v) => (Number(v.weightKg) > 0 && Number(v.heightCm) > 0 ? Math.round((v.weightKg / (v.heightCm / 100) ** 2) * 10) / 10 : null);

/** Vitals form, shared by the nurse dialog and the consultation screen. */
export function VitalsFields({ value, onChange, errors = {}, disabled }) {
  const b = bmi(value);
  return (
    <>
      <div className="vitals">
        {VITAL_FIELDS.map(([k, label, unit]) => (
          <Field key={k} label={`${label} (${unit})`} error={errors[`vitals.${k}`]}>
            {(p) => <input {...p} className="in" type="number" inputMode="decimal" step="any" disabled={disabled} value={value[k] ?? ''} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />}
          </Field>
        ))}
      </div>
      <div className="row">
        <Field label="Sugar taken">
          {(p) => (
            <select {...p} className="in" disabled={disabled} value={value.sugarType ?? ''} onChange={(e) => onChange({ ...value, sugarType: e.target.value })}>
              {['', 'Random', 'Fasting', '2 hr after meal'].map((x) => (
                <option key={x} value={x}>
                  {x || 'Not stated'}
                </option>
              ))}
            </select>
          )}
        </Field>
        <span className="bmi" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}>
          {b ? `BMI ${b}${b < 18.5 ? ' · underweight' : b >= 30 ? ' · obese' : b >= 25 ? ' · overweight' : ''}` : 'BMI shows when weight and height are in'}
        </span>
      </div>
    </>
  );
}

function VitalsDialog({ appt, onClose }) {
  const ui = useUi();
  const [v, setV] = useState({});
  const [errors, setErrors] = useState({});
  useEffect(() => {
    setErrors({});
    if (!appt) return;
    setV({});
    api.get(`/emr/visit/${appt.id}`).then((r) => setV(Object.fromEntries(Object.entries(r.encounter?.vitals ?? {}).filter(([k, x]) => k !== 'bmi' && x != null))), () => {});
  }, [appt]);
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.put(`/emr/visit/${appt.id}/vitals`, { vitals: v });
      ui.bump();
      ui.toast(`Vitals saved · ${appt.patient.name}`);
      onClose();
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
    }
  };
  return (
    <Dialog open={Boolean(appt)} onClose={onClose} label="Record vitals">
      {appt && (
        <form className="pad stack" onSubmit={save} noValidate>
          <h2 style={{ fontSize: 20 }}>
            Vitals · token {appt.token} · {appt.patient.name}
          </h2>
          <Alerts patient={appt.patient} compact />
          <VitalsFields value={v} onChange={setV} errors={errors} />
          {errors.form && (
            <div className="banner err" role="alert">
              {errors.form}
            </div>
          )}
          <div className="row">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn pri">Save vitals</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** Full-screen board for a TV in the waiting area: token numbers and first names only. */
export function WaitingScreen() {
  const tick = useTicker(10000);
  const { data, error } = useAsync(() => api.get('/opd/display'), [tick]);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="board">
      <header>
        <h1>{data?.clinic ?? 'Waiting room'}</h1>
        <span className="clock">{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
      </header>
      {error && <p style={{ color: '#FDA4AF' }}>Can’t refresh the queue right now. Retrying…</p>}
      <div className="boardgrid" aria-live="polite">
        {data?.board.map((d) => (
          <section key={d.id} className="bcard">
            <div>
              <h2>{d.name}</h2>
              <small>{d.department}</small>
            </div>
            {d.now ? (
              <div className="bnow">
                <b>{d.now.token}</b>
                <span>
                  Please come in
                  <br />
                  {d.now.name}
                </span>
              </div>
            ) : (
              <div className="bnow" style={{ background: 'rgb(255 255 255/.1)', color: '#fff' }}>
                <span>Next patient will be called shortly</span>
              </div>
            )}
            {d.next.length > 0 && (
              <>
                <small>Next</small>
                <div className="bnext">
                  {d.next.map((n) => (
                    <span key={n.token}>
                      <b>{n.token}</b> {n.name}
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>
        ))}
      </div>
      {data && !data.board.length && <p style={{ fontSize: 24, color: '#CBD5E1' }}>No one is waiting right now.</p>}
      <Link to="/opd" className="btn ghost" style={{ alignSelf: 'flex-start', marginTop: 'auto', color: '#94A3B8' }}>
        Back to the queue
      </Link>
    </div>
  );
}
