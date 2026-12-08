import { useEffect, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { useRouter, Link } from '../lib/router.jsx';
import { fmtDay, fmtDateTime, pkr, ageSex, initials } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { StatusPill, Empty, ErrorBanner, Field, Alerts, Icon, ICONS, Pill } from '../components/ui.jsx';
import { PatientForm } from '../features/PatientForm.jsx';
import { WalkinDialog } from '../features/Walkin.jsx';
import { PatientCard, Prescription, usePrint } from '../features/Print.jsx';
import { LabOrderDialog, LabPill } from './Lab.jsx';
import { InvPill } from './Billing.jsx';

const relationShort = (p) => (p.guardianRelation === 'Husband' ? 'w/o' : p.guardianRelation === 'Guardian' ? 'c/o' : p.gender === 'Female' ? 'd/o' : 's/o');

/** A private patient photo, read with the session (never a public link). */
function Photo({ patient, version }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!patient.hasPhoto) return setUrl(null);
    let u;
    let live = true;
    api.blobUrl(`/patients/${patient.id}/photo`).then((x) => (live ? setUrl((u = x)) : URL.revokeObjectURL(x)), () => setUrl(null));
    return () => {
      live = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [patient.id, patient.hasPhoto, version]);
  return url ? <img className="pphoto" src={url} alt="" /> : <span className="av pphoto">{initials(patient.name)}</span>;
}

