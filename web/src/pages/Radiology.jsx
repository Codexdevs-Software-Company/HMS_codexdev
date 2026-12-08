import { useEffect, useRef, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync, useDebounced } from '../lib/hooks.js';
import { useRouter, Link } from '../lib/router.jsx';
import { fmtDateTime, pkr, ageSex, siteUrl } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner, Field, Alerts, Dialog, Pill, SearchBox, Icon, ICONS } from '../components/ui.jsx';
import { PatientPicker } from '../features/PatientForm.jsx';
import { PrintDoc, usePrint } from '../features/Print.jsx';

export const RAD_STATUS = {
  ordered: ['To schedule', 'warn'],
  scheduled: ['Scheduled', 'info'],
  done: ['To report', 'strong'],
  reported: ['Reported', 'ok'],
  cancelled: ['Cancelled', 'muted'],
};
export const RadPill = ({ status }) => <Pill tone={RAD_STATUS[status]?.[1]}>{RAD_STATUS[status]?.[0] ?? status}</Pill>;
const MODALITIES = ['X-ray', 'Ultrasound', 'CT', 'MRI', 'ECG', 'Echo', 'Mammography', 'Other'];

/** Radiology & imaging: worklist from order to signed report, and the exam list with prices. */
export function Radiology() {
  const { user } = useAuth();
  const [tab, setTab] = useState('work');
  return (
    <Layout title="Radiology" sub="Imaging from order to signed report.">
      <div className="stack">
        {user?.permissions?.includes('radiology.edit') && (
          <div className="tabs" role="tablist" style={{ alignSelf: 'flex-start' }}>
            <button className="tab" role="tab" aria-selected={tab === 'work'} onClick={() => setTab('work')}>
              Worklist
            </button>
            <button className="tab" role="tab" aria-selected={tab === 'exams'} onClick={() => setTab('exams')}>
              Exams &amp; prices
            </button>
          </div>
        )}
        {tab === 'work' ? <Worklist /> : <Exams />}
      </div>
    </Layout>
  );
}

