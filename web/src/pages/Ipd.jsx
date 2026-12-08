import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { useRouter, Link } from '../lib/router.jsx';
import { fmtDateTime, fmtDay, pkr, ageSex } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner, Field, Dialog, Pill, Kpi, Alerts, Icon, ICONS } from '../components/ui.jsx';
import { PatientPicker } from '../features/PatientForm.jsx';
import { PrintDoc, usePrint } from '../features/Print.jsx';
import { LabOrderDialog, LabPill } from './Lab.jsx';
import { RadiologyOrderDialog } from './Radiology.jsx';
import { METHODS } from './Billing.jsx';

const BED_STATUS = { available: 'Free', occupied: 'Occupied', cleaning: 'Cleaning', maintenance: 'Out of use' };

/** Wards and admissions: bed board, admitted patients, discharges, ward set-up. */
export function Ipd() {
  const ui = useUi();
  const { user } = useAuth();
  const { navigate } = useRouter();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const { data, error, reload } = useAsync(() => api.get('/ipd/wards'), [ui.version]);
  const [tab, setTab] = useState('beds');
  const [admitBed, setAdmitBed] = useState(null);
  const setBed = async (b, status) => {
    try {
      await api.patch(`/ipd/beds/${b.id}`, { status });
      ui.bump();
    } catch (e) {
      ui.toast(e.message);
    }
  };
  return (
    <Layout title="Wards & admissions" sub="Beds, admitted patients and discharges.">
      <div className="stack">
        <div className="kpis">
          <Kpi label="Occupancy" value={`${data?.occupancy ?? 0}%`} sub={`${data?.occupied ?? 0} of ${data?.total ?? 0} beds`} />
          <Kpi label="Free beds" value={data?.available ?? '—'} />
          <Kpi label="Being cleaned" value={data ? data.wards.flatMap((w) => w.beds).filter((b) => b.status === 'cleaning').length : '—'} />
          <Kpi label="Wards" value={data?.wards.length ?? '—'} />
        </div>
        <div className="tabs" role="tablist" style={{ alignSelf: 'flex-start' }}>
          {[['beds', 'Bed board'], ['admitted', 'Admitted'], ['discharged', 'Discharged'], ...(can('ipd.edit') ? [['setup', 'Wards & beds']] : [])].map(([k, l]) => (
            <button key={k} className="tab" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </div>
        <ErrorBanner error={error} onRetry={reload} />
        {tab === 'beds' &&
          (data?.wards.length ? (
            data.wards.map((w) => (
              <section key={w.id} className="card pad stack" style={{ gap: 12 }}>
                <div className="row">
                  <h2 style={{ fontSize: 16 }} className="grow">
                    {w.name} <span className="meta">· {w.kind} · {pkr(w.dailyRate)} a day</span>
                  </h2>
                  <span className="meta">
                    {w.occupied} of {w.total} occupied
                  </span>
                </div>
                <div className="bedgrid">
                  {w.beds.map((b) => (
                    <button
                      key={b.id}
                      className={`bed ${b.status}`}
                      onClick={() => (b.admission ? navigate(`/ipd/${b.admission.id}`) : b.status === 'available' && can('ipd.create') ? setAdmitBed({ ...b, ward: w.name }) : b.status !== 'available' && can('ipd.edit') ? setBed(b, 'available') : null)}
                      title={b.status === 'cleaning' || b.status === 'maintenance' ? 'Mark as free' : undefined}
                    >
                      <b>{b.number}</b>
                      <span className="meta">{BED_STATUS[b.status]}</span>
                      {b.admission ? (
                        <>
                          <span style={{ color: 'var(--ink)', fontWeight: 600, fontSize: 13 }}>{b.admission.patient}</span>
                          <span className="meta">since {fmtDay(b.admission.since.slice(0, 10))}</span>
                        </>
                      ) : b.status === 'available' ? (
                        can('ipd.create') && <span className="meta">Admit here</span>
                      ) : (
                        can('ipd.edit') && <span className="meta">Tap when ready</span>
                      )}
                    </button>
                  ))}
                </div>
              </section>
            ))
          ) : (
            data && <section className="card"><Empty title="No wards yet">{can('ipd.edit') ? 'Add wards and beds under “Wards & beds”.' : 'An admin sets up wards and beds.'}</Empty></section>
          ))}
        {(tab === 'admitted' || tab === 'discharged') && <AdmissionList status={tab} />}
        {tab === 'setup' && <WardSetup wards={data?.wards ?? []} />}
      </div>
      <AdmitDialog bed={admitBed} onClose={(a) => (setAdmitBed(null), a && navigate(`/ipd/${a.id}`))} />
    </Layout>
  );
}

function AdmissionList({ status }) {
  const ui = useUi();
  const { navigate } = useRouter();
  const { data, error, reload } = useAsync(() => api.get(`/ipd/admissions?status=${status}`), [status, ui.version]);
  return (
    <section className="card">
      <ErrorBanner error={error} onRetry={reload} />
      <div className="scroll">
        <table className="stackt">
          <thead>
            <tr><th>Ref</th><th>Patient</th><th>Bed</th><th>Admitted</th><th>Doctor</th><th>{status === 'admitted' ? 'Reason' : 'Discharged'}</th></tr>
          </thead>
          <tbody>
            {data?.map((a) => (
              <tr key={a.id} className="click" tabIndex={0} onClick={() => navigate(`/ipd/${a.id}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/ipd/${a.id}`)}>
                <td data-l="Ref"><span className="code">{a.ref}</span></td>
                <td data-l="Patient"><b>{a.patient.name}</b><div className="meta">{a.patient.mrNumber} · {ageSex(a.patient)}</div><Alerts patient={a.patient} compact /></td>
                <td data-l="Bed">{a.bed}</td>
                <td data-l="Admitted" className="nw">{fmtDateTime(a.admittedAt)}</td>
                <td data-l="Doctor">{a.doctor?.name ?? '—'}</td>
                <td data-l={status === 'admitted' ? 'Reason' : 'Discharged'}>{status === 'admitted' ? a.reason : fmtDateTime(a.dischargedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.length && <Empty title={status === 'admitted' ? 'No one is admitted' : 'No discharges yet'} />}
      </div>
    </section>
  );
}

function AdmitDialog({ bed, onClose }) {
  const ui = useUi();
  const docs = useAsync(() => (bed ? api.get('/doctors') : Promise.resolve(null)), [bed?.id]);
  const [patient, setPatient] = useState(null);
  const [v, setV] = useState({ doctorId: '', reason: '', diagnosis: '', deposit: '', method: 'Cash' });
  const [errors, setErrors] = useState({});
  useEffect(() => {
    if (bed) (setPatient(null), setV({ doctorId: '', reason: '', diagnosis: '', deposit: '', method: 'Cash' }), setErrors({}));
  }, [bed]);
  const save = async (e) => {
    e.preventDefault();
    if (!patient) return setErrors({ patient: 'Find the patient first' });
    try {
      const a = await api.post('/ipd/admissions', { patientId: patient.id, bedId: bed.id, doctorId: v.doctorId || undefined, reason: v.reason, diagnosis: v.diagnosis || undefined, deposit: Number(v.deposit) > 0 ? { amount: Number(v.deposit), method: v.method } : undefined });
      ui.bump();
      ui.toast(`${a.patient.name} admitted to ${a.bed}`);
      onClose(a);
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
    }
  };
  return (
    <Dialog open={Boolean(bed)} onClose={() => onClose()} label="Admit patient">
      {bed && (
        <form className="pad stack" onSubmit={save} noValidate>
          <h2 style={{ fontSize: 20 }}>Admit to {bed.ward} · {bed.number}</h2>
          <PatientPicker value={patient} onChange={setPatient} error={errors.patient} />
          <Field label="Doctor in charge">
            {(p) => (
              <select {...p} className="in" value={v.doctorId} onChange={(e) => setV({ ...v, doctorId: e.target.value })}>
                <option value="">Choose</option>
                {(docs.data ?? []).filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            )}
          </Field>
          <Field label="Reason for admission" error={errors.reason}>{(p) => <input {...p} className="in" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} placeholder="e.g. Dengue fever with low platelets" />}</Field>
          <Field label="Working diagnosis (optional)">{(p) => <input {...p} className="in" value={v.diagnosis} onChange={(e) => setV({ ...v, diagnosis: e.target.value })} />}</Field>
          <div className="row">
            <Field label="Advance deposit (optional)" className="grow">{(p) => <input {...p} className="in" type="number" min="0" value={v.deposit} onChange={(e) => setV({ ...v, deposit: e.target.value })} />}</Field>
            <Field label="Paid by">{(p) => <select {...p} className="in" value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}>{METHODS.filter((m) => !['Advance deposit', 'Panel / insurance'].includes(m)).map((m) => <option key={m}>{m}</option>)}</select>}</Field>
          </div>
          {errors.form && <div className="banner err" role="alert">{errors.form}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => onClose()}>Cancel</button>
            <button className="btn pri">Admit</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function WardSetup({ wards }) {
  const ui = useUi();
  const [v, setV] = useState({ name: '', kind: 'General', dailyRate: '', beds: 6, prefix: '' });
  const [err, setErr] = useState('');
  const add = async () => {
    try {
      await api.post('/ipd/wards', { ...v, dailyRate: Number(v.dailyRate || 0), beds: Number(v.beds || 0), prefix: v.prefix || undefined });
      ui.bump();
      ui.toast('Ward added');
      setV({ name: '', kind: 'General', dailyRate: '', beds: 6, prefix: '' });
      setErr('');
    } catch (e) {
      setErr(Object.values(e.fields ?? {})[0] || e.message);
    }
  };
  const rate = async (w) => {
    const val = prompt(`Daily rate for ${w.name}`, w.dailyRate); // eslint-disable-line no-alert
    if (val === null) return;
    await api.patch(`/ipd/wards/${w.id}`, { dailyRate: Number(val) });
    ui.bump();
  };
  const bed = async (w) => {
    try {
      await api.post(`/ipd/wards/${w.id}/beds`, { number: `${w.beds[0]?.number.replace(/\d+$/, '') ?? ''}${w.total + 1}` });
      ui.bump();
    } catch (e) {
      ui.toast(e.message);
    }
  };
  return (
    <div className="grid2">
      <section className="card">
        <div className="list">
          {wards.map((w) => (
            <div key={w.id} className="li">
              <span className="grow"><b style={{ color: 'var(--ink)' }}>{w.name}</b><span className="meta" style={{ display: 'block' }}>{w.kind} · {w.total} beds · {pkr(w.dailyRate)} a day</span></span>
              <button className="btn sm ghost" onClick={() => bed(w)}>Add bed</button>
              <button className="btn sm ghost" onClick={() => rate(w)}>Change rate</button>
            </div>
          ))}
          {!wards.length && <Empty title="No wards yet" />}
        </div>
      </section>
      <section className="card pad stack">
        <h2 style={{ fontSize: 18 }}>Add a ward</h2>
        <Field label="Name">{(p) => <input {...p} className="in" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Female general" />}</Field>
        <Field label="Type">{(p) => <select {...p} className="in" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>{['General', 'Semi-private', 'Private', 'ICU', 'Nursery', 'Emergency'].map((k) => <option key={k}>{k}</option>)}</select>}</Field>
        <div className="row">
          <Field label="Daily rate">{(p) => <input {...p} className="in" type="number" min="0" value={v.dailyRate} onChange={(e) => setV({ ...v, dailyRate: e.target.value })} />}</Field>
          <Field label="Beds">{(p) => <input {...p} className="in" type="number" min="0" max="100" value={v.beds} onChange={(e) => setV({ ...v, beds: e.target.value })} />}</Field>
          <Field label="Bed label prefix">{(p) => <input {...p} className="in" value={v.prefix} onChange={(e) => setV({ ...v, prefix: e.target.value })} placeholder="F" style={{ width: 80 }} />}</Field>
        </div>
        {err && <div className="banner err">{err}</div>}
        <button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={add}>Add ward</button>
      </section>
    </div>
  );
}

const VITALS = [['bpSys', 'BP sys'], ['bpDia', 'BP dia'], ['pulse', 'Pulse'], ['tempC', 'Temp °C'], ['spo2', 'SpO₂ %'], ['rr', 'Resp. rate'], ['sugarMgDl', 'Sugar'], ['intakeMl', 'In (ml)'], ['outputMl', 'Out (ml)']];

/** One admission: chart, notes, medicines and doses, charges, transfer and discharge. */
export function AdmissionPage({ params: [id] }) {
  const ui = useUi();
  const { user, brand } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const isDoctor = ['doctor', 'clinic_admin'].includes(user?.role);
  const { data: a, error, reload } = useAsync(() => api.get(`/ipd/admissions/${id}`), [id, ui.version]);
  const wards = useAsync(() => api.get('/ipd/wards'), [ui.version]);
  const [tab, setTab] = useState('chart');
  const [vit, setVit] = useState({});
  const [note, setNote] = useState({ kind: isDoctor ? 'doctor' : 'nursing', text: '' });
  const [med, setMed] = useState({ drug: '', dose: '', route: 'Oral', frequency: '' });
  const [charge, setCharge] = useState({ kind: 'procedure', description: '', amount: '' });
  const [dis, setDis] = useState(null);
  const [transfer, setTransfer] = useState(false);
  const [lab, setLab] = useState(false);
  const [imaging, setImaging] = useState(false);
  const [held, setHeld] = useState(null);
  const [err, setErr] = useState('');
  const [printing, print] = usePrint();
  if (error) return <Layout title="Admission"><ErrorBanner error={error} onRetry={reload} /></Layout>;
  if (!a) return <Layout title="Admission"><div className="skeleton" /></Layout>;
  const live = a.status === 'admitted';
  const post = async (path, body, msg, reset) => {
    try {
      await api.post(`/ipd/admissions/${a.id}/${path}`, body);
      ui.bump();
      if (msg) ui.toast(msg);
      reset?.();
      setErr('');
    } catch (e) {
      setErr(Object.values(e.fields ?? {})[0] || e.message);
    }
  };
  const days = Math.max(1, Math.ceil((Date.now() - new Date(a.admittedAt)) / 86400000));
  const freeBeds = (wards.data?.wards ?? []).flatMap((w) => w.beds.filter((b) => b.status === 'available').map((b) => ({ ...b, label: `${w.name} · ${b.number} (${pkr(w.dailyRate)}/day)` })));
  const tabs = [['chart', 'Vitals chart'], ['notes', `Notes (${a.notes.length})`], ['meds', 'Medicines'], ['charges', `Charges (${a.charges.length})`], ['discharge', live ? 'Discharge' : 'Discharge summary']];
  return (
    <Layout title={`${a.patient.name} · ${a.bed}`} sub={`${a.ref} · admitted ${fmtDateTime(a.admittedAt)}${live ? ` · day ${days}` : ` · discharged ${fmtDateTime(a.dischargedAt)}`}`}>
      <div className="stack">
        <div className="row">
          <Link to="/ipd" className="btn sm ghost" style={{ paddingLeft: 4 }}><Icon d={ICONS.back} size={16} /> Wards</Link>
          <Pill tone={live ? 'strong' : 'muted'}>{live ? 'Admitted' : 'Discharged'}</Pill>
          <span className="grow" />
          {live && can('lab.create') && brand?.modules?.lab !== false && <button className="btn" onClick={() => setLab(true)}><Icon d={ICONS.lab} size={16} /> Order lab tests</button>}
          {live && can('radiology.create') && brand?.modules?.radiology && <button className="btn" onClick={() => setImaging(true)}><Icon d={ICONS.radiology} size={16} /> Order imaging</button>}
          {live && can('ipd.edit') && <button className="btn" onClick={() => setTransfer(true)}>Transfer bed</button>}
          {!live && <button className="btn" onClick={print}><Icon d={ICONS.print} size={16} /> Print discharge summary</button>}
          {a.invoiceId && can('billing.view') && <Link to={`/billing/${a.invoiceId}`} className="btn">Final bill</Link>}
        </div>
        <section className="card pad">
          <div className="grid2" style={{ gap: 24 }}>
            <dl className="kv">
              <dt>Patient</dt><dd><Link to={`/patients/${a.patient.id}`}>{a.patient.name}</Link> · {a.patient.mrNumber} · {ageSex(a.patient)}{a.patient.bloodGroup ? ` · ${a.patient.bloodGroup}` : ''}</dd>
              <dt>Alerts</dt><dd><Alerts patient={a.patient} /></dd>
              <dt>Doctor</dt><dd>{a.doctor?.name ?? '—'}</dd>
              <dt>Reason</dt><dd>{a.reason}</dd>
              {a.diagnosis && (<><dt>Diagnosis</dt><dd>{a.diagnosis}</dd></>)}
            </dl>
            <div>
              <div className="sumrow"><span>Charged so far</span><span>{pkr(a.totals.charged)}</span></div>
              {live && <div className="sumrow"><span>Room in this bed so far</span><span>{pkr(a.totals.roomNow)}</span></div>}
              <div className="sumrow total"><span>{live ? 'Estimate if discharged now' : 'Charged'}</span><span>{pkr(a.totals.estimate)}</span></div>
              <div className="sumrow"><span>Advance deposits held</span><span>{pkr(a.totals.deposits)}</span></div>
              {a.labOrders.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  {a.labOrders.map((o) => <div key={o.id} className="row" style={{ gap: 6 }}><Link to={`/lab/${o.id}`} className="code">{o.ref}</Link> <span className="meta">{o.tests}</span> <LabPill status={o.status} /></div>)}
                </div>
              )}
            </div>
          </div>
        </section>
        <div className="tabs" role="tablist" style={{ alignSelf: 'flex-start', maxWidth: '100%', overflowX: 'auto' }}>
          {tabs.map(([k, l]) => <button key={k} className="tab" role="tab" aria-selected={tab === k} onClick={() => (setTab(k), setErr(''))}>{l}</button>)}
        </div>
        {err && <div className="banner err" role="alert">{err}</div>}

        {tab === 'chart' && (
          <section className="card">
            {live && can('ipd.edit') && (
              <div className="pad stack" style={{ borderBottom: '1px solid var(--line)' }}>
                <div className="vitals" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))' }}>
                  {VITALS.map(([k, l]) => <Field key={k} label={l}>{(p) => <input {...p} className="in" type="number" step="any" value={vit[k] ?? ''} onChange={(e) => setVit({ ...vit, [k]: e.target.value })} />}</Field>)}
                </div>
                <div className="row">
                  <Field label="Note (optional)" className="grow">{(p) => <input {...p} className="in" value={vit.note ?? ''} onChange={(e) => setVit({ ...vit, note: e.target.value })} />}</Field>
                  <button className="btn pri" style={{ alignSelf: 'flex-end' }} onClick={() => post('vitals', vit, 'Vitals recorded', () => setVit({}))}>Record vitals</button>
                </div>
              </div>
            )}
            <div className="scroll">
              <table>
                <thead><tr><th>Time</th>{VITALS.map(([k, l]) => <th key={k} className="num">{l}</th>)}<th>By</th></tr></thead>
                <tbody>
                  {a.vitals.map((x) => (
                    <tr key={x._id ?? x.at}>
                      <td className="nw">{fmtDateTime(x.at)}</td>
                      {VITALS.map(([k]) => <td key={k} className="num" style={(k === 'tempC' && x[k] >= 38) || (k === 'spo2' && x[k] < 94) || (k === 'pulse' && x[k] > 100) ? { color: 'var(--bad)', fontWeight: 700 } : undefined}>{x[k] ?? ''}</td>)}
                      <td className="meta">{x.byName}{x.note ? ` · ${x.note}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!a.vitals.length && <Empty title="No readings yet" />}
            </div>
          </section>
        )}

        {tab === 'notes' && (
          <section className="card">
            {live && can('ipd.edit') && (
              <div className="pad stack" style={{ borderBottom: '1px solid var(--line)' }}>
                <div className="row">
                  <Field label="Type">{(p) => <select {...p} className="in" value={note.kind} onChange={(e) => setNote({ ...note, kind: e.target.value })}><option value="nursing">Nursing note</option>{isDoctor && <option value="doctor">Doctor’s note</option>}</select>}</Field>
                </div>
                <Field label="Note">{(p) => <textarea {...p} className="in" rows={3} value={note.text} onChange={(e) => setNote({ ...note, text: e.target.value })} />}</Field>
                <button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={() => post('notes', note, 'Note added', () => setNote({ ...note, text: '' }))}>Add note</button>
              </div>
            )}
            <div className="list timeline">
              {a.notes.map((x) => (
                <div key={x._id ?? x.at} className="li">
                  <span className="grow">
                    <b style={{ color: 'var(--ink)' }}>{x.kind === 'doctor' ? 'Doctor' : 'Nursing'} · {x.byName}</b> <span className="meta">{fmtDateTime(x.at)}</span>
                    <span style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{x.text}</span>
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {tab === 'meds' && (
          <section className="card">
            {live && isDoctor && can('ipd.edit') && (
              <div className="pad row" style={{ borderBottom: '1px solid var(--line)', alignItems: 'flex-end' }}>
                <Field label="Medicine" className="grow">{(p) => <input {...p} className="in" value={med.drug} onChange={(e) => setMed({ ...med, drug: e.target.value })} placeholder="e.g. Ceftriaxone" />}</Field>
                <Field label="Dose">{(p) => <input {...p} className="in" value={med.dose} onChange={(e) => setMed({ ...med, dose: e.target.value })} placeholder="1 g" style={{ width: 100 }} />}</Field>
                <Field label="Route">{(p) => <select {...p} className="in" value={med.route} onChange={(e) => setMed({ ...med, route: e.target.value })}>{['Oral', 'IV', 'IM', 'SC', 'Inhaled', 'Topical', 'PR'].map((x) => <option key={x}>{x}</option>)}</select>}</Field>
                <Field label="How often">{(p) => <input {...p} className="in" value={med.frequency} onChange={(e) => setMed({ ...med, frequency: e.target.value })} placeholder="Every 12 hours" />}</Field>
                <button className="btn pri" onClick={() => post('med-orders', med, 'Medicine ordered', () => setMed({ drug: '', dose: '', route: 'Oral', frequency: '' }))}>Order medicine</button>
              </div>
            )}
            <div className="list">
              {a.medOrders.map((m) => {
                const last = a.mar.find((x) => x.order === m.id);
                return (
                  <div key={m.id} className="li">
                    <span className="grow">
                      <b style={{ color: m.active ? 'var(--ink)' : 'var(--muted)' }}>{m.drug} {m.dose} · {m.route} · {m.frequency}</b> {!m.active && <Pill tone="muted">Stopped</Pill>}
                      <span className="meta" style={{ display: 'block' }}>Ordered by {m.byName} {fmtDateTime(m.startAt)}{last ? ` · last: ${last.status} ${fmtDateTime(last.at)} by ${last.byName}` : ' · no doses yet'}</span>
                    </span>
                    {live && m.active && can('ipd.edit') && (
                      <>
                        <button className="btn sm pri" onClick={() => post('mar', { orderId: m.id, status: 'given' }, `Dose given: ${m.drug}`)}>Given</button>
                        <button className="btn sm ghost" onClick={() => setHeld(m)}>Not given</button>
                        {isDoctor && <button className="btn sm ghost danger" onClick={() => post(`med-orders/${m.id}/stop`, {}, 'Medicine stopped')}>Stop</button>}
                      </>
                    )}
                  </div>
                );
              })}
              {!a.medOrders.length && <Empty title="No medicines ordered">{isDoctor ? 'Order medicines above; nurses record each dose.' : 'The doctor orders medicines; you record each dose here.'}</Empty>}
            </div>
            {a.mar.length > 0 && (
              <>
                <div className="h"><h2>Doses given (administration record)</h2></div>
                <div className="scroll">
                  <table>
                    <thead><tr><th>Time</th><th>Medicine</th><th>Status</th><th>By</th><th>Note</th></tr></thead>
                    <tbody>
                      {a.mar.map((x, i) => (
                        <tr key={i}><td className="nw">{fmtDateTime(x.at)}</td><td>{x.drug}</td><td><Pill tone={x.status === 'given' ? 'ok' : 'warn'}>{x.status}</Pill></td><td>{x.byName}</td><td>{x.note}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        )}

        {tab === 'charges' && (
          <section className="card">
            {live && can('ipd.edit') && (
              <div className="pad row" style={{ borderBottom: '1px solid var(--line)', alignItems: 'flex-end' }}>
                <Field label="Type">{(p) => <select {...p} className="in" value={charge.kind} onChange={(e) => setCharge({ ...charge, kind: e.target.value })}>{['procedure', 'consultation', 'ot', 'other'].map((x) => <option key={x}>{x}</option>)}</select>}</Field>
                <Field label="Description" className="grow">{(p) => <input {...p} className="in" value={charge.description} onChange={(e) => setCharge({ ...charge, description: e.target.value })} placeholder="e.g. Doctor’s round, oxygen, dressing" />}</Field>
                <Field label="Amount">{(p) => <input {...p} className="in" type="number" min="1" value={charge.amount} onChange={(e) => setCharge({ ...charge, amount: e.target.value })} style={{ width: 120 }} />}</Field>
                <button className="btn pri" onClick={() => post('charges', { ...charge, amount: Number(charge.amount) }, 'Charge added', () => setCharge({ kind: 'procedure', description: '', amount: '' }))}>Add</button>
              </div>
            )}
            <div className="scroll">
              <table>
                <thead><tr><th>Date</th><th>Type</th><th>Description</th><th className="num">Amount</th><th>By</th></tr></thead>
                <tbody>
                  {a.charges.map((c) => <tr key={c.id}><td className="nw">{c.date}</td><td><Pill tone="muted">{c.kind}</Pill></td><td>{c.description}</td><td className="num" style={c.amount < 0 ? { color: 'var(--ok)' } : undefined}>{pkr(c.amount)}</td><td className="meta">{c.byName}</td></tr>)}
                </tbody>
              </table>
              {!a.charges.length && <Empty title="No charges yet">Room charges are added when the patient moves bed or is discharged. Lab tests and pharmacy issues for the stay appear here.</Empty>}
            </div>
          </section>
        )}

        {tab === 'discharge' &&
          (live ? (
            isDoctor && can('ipd.edit') ? (
              <DischargeForm a={a} onDone={() => setTab('discharge')} />
            ) : (
              <section className="card"><Empty title="Waiting for the doctor">The doctor in charge writes the discharge summary.</Empty></section>
            )
          ) : (
            <section className="card pad stack">
              <dl className="kv">
                <dt>Condition</dt><dd>{a.discharge.condition}</dd>
                <dt>Final diagnosis</dt><dd>{a.discharge.diagnosis}</dd>
                <dt>Summary</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{a.discharge.summary}</dd>
                {a.discharge.treatment && (<><dt>Treatment</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{a.discharge.treatment}</dd></>)}
                {a.discharge.advice && (<><dt>Advice</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{a.discharge.advice}</dd></>)}
                {a.discharge.medicines?.length > 0 && (<><dt>Medicines</dt><dd>{a.discharge.medicines.map((m) => `${m.name} ${m.dose || ''} ${m.frequency || ''}`.trim()).join(' · ')}</dd></>)}
                {a.discharge.followUp && (<><dt>Follow-up</dt><dd>{fmtDay(a.discharge.followUp)}</dd></>)}
                <dt>Discharged by</dt><dd>{a.discharge.byName} · {fmtDateTime(a.discharge.at)}</dd>
              </dl>
            </section>
          ))}
      </div>
      <Dialog open={transfer} onClose={() => setTransfer(false)} label="Transfer bed">
        <div className="pad stack">
          <h2 style={{ fontSize: 20 }}>Move {a.patient.name}</h2>
          <p className="meta" style={{ margin: 0 }}>Room charges for {a.bed} are added up to now; the new bed’s rate applies from now.</p>
          <div className="checklist">
            {freeBeds.map((b) => <label key={b.id}><input type="radio" name="bed" onChange={() => setDis({ bedId: b.id })} /> {b.label}</label>)}
            {!freeBeds.length && <p className="meta">No free beds.</p>}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setTransfer(false)}>Cancel</button>
            <button className="btn pri" disabled={!dis?.bedId} onClick={() => post('transfer', { bedId: dis.bedId }, 'Patient moved', () => (setTransfer(false), setDis(null)))}>Move</button>
          </div>
        </div>
      </Dialog>
      <Dialog open={Boolean(held)} onClose={() => setHeld(null)} label="Dose not given">
        {held && (
          <HeldForm med={held} onSave={(status, note) => post('mar', { orderId: held.id, status, note }, 'Recorded', () => setHeld(null))} onCancel={() => setHeld(null)} />
        )}
      </Dialog>
      <LabOrderDialog open={lab} patient={a.patient} admissionId={a.id} onClose={() => setLab(false)} />
      <RadiologyOrderDialog open={imaging} patient={a.patient} admissionId={a.id} onClose={() => setImaging(false)} />
      {printing && !live && (
        <PrintDoc brand={brand} title={`Discharge summary · ${a.ref}`} meta={[<b key="n">{a.patient.name}</b>, a.patient.mrNumber, ageSex(a.patient), `Admitted ${fmtDateTime(a.admittedAt)}`, `Discharged ${fmtDateTime(a.dischargedAt)}`, a.doctor ? `Doctor: ${a.doctor.name}` : null]} signature={a.doctor?.name}>
          <h3>Reason for admission</h3><p>{a.reason}</p>
          <h3>Final diagnosis</h3><p>{a.discharge.diagnosis}</p>
          <h3>Course in hospital</h3><p style={{ whiteSpace: 'pre-wrap' }}>{a.discharge.summary}</p>
          {a.discharge.treatment && (<><h3>Treatment given</h3><p style={{ whiteSpace: 'pre-wrap' }}>{a.discharge.treatment}</p></>)}
          <h3>Condition at discharge</h3><p>{a.discharge.condition}</p>
          {a.discharge.medicines?.length > 0 && (
            <>
              <h3>Medicines to take home</h3>
              <table><tbody>{a.discharge.medicines.map((m, i) => <tr key={i}><td>{i + 1}.</td><td><b>{m.name}</b> {[m.dose, m.frequency, m.durationDays ? `${m.durationDays} days` : ''].filter(Boolean).join(' · ')}{m.instructionsUr && <div className="urdu" lang="ur" dir="rtl">{m.instructionsUr}</div>}</td></tr>)}</tbody></table>
            </>
          )}
          {a.discharge.advice && (<><h3>Advice</h3><p style={{ whiteSpace: 'pre-wrap' }}>{a.discharge.advice}</p></>)}
          {a.discharge.followUp && <p><b>Follow-up:</b> {fmtDay(a.discharge.followUp)}</p>}
          {a.patient.allergies?.length > 0 && <p><b>Allergies:</b> {a.patient.allergies.join(', ')}</p>}
        </PrintDoc>
      )}
    </Layout>
  );
}

function HeldForm({ med, onSave, onCancel }) {
  const [status, setStatus] = useState('held');
  const [note, setNote] = useState('');
  return (
    <div className="pad stack">
      <h2 style={{ fontSize: 20 }}>{med.drug} {med.dose} not given</h2>
      <Field label="Why">{(p) => <select {...p} className="in" value={status} onChange={(e) => setStatus(e.target.value)}><option value="held">Held (by staff)</option><option value="refused">Refused by patient</option></select>}</Field>
      <Field label="Reason">{(p) => <input {...p} className="in" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Nil by mouth before surgery" />}</Field>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn pri" onClick={() => onSave(status, note)}>Record</button>
      </div>
    </div>
  );
}

function DischargeForm({ a }) {
  const ui = useUi();
  const [v, setV] = useState({ condition: 'Recovered', diagnosis: a.diagnosis || '', summary: '', treatment: '', advice: '', followUp: '', medicines: [] });
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => {
    try {
      await api.post(`/ipd/admissions/${a.id}/discharge`, { ...v, medicines: v.medicines.filter((m) => m.name.trim()) });
      ui.bump();
      ui.toast('Discharged. The final bill is ready at billing.');
    } catch (e) {
      setErrors({ ...e.fields, form: e.message });
    }
  };
  return (
    <section className="card pad stack">
      <div className="formgrid">
        <Field label="Condition at discharge">{(p) => <select {...p} className="in" value={v.condition} onChange={set('condition')}>{['Recovered', 'Improved', 'Referred', 'LAMA', 'Expired'].map((c) => <option key={c} value={c}>{c === 'LAMA' ? 'Left against medical advice' : c}</option>)}</select>}</Field>
        <Field label="Final diagnosis" error={errors.diagnosis} className="span2">{(p) => <input {...p} className="in" value={v.diagnosis} onChange={set('diagnosis')} />}</Field>
      </div>
      <Field label="Course in hospital" error={errors.summary}>{(p) => <textarea {...p} className="in" rows={4} value={v.summary} onChange={set('summary')} />}</Field>
      <Field label="Treatment given (optional)">{(p) => <textarea {...p} className="in" rows={2} value={v.treatment} onChange={set('treatment')} />}</Field>
      <b style={{ color: 'var(--ink)' }}>Medicines to take home</b>
      {v.medicines.map((m, i) => (
        <div key={i} className="row">
          {['name', 'dose', 'frequency', 'durationDays'].map((k) => <input key={k} className="in" aria-label={k} placeholder={{ name: 'Medicine', dose: 'Dose', frequency: 'How often', durationDays: 'Days' }[k]} value={m[k] ?? ''} onChange={(e) => setV({ ...v, medicines: v.medicines.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)) })} style={k === 'name' ? { flex: 2 } : { width: k === 'durationDays' ? 80 : 150 }} />)}
          <button className="btn sm ghost danger" aria-label="Remove medicine" onClick={() => setV({ ...v, medicines: v.medicines.filter((_, j) => j !== i) })}>✕</button>
        </div>
      ))}
      <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setV({ ...v, medicines: [...v.medicines, { name: '', dose: '', frequency: '', durationDays: '' }] })}><Icon d={ICONS.plus} size={15} /> Add medicine</button>
      <Field label="Advice">{(p) => <textarea {...p} className="in" rows={2} value={v.advice} onChange={set('advice')} />}</Field>
      <Field label="Follow-up date (optional)">{(p) => <input {...p} className="in" type="date" value={v.followUp} onChange={set('followUp')} style={{ maxWidth: 220 }} />}</Field>
      {errors.form && <div className="banner err" role="alert">{errors.form}</div>}
      <p className="meta" style={{ margin: 0 }}>Discharging adds the last room charge, frees the bed for cleaning and makes the final bill.</p>
      <button className="btn pri" style={{ alignSelf: 'flex-end' }} onClick={save}>Discharge patient</button>
    </section>
  );
}