/** Full patient record: details and alerts, visits, consultations and prescriptions, payments, documents. */
export function PatientProfile({ params: [id] }) {
  const ui = useUi();
  const { user, brand } = useAuth();
  const { navigate } = useRouter();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const { data, error, reload } = useAsync(() => api.get(`/patients/${id}`), [id, ui.version]);
  const [tab, setTab] = useState('visits');
  const [editing, setEditing] = useState(false);
  const [walkin, setWalkin] = useState(false);
  const [printWhat, setPrintWhat] = useState(null); // 'card' | encounter
  const [printing, print] = usePrint();
  const [photoV, setPhotoV] = useState(0);
  const [labOrder, setLabOrder] = useState(false);

  if (error)
    return (
      <Layout title="Patient">
        <ErrorBanner error={error} onRetry={error.status === 404 ? undefined : reload} />
        <Link to="/patients" className="btn" style={{ marginTop: 12 }}>
          Back to patients
        </Link>
      </Layout>
    );
  if (!data)
    return (
      <Layout title="Patient">
        <div className="skeleton" />
      </Layout>
    );
  const p = data.patient;
  const tabs = [
    ['visits', `Visits (${data.appointments.length})`],
    ...(can('emr.view') ? [['consults', `Consultations (${data.encounters.length})`]] : []),
    ...(data.labOrders.length || can('lab.view') ? [['lab', `Lab (${data.labOrders.length})`]] : []),
    ...(data.radiology.length ? [['radiology', `Radiology (${data.radiology.length})`]] : []),
    ...(data.admissions.length ? [['ipd', `Admissions (${data.admissions.length})`]] : []),
    ...(can('billing.view') ? [['payments', `Bills (${data.invoices.length})`]] : []),
    ['documents', `Documents (${data.documents.length})`],
    ['details', 'Details'],
  ];
  const doPrint = (what) => {
    setPrintWhat(what);
    print();
  };
  const upload = async (file) => {
    try {
      await api.upload(`/patients/${p.id}/photo`, file);
      setPhotoV((n) => n + 1);
      ui.bump();
      ui.toast('Photo saved');
    } catch (e) {
      ui.toast(e.message);
    }
  };

  return (
    <Layout title={p.name} sub={`${p.mrNumber} · Patient record`}>
      <div className="stack">
        <Link to="/patients" className="btn sm ghost" style={{ alignSelf: 'flex-start', paddingLeft: 4 }}>
          <Icon d={ICONS.back} size={16} /> All patients
        </Link>
        <section className="card pad phead">
          <Photo patient={p} version={photoV} />
          <div>
            <h2>{p.name}</h2>
            <div className="ids">
              <span className="code">{p.mrNumber}</span>
              {ageSex(p) && <span>{ageSex(p)}</span>}
              {p.guardianName && (
                <span>
                  {relationShort(p)} {p.guardianName}
                </span>
              )}
              {p.cnic && <span>CNIC {p.cnic}</span>}
              {p.bloodGroup && <span>Blood {p.bloodGroup}</span>}
              <span>{p.phone}</span>
            </div>
            <div style={{ marginTop: 8 }}>
              <Alerts patient={p} />
            </div>
          </div>
          <div className="row acts">
            {can('appointments.create') && (
              <button className="btn pri" onClick={() => setWalkin(true)}>
                Add to today’s queue
              </button>
            )}
            {can('appointments.create') && (
              <button className="btn" onClick={() => ui.openBooking({ patient: p })}>
                Book appointment
              </button>
            )}
            <button className="btn" onClick={() => doPrint('card')}>
              <Icon d={ICONS.print} size={16} /> Patient card
            </button>
          </div>
        </section>

        <div className="tabs" role="tablist" aria-label="Patient record" style={{ alignSelf: 'flex-start', maxWidth: '100%', overflowX: 'auto' }}>
          {tabs.map(([k, l]) => (
            <button key={k} className="tab" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </div>

        {tab === 'visits' && (
          <section className="card">
            <div className="list">
              {data.appointments.length ? (
                data.appointments.map((a) => (
                  <button key={a.id} className="li linkish" style={{ width: '100%', textAlign: 'left' }} onClick={() => ui.openAppointment(a.id)}>
                    <div className="grow">
                      <b style={{ color: 'var(--ink)' }}>
                        {fmtDay(a.date)} · {a.time}
                      </b>
                      <div className="meta">
                        {a.treatment.name} · {a.doctor.name}
                        {a.token ? ` · token ${a.token}` : ''}
                      </div>
                    </div>
                    <StatusPill status={a.status} />
                  </button>
                ))
              ) : (
                <Empty title="No visits yet">Add the patient to today’s queue or book an appointment.</Empty>
              )}
            </div>
          </section>
        )}

        {tab === 'consults' && (
          <section className="card history">
            <div className="list">
              {data.encounters.length ? (
                data.encounters.map((e) => (
                  <div key={e.id} className="li">
                    <div className="grow stack" style={{ gap: 4 }}>
                      <b style={{ color: 'var(--ink)' }}>
                        {fmtDay(e.date)} · {e.doctor?.name}
                        {e.status === 'draft' && <span className="pill s-await" style={{ marginLeft: 8 }}>Draft</span>}
                      </b>
                      {e.diagnoses.length > 0 && <span>{e.diagnoses.map((d) => `${d.text}${d.code ? ` (${d.code})` : ''}`).join(', ')}</span>}
                      {!e.diagnoses.length && e.complaint && <span>{e.complaint}</span>}
                      {e.rx.items.length > 0 && (
                        <span className="meta">
                          {e.rx.number && <span className="code">{e.rx.number}</span>} {e.rx.items.map((l) => `${l.name} ${l.strength || ''}`.trim()).join(' · ')}
                        </span>
                      )}
                      {e.followUpDate && <span className="meta">Follow-up {fmtDay(e.followUpDate)}</span>}
                    </div>
                    <div className="row">
                      {can('emr.view') && (
                        <button className="btn sm" onClick={() => navigate(`/consult/${e.appointmentId}`)}>
                          Open
                        </button>
                      )}
                      {e.status === 'signed' && e.rx.items.length > 0 && (
                        <button className="btn sm" onClick={() => doPrint(e)}>
                          <Icon d={ICONS.print} size={15} /> Print
                        </button>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <Empty title="No consultations yet">Notes and prescriptions appear here once a doctor sees the patient.</Empty>
              )}
            </div>
          </section>
        )}

        {tab === 'lab' && (
          <section className="card">
            {can('lab.create') && (
              <div className="pad" style={{ borderBottom: '1px solid var(--line)' }}>
                <button className="btn" onClick={() => setLabOrder(true)}>
                  <Icon d={ICONS.lab} size={16} /> Order lab tests
                </button>
              </div>
            )}
            <div className="list">
              {data.labOrders.length ? (
                data.labOrders.map((o) => (
                  <button key={o.id} className="li linkish" style={{ width: '100%', textAlign: 'left', padding: '14px 20px' }} onClick={() => navigate(`/lab/${o.id}`)}>
                    <span className="grow">
                      <b style={{ color: 'var(--ink)' }}>{o.date} · {o.ref}</b>
                      <span className="meta" style={{ display: 'block' }}>{o.tests.join(', ')}</span>
                    </span>
                    {o.abnormal && <Pill tone="bad">Abnormal result</Pill>}
                    <LabPill status={o.status} />
                  </button>
                ))
              ) : (
                <Empty title="No lab tests yet" />
              )}
            </div>
          </section>
        )}

        {tab === 'radiology' && (
          <section className="card">
            <div className="list">
              {data.radiology.map((o) => (
                <button key={o.id} className="li linkish" style={{ width: '100%', textAlign: 'left', padding: '14px 20px' }} onClick={() => navigate(`/radiology/${o.id}`)}>
                  <span className="grow">
                    <b style={{ color: 'var(--ink)' }}>{o.date} · {o.name}</b>
                    <span className="meta" style={{ display: 'block' }}>{o.impression || o.ref}</span>
                  </span>
                  <Pill tone={o.status === 'reported' ? 'ok' : o.status === 'cancelled' ? 'muted' : 'warn'}>{o.status}</Pill>
                </button>
              ))}
            </div>
          </section>
        )}

        {tab === 'ipd' && (
          <section className="card">
            <div className="list">
              {data.admissions.map((a) => (
                <button key={a.id} className="li linkish" style={{ width: '100%', textAlign: 'left', padding: '14px 20px' }} onClick={() => navigate(`/ipd/${a.id}`)}>
                  <span className="grow">
                    <b style={{ color: 'var(--ink)' }}>{a.ref} · {fmtDateTime(a.admittedAt)}</b>
                    <span className="meta" style={{ display: 'block' }}>{a.bed}{a.diagnosis ? ` · ${a.diagnosis}` : ''}{a.dischargedAt ? ` · discharged ${fmtDateTime(a.dischargedAt)}` : ''}</span>
                  </span>
                  <Pill tone={a.status === 'admitted' ? 'strong' : 'muted'}>{a.status === 'admitted' ? 'Admitted' : 'Discharged'}</Pill>
                </button>
              ))}
            </div>
          </section>
        )}

        {tab === 'payments' && (
          <section className="card">
            <div className="scroll">
              <table className="stackt">
                <thead>
                  <tr>
                    <th>Ref</th>
                    <th>Date</th>
                    <th>For</th>
                    <th className="num">Total</th>
                    <th className="num">Owed</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.invoices.map((x) => (
                    <tr key={x.id} className="click" tabIndex={0} onClick={() => navigate(`/billing/${x.id}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/billing/${x.id}`)}>
                      <td data-l="Ref"><span className="code">{x.ref}</span></td>
                      <td data-l="Date" className="nw">{x.date}</td>
                      <td data-l="For">{x.kinds.join(', ')}</td>
                      <td data-l="Total" className="num">{pkr(x.total)}</td>
                      <td data-l="Owed" className="num">{x.balance > 0 ? pkr(x.balance) : '—'}</td>
                      <td data-l="Status"><InvPill status={x.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.invoices.length && <Empty title="No bills yet" />}
            </div>
          </section>
        )}

        {tab === 'documents' && <Documents patient={p} docs={data.documents} canEdit={can('patients.edit')} />}

        {tab === 'details' &&
          (editing ? (
            <PatientForm
              patient={p}
              onCancel={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                ui.bump();
                ui.toast('Patient details saved');
              }}
            />
          ) : (
            <section className="card pad stack">
              <dl className="kv">
                <dt>Date of birth</dt>
                <dd>{p.dob ? (p.dobEstimated ? `About ${p.age} years (estimated)` : `${fmtDay(p.dob)} · ${p.age} years`) : 'Not stated'}</dd>
                <dt>Phone</dt>
                <dd>
                  {p.phone}
                  {p.altPhone ? ` · ${p.altPhone}` : ''}
                </dd>
                <dt>Email</dt>
                <dd>{p.email || 'Not stated'}</dd>
                <dt>Address</dt>
                <dd>{[p.address, p.city].filter(Boolean).join(', ') || 'Not stated'}</dd>
                <dt>Emergency contact</dt>
                <dd>{p.emergencyContact.name ? `${p.emergencyContact.name}${p.emergencyContact.relation ? ` (${p.emergencyContact.relation})` : ''} · ${p.emergencyContact.phone}` : 'Not stated'}</dd>
                <dt>Messages</dt>
                <dd>{p.consentMessages ? 'Agrees to WhatsApp / SMS / email' : 'No messages'}</dd>
                <dt>Desk notes</dt>
                <dd>{p.notes || '—'}</dd>
                <dt>Registered</dt>
                <dd>{fmtDateTime(p.createdAt)}</dd>
              </dl>
              {can('patients.edit') && (
                <div className="row">
                  <button className="btn" onClick={() => setEditing(true)}>
                    Edit details
                  </button>
                  <label className="btn" style={{ cursor: 'pointer' }}>
                    {p.hasPhoto ? 'Replace photo' : 'Add photo'}
                    <input type="file" accept="image/png,image/jpeg,image/webp" capture="user" hidden onChange={(e) => e.target.files[0] && upload(e.target.files[0])} />
                  </label>
                </div>
              )}
              {can('patients.delete') && <RemoveRecord patient={p} onRemoved={() => navigate('/patients')} />}
            </section>
          ))}
      </div>
      <WalkinDialog open={walkin} patient={p} onClose={() => setWalkin(false)} />
      <LabOrderDialog open={labOrder} patient={p} onClose={(o) => (setLabOrder(false), o && navigate(`/lab/${o.id}`))} />
      {printing && printWhat === 'card' && <PatientCard patient={p} brand={brand} />}
      {printing && printWhat && printWhat !== 'card' && <Prescription encounter={printWhat} patient={p} brand={brand} />}
    </Layout>
  );
}

function Documents({ patient, docs, canEdit }) {
  const ui = useUi();
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('Report');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async (file) => {
    if (title.trim().length < 2) return setErr('Give the document a title first');
    setBusy(true);
    setErr('');
    try {
      await api.upload(`/patients/${patient.id}/documents${qs({ title: title.trim(), kind })}`, file);
      setTitle('');
      ui.bump();
      ui.toast('Document saved');
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };
  const open = async (d) => {
    try {
      window.open(await api.blobUrl(`/patients/${patient.id}/documents/${d.id}`), '_blank', 'noopener');
    } catch (e) {
      ui.toast(e.message);
    }
  };
  const remove = async (d) => {
    try {
      await api.del(`/patients/${patient.id}/documents/${d.id}`);
      ui.bump();
      ui.toast('Document removed');
    } catch (e) {
      ui.toast(e.message);
    }
  };
  return (
    <section className="card">
      {canEdit && (
        <div className="pad row" style={{ alignItems: 'flex-end', borderBottom: '1px solid var(--line)' }}>
          <Field label="Title" error={err} className="grow">
            {(p) => <input {...p} className="in" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. CBC from Chughtai Lab" />}
          </Field>
          <Field label="Type">
            {(p) => (
              <select {...p} className="in" value={kind} onChange={(e) => setKind(e.target.value)}>
                {['Report', 'Referral', 'Scan', 'Prescription', 'Other'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            )}
          </Field>
          <label className="btn" style={{ cursor: 'pointer' }}>
            <Icon d={ICONS.upload} size={16} /> {busy ? 'Uploading…' : 'Upload PDF or photo'}
            <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" hidden onChange={(e) => (e.target.files[0] && add(e.target.files[0]), (e.target.value = ''))} />
          </label>
        </div>
      )}
      <div className="list">
        {docs.length ? (
          docs.map((d) => (
            <div key={d.id} className="li">
              <div className="grow">
                <b style={{ color: 'var(--ink)' }}>{d.title}</b>
                <div className="meta">
                  {d.kind} · {fmtDateTime(d.createdAt)}
                </div>
              </div>
              <button className="btn sm" onClick={() => open(d)}>
                Open
              </button>
              {canEdit && (
                <button className="btn sm ghost danger" onClick={() => remove(d)}>
                  Remove
                </button>
              )}
            </div>
          ))
        ) : (
          <Empty title="No documents">Upload reports, referral letters or scans the patient brings in. PDF or photo, up to 5 MB.</Empty>
        )}
      </div>
    </section>
  );
}

function RemoveRecord({ patient, onRemoved }) {
  const ui = useUi();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const go = async () => {
    try {
      await api.del(`/patients/${patient.id}`, { reason });
      ui.bump();
      ui.toast('Record removed from lists (kept for audit)');
      onRemoved();
    } catch (e) {
      setErr(e.fields?.reason || e.message);
    }
  };
  if (!open)
    return (
      <button className="btn ghost danger" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>
        Remove duplicate or mistaken record
      </button>
    );
  return (
    <div className="card pad stack" style={{ gap: 10, borderColor: 'var(--bad)' }}>
      <b style={{ color: 'var(--bad)' }}>Remove {patient.name} from patient lists?</b>
      <p className="meta" style={{ margin: 0 }}>
        The record and its visits are kept for audit, but it stops appearing in searches. Use this for duplicates and mistakes.
      </p>
      <Field label="Reason" error={err}>
        {(p) => <input {...p} className="in" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Registered twice, see MR-000124" />}
      </Field>
      <div className="row">
        <button className="btn" onClick={() => setOpen(false)}>
          Keep
        </button>
        <button className="btn danger" onClick={go}>
          Remove record
        </button>
      </div>
    </div>
  );
}