function Worklist() {
  const ui = useUi();
  const { user } = useAuth();
  const { navigate } = useRouter();
  const [status, setStatus] = useState('active');
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const { data, error, reload } = useAsync(() => api.get(`/radiology/orders${qs({ status, q })}`), [status, q, ui.version]);
  const [ordering, setOrdering] = useState(false);
  const c = data?.counts ?? {};
  const chips = [
    ['active', 'Open', (c.ordered ?? 0) + (c.scheduled ?? 0) + (c.done ?? 0)],
    ['ordered', 'To schedule', c.ordered],
    ['scheduled', 'Scheduled', c.scheduled],
    ['done', 'To report', c.done],
    ['reported', 'Reported', null],
    ['all', 'All', null],
  ];
  return (
    <>
      <div className="chips" role="tablist" aria-label="Stage">
        {chips.map(([k, l, n]) => (
          <button key={k} className="chip" aria-pressed={status === k} onClick={() => setStatus(k)}>
            <b>{n ?? '·'}</b>
            {l}
          </button>
        ))}
      </div>
      <div className="row">
        <SearchBox value={search} onChange={setSearch} placeholder="Patient, MR number or RAD- ref" />
        {user?.permissions?.includes('radiology.create') && (
          <button className="btn navy" style={{ alignSelf: 'flex-end' }} onClick={() => setOrdering(true)}>
            <Icon d={ICONS.plus} size={16} /> New imaging order
          </button>
        )}
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      <section className="card">
        <div className="scroll">
          <table className="stackt">
            <thead>
              <tr><th>Ref</th><th>Patient</th><th>Exam</th><th>Ordered</th><th>When</th><th>Stage</th></tr>
            </thead>
            <tbody>
              {data?.items.map((o) => (
                <tr key={o.id} className="click" tabIndex={0} onClick={() => navigate(`/radiology/${o.id}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/radiology/${o.id}`)}>
                  <td data-l="Ref"><span className="code">{o.ref}</span> {o.priority === 'urgent' && <Pill tone="bad">Urgent</Pill>}</td>
                  <td data-l="Patient"><b>{o.patient.name}</b><div className="meta">{o.patient.mrNumber} · {ageSex(o.patient)}</div></td>
                  <td data-l="Exam">{o.name}<div className="meta">{o.modality}</div></td>
                  <td data-l="Ordered" className="nw">{fmtDateTime(o.createdAt)}{o.doctor && <div className="meta">{o.doctor.name}</div>}</td>
                  <td data-l="When" className="nw">{o.scheduledFor || '—'}</td>
                  <td data-l="Stage"><RadPill status={o.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.items.length && <Empty title="Nothing here">{status === 'active' ? 'Imaging orders from doctors and the desk appear here.' : 'No orders at this stage.'}</Empty>}
          {!data && !error && <div className="skeleton" style={{ margin: 16 }} />}
        </div>
      </section>
      <RadiologyOrderDialog open={ordering} onClose={(o) => (setOrdering(false), o?.[0] && navigate(`/radiology/${o[0].id}`))} />
    </>
  );
}

/** Choose imaging exams for a patient. Used by the radiology desk, the consultation and the ward. */
export function RadiologyOrderDialog({ open, onClose, patient: given, admissionId }) {
  const ui = useUi();
  const exams = useAsync(() => (open ? api.get('/radiology/exams') : Promise.resolve(null)), [open]);
  const [patient, setPatient] = useState(given ?? null);
  const [chosen, setChosen] = useState([]);
  const [priority, setPriority] = useState('routine');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) (setPatient(given ?? null), setChosen([]), setPriority('routine'), setNotes(''), setErr(''));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = (exams.data ?? []).filter((e) => e.active);
  const total = list.filter((e) => chosen.includes(e.id)).reduce((s, e) => s + e.price, 0);
  const save = async (e) => {
    e.preventDefault();
    if (!patient) return setErr('Find the patient first');
    setBusy(true);
    try {
      const made = await api.post('/radiology/orders', { patientId: patient.id, examIds: chosen, priority, clinicalNotes: notes || undefined, admissionId });
      ui.bump();
      ui.toast(`Imaging ordered: ${made.map((o) => o.ref).join(', ')}`);
      onClose(made);
    } catch (x) {
      setErr(x.fields?.examIds || x.message);
    }
    setBusy(false);
  };
  return (
    <Dialog open={open} onClose={() => onClose()} label="Order imaging" wide>
      <form className="pad stack" onSubmit={save} noValidate>
        <h2 style={{ fontSize: 20 }}>Order imaging</h2>
        {!given && <PatientPicker value={patient} onChange={setPatient} />}
        {exams.data && !list.length && <div className="banner">The clinic has no imaging exams yet. An admin adds them under Radiology → Exams &amp; prices.</div>}
        <div className="pickgrid checklist">
          {list.map((x) => (
            <label key={x.id} aria-checked={chosen.includes(x.id)}>
              <input type="checkbox" checked={chosen.includes(x.id)} onChange={() => setChosen((c) => (c.includes(x.id) ? c.filter((y) => y !== x.id) : [...c, x.id]))} />
              <span className="grow"><b style={{ color: 'var(--ink)' }}>{x.name}</b><span className="meta" style={{ display: 'block' }}>{x.modality} · {pkr(x.price)}</span></span>
            </label>
          ))}
        </div>
        <div className="row">
          <Field label="Priority">{(p) => <select {...p} className="in" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="routine">Routine</option><option value="urgent">Urgent</option></select>}</Field>
          <Field label="Clinical question (optional)" className="grow">{(p) => <input {...p} className="in" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Cough 3 weeks, ?TB" />}</Field>
        </div>
        {err && <div className="banner err" role="alert">{err}</div>}
        <div className="row">
          <span className="grow meta">{chosen.length} exam{chosen.length === 1 ? '' : 's'} · {pkr(total)}{admissionId ? ' · charged to the admission' : ''}</span>
          <button type="button" className="btn" onClick={() => onClose()}>Cancel</button>
          <button className="btn pri" disabled={busy || !chosen.length}>{busy ? 'Sending…' : 'Order'}</button>
        </div>
      </form>
    </Dialog>
  );
}

/** One imaging exam: schedule, mark done, add images, write and sign the report, print. */
export function RadiologyOrderPage({ params: [id] }) {
  const ui = useUi();
  const { user, brand } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const { data: o, error, reload } = useAsync(() => api.get(`/radiology/orders/${id}`), [id, ui.version]);
  const [rep, setRep] = useState({ findings: '', impression: '' });
  const [when, setWhen] = useState({ date: '', time: '' });
  const [errors, setErrors] = useState({});
  const [cancel, setCancel] = useState(false);
  const [printing, print] = usePrint();
  const file = useRef(null);
  useEffect(() => {
    if (o) setRep({ findings: o.findings, impression: o.impression });
  }, [o]);
  if (error) return <Layout title="Imaging"><ErrorBanner error={error} onRetry={reload} /></Layout>;
  if (!o) return <Layout title="Imaging"><div className="skeleton" /></Layout>;
  const edit = can('radiology.edit');
  const act = async (fn, msg) => {
    try {
      await fn();
      setErrors({});
      ui.bump();
      if (msg) ui.toast(msg);
    } catch (e) {
      setErrors({ ...e.fields, form: e.message });
    }
  };
  const upload = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) await act(() => api.upload(`/radiology/orders/${o.id}/images`, f), 'Image added');
  };
  const open = ['ordered', 'scheduled'].includes(o.status);
  return (
    <Layout title={`${o.name} · ${o.patient.name}`} sub={`${o.ref} · ordered ${fmtDateTime(o.createdAt)} by ${o.orderedBy}`}>
      <div className="stack">
        <div className="row">
          <Link to="/radiology" className="btn sm ghost" style={{ paddingLeft: 4 }}><Icon d={ICONS.back} size={16} /> Radiology</Link>
          <RadPill status={o.status} />
          {o.priority === 'urgent' && <Pill tone="bad">Urgent</Pill>}
          <span className="grow" />
          {o.status === 'reported' && <button className="btn" onClick={print}><Icon d={ICONS.print} size={16} /> Print report</button>}
          {o.invoiceId && can('billing.view') && <Link to={`/billing/${o.invoiceId}`} className="btn">Bill</Link>}
          {edit && open && <button className="btn ghost danger" onClick={() => setCancel(true)}>Cancel exam</button>}
        </div>
        <section className="card pad">
          <dl className="kv">
            <dt>Patient</dt><dd><Link to={`/patients/${o.patient.id}`}>{o.patient.name}</Link> · {o.patient.mrNumber} · {ageSex(o.patient)}</dd>
            <dt>Alerts</dt><dd><Alerts patient={o.patient} /></dd>
            <dt>Exam</dt><dd>{o.modality} · {o.name} · {pkr(o.price)}{o.admissionId ? ' · inpatient' : ''}</dd>
            <dt>Referred by</dt><dd>{o.doctor?.name ?? o.orderedBy}</dd>
            {o.clinicalNotes && (<><dt>Clinical question</dt><dd>{o.clinicalNotes}</dd></>)}
            {o.scheduledFor && (<><dt>Appointment</dt><dd>{o.scheduledFor}</dd></>)}
          </dl>
        </section>
        {errors.form && <div className="banner err" role="alert">{errors.form}</div>}
        {edit && open && (
          <section className="card pad row" style={{ alignItems: 'flex-end' }}>
            <Field label="Date" error={errors.date}>{(p) => <input {...p} className="in" type="date" value={when.date} onChange={(e) => setWhen({ ...when, date: e.target.value })} />}</Field>
            <Field label="Time" error={errors.time}>{(p) => <input {...p} className="in" type="time" value={when.time} onChange={(e) => setWhen({ ...when, time: e.target.value })} />}</Field>
            <button className="btn" onClick={() => act(() => api.post(`/radiology/orders/${o.id}/schedule`, when), 'Scheduled')}>{o.status === 'scheduled' ? 'Reschedule' : 'Schedule'}</button>
            <span className="grow" />
            <button className="btn pri" onClick={() => act(() => api.post(`/radiology/orders/${o.id}/done`), 'Marked as done: write the report next')}>Exam done</button>
          </section>
        )}
        {['done', 'reported'].includes(o.status) && (
          <section className="card">
            <div className="h">
              <h2>Images ({o.images.length})</h2>
              {edit && o.status === 'done' && (
                <>
                  <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={upload} />
                  <button className="btn sm" onClick={() => file.current?.click()}><Icon d={ICONS.plus} size={15} /> Add image</button>
                </>
              )}
            </div>
            <div className="pad">
              {o.images.length ? <div className="row" style={{ flexWrap: 'wrap' }}>{o.images.map((img) => <PrivateImage key={img} path={`/radiology/orders/${o.id}/images/${img}`} />)}</div> : <p className="meta" style={{ margin: 0 }}>No images attached. PNG, JPEG or WebP, up to 8 MB each.</p>}
            </div>
          </section>
        )}
        {['done', 'reported'].includes(o.status) && (
          <section className="card pad stack">
            <h2 style={{ fontSize: 18 }}>Report</h2>
            {o.status === 'reported' ? (
              <dl className="kv">
                <dt>Findings</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{o.findings}</dd>
                <dt>Impression</dt><dd style={{ whiteSpace: 'pre-wrap' }}><b>{o.impression}</b></dd>
                <dt>Signed</dt><dd>{o.reportedBy} · {fmtDateTime(o.reportedAt)}</dd>
              </dl>
            ) : edit ? (
              <>
                <Field label="Findings" error={errors.findings}>{(p) => <textarea {...p} className="in" rows={6} value={rep.findings} onChange={(e) => setRep({ ...rep, findings: e.target.value })} />}</Field>
                <Field label="Impression" error={errors.impression}>{(p) => <textarea {...p} className="in" rows={2} value={rep.impression} onChange={(e) => setRep({ ...rep, impression: e.target.value })} />}</Field>
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button className="btn" onClick={() => act(() => api.put(`/radiology/orders/${o.id}/report`, { ...rep, sign: false }), 'Draft saved')}>Save draft</button>
                  <button className="btn pri" onClick={() => act(() => api.put(`/radiology/orders/${o.id}/report`, { ...rep, sign: true }), 'Report signed. The patient has been told it’s ready.')}>Sign report</button>
                </div>
                <p className="meta" style={{ margin: 0 }}>A signed report can’t be changed.</p>
              </>
            ) : (
              <Empty title="Not reported yet" />
            )}
          </section>
        )}
      </div>
      <Dialog open={cancel} onClose={() => setCancel(false)} label="Cancel exam">
        <CancelForm onCancel={() => setCancel(false)} onSave={(reason) => act(() => api.post(`/radiology/orders/${o.id}/cancel`, { reason }), 'Exam cancelled').then(() => setCancel(false))} />
      </Dialog>
      {printing && o.status === 'reported' && (
        <PrintDoc
          brand={brand}
          title={`Imaging report · ${o.ref}`}
          meta={[<b key="n">{o.patient.name}</b>, o.patient.mrNumber, ageSex(o.patient), `${o.modality} · ${o.name}`, o.performedAt ? `Done ${fmtDateTime(o.performedAt)}` : null, o.doctor ? `Referred by ${o.doctor.name}` : null]}
          signature={`Reported by ${o.reportedBy}`}
          qr={o.verifyPath ? { url: siteUrl(o.verifyPath), label: 'Scan to check this report is genuine' } : null}
        >
          {o.clinicalNotes && (<><h3>Clinical question</h3><p>{o.clinicalNotes}</p></>)}
          <h3>Findings</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}>{o.findings}</p>
          <h3>Impression</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}><b>{o.impression}</b></p>
        </PrintDoc>
      )}
    </Layout>
  );
}

function CancelForm({ onSave, onCancel }) {
  const [reason, setReason] = useState('');
  return (
    <div className="pad stack">
      <h2 style={{ fontSize: 20 }}>Cancel this exam?</h2>
      <Field label="Reason">{(p) => <input {...p} className="in" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Patient declined" />}</Field>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onCancel}>Keep it</button>
        <button className="btn pri" disabled={reason.trim().length < 3} onClick={() => onSave(reason)}>Cancel exam</button>
      </div>
    </div>
  );
}

/** Private images are read with the session, never by a public URL. */
function PrivateImage({ path }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let url;
    api.blobUrl(path).then((u) => setSrc((url = u)), () => setSrc(''));
    return () => url && URL.revokeObjectURL(url);
  }, [path]);
  return src ? (
    <a href={src} target="_blank" rel="noreferrer" title="Open full size">
      <img src={src} alt="Imaging picture" style={{ width: 180, height: 180, objectFit: 'cover', borderRadius: 10, border: '1px solid var(--line)', background: '#000' }} />
    </a>
  ) : (
    <div className="skeleton" style={{ width: 180, height: 180, minHeight: 0 }} />
  );
}

function Exams() {
  const ui = useUi();
  const { data, error, reload } = useAsync(() => api.get('/radiology/exams'), [ui.version]);
  const [v, setV] = useState({ name: '', modality: 'X-ray', price: '' });
  const [err, setErr] = useState('');
  const add = async () => {
    try {
      await api.post('/radiology/exams', { ...v, price: Number(v.price || 0) });
      setV({ name: '', modality: v.modality, price: '' });
      setErr('');
      ui.bump();
    } catch (e) {
      setErr(Object.values(e.fields ?? {})[0] || e.message);
    }
  };
  const standard = async () => {
    const r = await api.post('/radiology/exams/standard');
    ui.toast(r.added ? `${r.added} common exams added` : 'You already have all the common exams');
    ui.bump();
  };
  const toggle = async (x) => {
    await api.patch(`/radiology/exams/${x.id}`, { active: !x.active });
    ui.bump();
  };
  const price = async (x) => {
    const val = prompt(`Price for ${x.name}`, x.price); // eslint-disable-line no-alert
    if (val === null) return;
    try {
      await api.patch(`/radiology/exams/${x.id}`, { price: Number(val) });
      ui.bump();
    } catch (e) {
      ui.toast(e.message);
    }
  };
  return (
    <div className="grid2">
      <section className="card">
        <ErrorBanner error={error} onRetry={reload} />
        <div className="list">
          {data?.map((x) => (
            <div key={x.id} className="li">
              <span className="grow"><b style={{ color: x.active ? 'var(--ink)' : 'var(--muted)' }}>{x.name}</b><span className="meta" style={{ display: 'block' }}>{x.modality} · {pkr(x.price)}{x.active ? '' : ' · hidden'}</span></span>
              <button className="btn sm ghost" onClick={() => price(x)}>Change price</button>
              <button className="btn sm ghost" onClick={() => toggle(x)}>{x.active ? 'Hide' : 'Show'}</button>
            </div>
          ))}
          {data && !data.length && <Empty title="No exams yet">Add the common exams in one click, then change the prices.</Empty>}
        </div>
      </section>
      <section className="card pad stack">
        <h2 style={{ fontSize: 18 }}>Add an exam</h2>
        <Field label="Name">{(p) => <input {...p} className="in" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. X-ray chest AP" />}</Field>
        <div className="row">
          <Field label="Type">{(p) => <select {...p} className="in" value={v.modality} onChange={(e) => setV({ ...v, modality: e.target.value })}>{MODALITIES.map((m) => <option key={m}>{m}</option>)}</select>}</Field>
          <Field label="Price">{(p) => <input {...p} className="in" type="number" min="0" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} />}</Field>
        </div>
        {err && <div className="banner err">{err}</div>}
        <div className="row">
          <button className="btn pri" onClick={add}>Add exam</button>
          <button className="btn" onClick={standard}>Add common exams</button>
        </div>
      </section>
    </div>
  );
}
