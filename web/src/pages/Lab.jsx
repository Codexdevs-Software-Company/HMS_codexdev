import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync, useDebounced } from '../lib/hooks.js';
import { useRouter, Link } from '../lib/router.jsx';
import { fmtDateTime, pkr, ageSex } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner, Field, Alerts, Dialog, Pill, Pager, SearchBox, Icon, ICONS } from '../components/ui.jsx';
import { PatientPicker } from '../features/PatientForm.jsx';
import { LabReport, usePrint } from '../features/Print.jsx';

export const LAB_STATUS = {
  ordered: ['To collect', 'warn'],
  collected: ['Collected', 'info'],
  in_progress: ['In progress', 'info'],
  resulted: ['Ready to verify', 'strong'],
  verified: ['Verified', 'ok'],
  cancelled: ['Cancelled', 'muted'],
};
export const LabPill = ({ status }) => <Pill tone={LAB_STATUS[status]?.[1]}>{LAB_STATUS[status]?.[0] ?? status}</Pill>;

/** Laboratory: worklist by stage, and the test menu with prices and ranges. */
export function Lab() {
  const { user } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const [tab, setTab] = useState('work');
  return (
    <Layout title="Laboratory" sub="Orders from collection to verified report.">
      <div className="stack">
        {can('lab.edit') && (
          <div className="tabs" role="tablist" style={{ alignSelf: 'flex-start' }}>
            <button className="tab" role="tab" aria-selected={tab === 'work'} onClick={() => setTab('work')}>
              Worklist
            </button>
            <button className="tab" role="tab" aria-selected={tab === 'tests'} onClick={() => setTab('tests')}>
              Tests &amp; prices
            </button>
          </div>
        )}
        {tab === 'work' ? <Worklist /> : <Tests />}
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
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status]);
  const { data, error, reload } = useAsync(() => api.get(`/lab/orders${qs({ status, q, page })}`), [status, q, page, ui.version]);
  const [ordering, setOrdering] = useState(false);
  const c = data?.counts ?? {};
  const chips = [
    ['active', 'Open', (c.ordered ?? 0) + (c.collected ?? 0) + (c.in_progress ?? 0) + (c.resulted ?? 0)],
    ['ordered', 'To collect', c.ordered],
    ['collected', 'Collected', c.collected],
    ['in_progress', 'In progress', c.in_progress],
    ['resulted', 'Ready to verify', c.resulted],
    ['verified', 'Verified', null],
    ['all', 'All', null],
  ];
  return (
    <>
      <div className="row">
        <div className="chips" role="tablist" aria-label="Stage">
          {chips.map(([k, l, n]) => (
            <button key={k} className="chip" aria-pressed={status === k} onClick={() => setStatus(k)}>
              <b>{n ?? '·'}</b>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="row">
        <SearchBox value={search} onChange={setSearch} placeholder="Patient, MR number or LAB- ref" />
        {user?.permissions?.includes('lab.create') && (
          <button className="btn navy" style={{ alignSelf: 'flex-end' }} onClick={() => setOrdering(true)}>
            <Icon d={ICONS.plus} size={16} /> New lab order
          </button>
        )}
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      <section className="card">
        <div className="scroll">
          <table className="stackt">
            <thead>
              <tr>
                <th>Ref</th>
                <th>Patient</th>
                <th>Tests</th>
                <th>Ordered</th>
                <th>Bill</th>
                <th>Stage</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((o) => (
                <tr key={o.id} className="click" tabIndex={0} onClick={() => navigate(`/lab/${o.id}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/lab/${o.id}`)}>
                  <td data-l="Ref">
                    <span className="code">{o.ref}</span> {o.priority === 'urgent' && <Pill tone="bad">Urgent</Pill>}
                  </td>
                  <td data-l="Patient">
                    <b>{o.patient.name}</b>
                    <div className="meta">
                      {o.patient.mrNumber} · {ageSex(o.patient)}
                    </div>
                  </td>
                  <td data-l="Tests">{o.items.filter((i) => i.status !== 'cancelled').map((i) => i.code).join(', ')}</td>
                  <td data-l="Ordered" className="nw">
                    {fmtDateTime(o.createdAt)}
                    {o.doctor && <div className="meta">{o.doctor.name}</div>}
                  </td>
                  <td data-l="Bill">{o.admissionId ? <Pill tone="muted">Inpatient</Pill> : o.billed ? <Pill tone="info">Billed</Pill> : <Pill tone="warn">Not billed</Pill>}</td>
                  <td data-l="Stage">
                    <LabPill status={o.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.items.length && <Empty title="Nothing here">{status === 'active' ? 'New orders from doctors and the desk appear here.' : 'No orders at this stage.'}</Empty>}
          {!data && !error && <div className="skeleton" style={{ margin: 16 }} />}
        </div>
        {data && <Pager page={data.page} pages={data.pages} total={data.total} noun="orders" onPage={setPage} />}
      </section>
      <LabOrderDialog open={ordering} onClose={(o) => (setOrdering(false), o && navigate(`/lab/${o.id}`))} />
    </>
  );
}

/** Choose tests for a patient. Used by the lab desk, the consultation and the ward. */
export function LabOrderDialog({ open, onClose, patient: given, encounterId, admissionId }) {
  const ui = useUi();
  const tests = useAsync(() => (open ? api.get('/lab/tests') : Promise.resolve(null)), [open]);
  const [patient, setPatient] = useState(given ?? null);
  const [chosen, setChosen] = useState([]);
  const [find, setFind] = useState('');
  const [priority, setPriority] = useState('routine');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setPatient(given ?? null);
      setChosen([]);
      setFind('');
      setPriority('routine');
      setNotes('');
      setErr('');
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = (tests.data ?? []).filter((t) => t.active && (!find || `${t.code} ${t.name} ${t.category}`.toLowerCase().includes(find.toLowerCase())));
  const total = (tests.data ?? []).filter((t) => chosen.includes(t.id)).reduce((s, t) => s + t.price, 0);
  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const save = async (e) => {
    e.preventDefault();
    if (!patient) return setErr('Find the patient first');
    setBusy(true);
    try {
      const o = await api.post('/lab/orders', { patientId: patient.id, testIds: chosen, priority, clinicalNotes: notes, encounterId, admissionId });
      ui.bump();
      ui.toast(`Lab order ${o.ref} sent${o.billed ? ' · added to a bill' : ''}`);
      onClose(o);
    } catch (x) {
      setErr(x.fields?.testIds || x.message);
    }
    setBusy(false);
  };
  return (
    <Dialog open={open} onClose={() => onClose()} label="Order lab tests" wide>
      <form className="pad stack" onSubmit={save} noValidate>
        <h2 style={{ fontSize: 20 }}>Order lab tests</h2>
        {!given && <PatientPicker value={patient} onChange={setPatient} />}
        {tests.data && !tests.data.length && <div className="banner">The clinic has no tests yet. An admin can add them under Laboratory → Tests &amp; prices.</div>}
        <Field label="Find a test">{(p) => <input {...p} className="in" value={find} onChange={(e) => setFind(e.target.value)} placeholder="e.g. CBC, sugar, liver" />}</Field>
        <div className="pickgrid checklist">
          {list.map((t) => (
            <label key={t.id} aria-checked={chosen.includes(t.id)}>
              <input type="checkbox" checked={chosen.includes(t.id)} onChange={() => toggle(t.id)} />
              <span className="grow">
                <b style={{ color: 'var(--ink)' }}>{t.code}</b> {t.name}
                <span className="meta" style={{ display: 'block' }}>
                  {t.sampleType} · {pkr(t.price)}
                </span>
              </span>
            </label>
          ))}
        </div>
        <div className="row">
          <Field label="Priority">
            {(p) => (
              <select {...p} className="in" value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="routine">Routine</option>
                <option value="urgent">Urgent</option>
              </select>
            )}
          </Field>
          <Field label="Clinical notes for the lab (optional)" className="grow">{(p) => <input {...p} className="in" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Fever 5 days, ?dengue" />}</Field>
        </div>
        {err && (
          <div className="banner err" role="alert">
            {err}
          </div>
        )}
        <div className="row">
          <span className="grow meta">
            {chosen.length} test{chosen.length === 1 ? '' : 's'} · {pkr(total)}
            {admissionId ? ' · charged to the admission' : ''}
          </span>
          <button type="button" className="btn" onClick={() => onClose()}>
            Cancel
          </button>
          <button className="btn pri" disabled={busy || !chosen.length}>
            {busy ? 'Sending…' : 'Send to lab'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** One lab order: collect, enter results (flags as you type), verify, print. */
export function LabOrderPage({ params: [id] }) {
  const ui = useUi();
  const { user, brand } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const { data: o, error, reload } = useAsync(() => api.get(`/lab/orders/${id}`), [id, ui.version]);
  const [vals, setVals] = useState({});
  const [comments, setComments] = useState({});
  const [busy, setBusy] = useState(false);
  const [printing, print] = usePrint();
  useEffect(() => {
    if (!o) return;
    setVals(Object.fromEntries(o.items.flatMap((i) => i.results.map((r) => [`${i.id}|${r.name}`, r.value]))));
    setComments(Object.fromEntries(o.items.map((i) => [i.id, i.comment])));
  }, [o]);
  if (error)
    return (
      <Layout title="Lab order">
        <ErrorBanner error={error} onRetry={reload} />
      </Layout>
    );
  if (!o)
    return (
      <Layout title="Lab order">
        <div className="skeleton" />
      </Layout>
    );
  const act = async (fn, msg) => {
    setBusy(true);
    try {
      await fn();
      ui.bump();
      if (msg) ui.toast(msg);
    } catch (e) {
      ui.toast(e.message);
    }
    setBusy(false);
  };
  const editable = can('lab.edit') && !['ordered', 'cancelled'].includes(o.status);
  const saveResults = () =>
    act(
      () =>
        api.put(`/lab/orders/${o.id}/results`, {
          items: o.items.filter((i) => !['verified', 'cancelled'].includes(i.status)).map((i) => ({ itemId: i.id, comment: comments[i.id] ?? '', results: i.parameters.map((p) => ({ name: p.name, value: vals[`${i.id}|${p.name}`] ?? '' })) })),
        }),
      'Results saved',
    );
  const liveFlag = (p, v) => {
    if (!v) return '';
    if (p.kind === 'choice') return p.refText && v !== p.refText ? 'A' : '';
    if (p.kind !== 'number') return '';
    const m = /^([\d.]+)\s*[–-]\s*([\d.]+)/.exec(p.refText || '');
    const n = Number(v);
    if (!m || !Number.isFinite(n)) return '';
    return n < Number(m[1]) ? 'L' : n > Number(m[2]) ? 'H' : '';
  };
  return (
    <Layout title={`${o.ref} · ${o.patient.name}`} sub={`${o.items.filter((i) => i.status !== 'cancelled').map((i) => i.name).join(', ')}`}>
      <div className="stack">
        <div className="row">
          <Link to="/lab" className="btn sm ghost" style={{ paddingLeft: 4 }}>
            <Icon d={ICONS.back} size={16} /> Worklist
          </Link>
          <LabPill status={o.status} />
          {o.priority === 'urgent' && <Pill tone="bad">Urgent</Pill>}
          <span className="grow" />
          {o.status === 'ordered' && can('lab.edit') && (
            <button className="btn pri" disabled={busy} onClick={() => act(() => api.post(`/lab/orders/${o.id}/collect`), 'Sample collected')}>
              Collect sample
            </button>
          )}
          {o.items.some((i) => i.status === 'resulted') && can('lab.edit') && (
            <button className="btn pri" disabled={busy} onClick={() => act(() => api.post(`/lab/orders/${o.id}/verify`), 'Report verified')}>
              Verify results
            </button>
          )}
          {o.items.some((i) => i.status === 'verified') && (
            <button className="btn" onClick={() => api.post(`/lab/orders/${o.id}/printed`, { via: 'print' }).finally(print)}>
              <Icon d={ICONS.print} size={16} /> Print report
            </button>
          )}
        </div>
        <section className="card pad">
          <dl className="kv">
            <dt>Patient</dt>
            <dd>
              <Link to={`/patients/${o.patient.id}`}>{o.patient.name}</Link> · {o.patient.mrNumber} · {ageSex(o.patient)} <Alerts patient={o.patient} compact />
            </dd>
            <dt>Ordered</dt>
            <dd>
              {fmtDateTime(o.createdAt)} by {o.orderedBy}
              {o.doctor ? ` · ${o.doctor.name}` : ''}
            </dd>
            <dt>Sample</dt>
            <dd>{o.sampleId ? `${o.sampleId} · collected ${fmtDateTime(o.collectedAt)} by ${o.collectedBy}` : 'Not collected yet'}</dd>
            {o.clinicalNotes && (
              <>
                <dt>Clinical notes</dt>
                <dd>{o.clinicalNotes}</dd>
              </>
            )}
            <dt>Bill</dt>
            <dd>{o.admissionId ? 'Charged to the admission' : o.billed ? `On a bill · ${pkr(o.total)}` : 'Not billed yet'}</dd>
          </dl>
        </section>
        {o.items.map((i) => (
          <section key={i.id} className="card">
            <div className="h">
              <h2>
                {i.code} · {i.name}
              </h2>
              <span className="row" style={{ gap: 8 }}>
                <span className="meta">{i.sampleType}</span>
                <Pill tone={{ ordered: 'warn', resulted: 'strong', verified: 'ok', cancelled: 'muted' }[i.status]}>{{ ordered: 'Awaiting result', resulted: 'Ready to verify', verified: `Verified by ${i.verifiedBy}`, cancelled: 'Cancelled' }[i.status]}</Pill>
              </span>
            </div>
            <div className="scroll">
              <table className="resgrid">
                <thead>
                  <tr>
                    <th>Parameter</th>
                    <th>Result</th>
                    <th>Unit</th>
                    <th>Reference</th>
                    <th>Flag</th>
                  </tr>
                </thead>
                <tbody>
                  {i.parameters.map((p) => {
                    const key = `${i.id}|${p.name}`;
                    const v = vals[key] ?? '';
                    const flag = i.status === 'verified' ? i.results.find((r) => r.name === p.name)?.flag : liveFlag(p, v);
                    const locked = !editable || i.status === 'verified' || i.status === 'cancelled';
                    return (
                      <tr key={p.name}>
                        <td>{p.name}</td>
                        <td>
                          {locked ? (
                            <b className={flag ? `flag-${flag}` : ''}>{v || '—'}</b>
                          ) : p.kind === 'choice' ? (
                            <select className="in" aria-label={p.name} value={v} onChange={(e) => setVals({ ...vals, [key]: e.target.value })}>
                              <option value="">Choose</option>
                              {p.choices.map((c) => (
                                <option key={c}>{c}</option>
                              ))}
                            </select>
                          ) : (
                            <input className="in" aria-label={p.name} inputMode={p.kind === 'number' ? 'decimal' : undefined} value={v} onChange={(e) => setVals({ ...vals, [key]: e.target.value })} />
                          )}
                        </td>
                        <td className="meta">{p.unit}</td>
                        <td className="meta">{p.refText}</td>
                        <td>{flag ? <b className={`flag-${flag}`}>{flag === 'A' ? 'Abnormal' : flag === 'H' ? 'High' : 'Low'}</b> : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {editable && i.status !== 'verified' && i.status !== 'cancelled' ? (
              <div className="pad" style={{ paddingTop: 0 }}>
                <Field label="Comment (optional)">{(p) => <input {...p} className="in" value={comments[i.id] ?? ''} onChange={(e) => setComments({ ...comments, [i.id]: e.target.value })} />}</Field>
              </div>
            ) : (
              i.comment && <p className="pad meta" style={{ margin: 0, paddingTop: 0 }}>Comment: {i.comment}</p>
            )}
          </section>
        ))}
        {editable && o.items.some((i) => !['verified', 'cancelled'].includes(i.status)) && (
          <div className="row card pad" style={{ position: 'sticky', bottom: 12, boxShadow: 'var(--shr)' }}>
            <span className="meta grow">A test is ready to verify once every result is in. Flags are worked out from the reference ranges.</span>
            <button className="btn pri" disabled={busy} onClick={saveResults}>
              Save results
            </button>
          </div>
        )}
        {o.status === 'ordered' && <p className="meta">Collect the sample to start entering results.</p>}
      </div>
      {printing && <LabReport order={o} brand={brand} />}
    </Layout>
  );
}

const blankParam = () => ({ name: '', unit: '', kind: 'number', refLow: '', refHigh: '', refText: '', choices: [], normalChoice: '' });

function Tests() {
  const ui = useUi();
  const { data, error, reload } = useAsync(() => api.get('/lab/tests'), [ui.version]);
  const [edit, setEdit] = useState(null);
  const [find, setFind] = useState('');
  const loadStandard = async () => {
    try {
      const r = await api.post('/lab/tests/standard');
      ui.bump();
      ui.toast(r.added ? `${r.added} standard tests added. Check their prices.` : 'All standard tests are already in the menu');
    } catch (e) {
      ui.toast(e.message);
    }
  };
  const rows = useMemo(() => (data ?? []).filter((t) => !find || `${t.code} ${t.name} ${t.category}`.toLowerCase().includes(find.toLowerCase())), [data, find]);
  return (
    <>
      <div className="row">
        <SearchBox value={find} onChange={setFind} placeholder="Code, name or category" />
        <span className="row" style={{ alignSelf: 'flex-end' }}>
          <button className="btn" onClick={loadStandard}>
            Add standard tests
          </button>
          <button className="btn navy" onClick={() => setEdit({ code: '', name: '', category: '', sampleType: 'Blood', price: '', turnaroundHours: 24, parameters: [blankParam()] })}>
            <Icon d={ICONS.plus} size={16} /> New test
          </button>
        </span>
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      <section className="card">
        <div className="scroll">
          <table className="stackt">
            <thead>
              <tr>
                <th>Code</th>
                <th>Test</th>
                <th>Sample</th>
                <th>Parameters</th>
                <th>Ready in</th>
                <th className="num">Price</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className="click" tabIndex={0} onClick={() => setEdit(t)} onKeyDown={(e) => e.key === 'Enter' && setEdit(t)}>
                  <td data-l="Code">
                    <span className="code">{t.code}</span>
                  </td>
                  <td data-l="Test">
                    <b>{t.name}</b> {!t.active && <Pill tone="muted">Hidden</Pill>}
                    <div className="meta">{t.category}</div>
                  </td>
                  <td data-l="Sample">{t.sampleType}</td>
                  <td data-l="Parameters">{t.parameters.length}</td>
                  <td data-l="Ready in">{t.turnaroundHours} h</td>
                  <td data-l="Price" className="num">
                    {pkr(t.price)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.length && <Empty title="No tests yet">Add the standard tests (CBC, sugar, liver, kidney, lipids, thyroid, urine, dengue and more), then set your prices.</Empty>}
        </div>
      </section>
      <TestDialog test={edit} onClose={() => setEdit(null)} />
    </>
  );
}

function TestDialog({ test, onClose }) {
  const ui = useUi();
  const [v, setV] = useState(null);
  const [errors, setErrors] = useState({});
  useEffect(() => {
    setErrors({});
    setV(test ? { ...test, parameters: test.parameters.map((p) => ({ ...blankParam(), ...p, refLow: p.refLow ?? '', refHigh: p.refHigh ?? '', choices: p.choices ?? [] })) } : null);
  }, [test]);
  if (!v) return <Dialog open={false} onClose={onClose} label="Lab test" />;
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const setP = (i, k, val) => setV({ ...v, parameters: v.parameters.map((p, j) => (j === i ? { ...p, [k]: val } : p)) });
  const save = async (e) => {
    e.preventDefault();
    const body = { ...v, parameters: v.parameters.filter((p) => p.name.trim()).map((p) => ({ ...p, choices: p.kind === 'choice' ? p.choices : [] })) };
    delete body.id;
    try {
      if (test.id) await api.patch(`/lab/tests/${test.id}`, body);
      else await api.post('/lab/tests', body);
      ui.bump();
      ui.toast('Test saved');
      onClose();
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
    }
  };
  return (
    <Dialog open onClose={onClose} label="Lab test" wide>
      <form className="pad stack" onSubmit={save} noValidate>
        <h2 style={{ fontSize: 20 }}>{test.id ? `Edit ${test.code}` : 'New lab test'}</h2>
        <div className="formgrid">
          <Field label="Code" error={errors.code}>{(p) => <input {...p} className="in" value={v.code} onChange={set('code')} placeholder="CBC" />}</Field>
          <Field label="Name" error={errors.name} className="span2">{(p) => <input {...p} className="in" value={v.name} onChange={set('name')} />}</Field>
          <Field label="Category">{(p) => <input {...p} className="in" value={v.category} onChange={set('category')} placeholder="Haematology" />}</Field>
          <Field label="Sample">
            {(p) => (
              <select {...p} className="in" value={v.sampleType} onChange={set('sampleType')}>
                {['Blood', 'Serum', 'Plasma', 'Urine', 'Stool', 'Swab', 'Sputum', 'Other'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Price" error={errors.price}>{(p) => <input {...p} className="in" type="number" min="0" value={v.price} onChange={set('price')} />}</Field>
          <Field label="Ready in (hours)">{(p) => <input {...p} className="in" type="number" min="0" value={v.turnaroundHours} onChange={set('turnaroundHours')} />}</Field>
          {test.id && (
            <label className="row" style={{ gap: 8, alignSelf: 'flex-end', minHeight: 40 }}>
              <input type="checkbox" checked={v.active !== false} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Offered
            </label>
          )}
        </div>
        <b style={{ color: 'var(--ink)' }}>Parameters</b>
        {errors.parameters && <span className="err">{errors.parameters}</span>}
        <div className="scroll">
          <table className="resgrid">
            <thead>
              <tr>
                <th>Name</th>
                <th>Type</th>
                <th>Unit</th>
                <th>Normal from</th>
                <th>Normal to</th>
                <th>Choices (comma) / normal</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {v.parameters.map((p, i) => (
                <tr key={i}>
                  <td><input className="in" aria-label="Parameter name" value={p.name} onChange={(e) => setP(i, 'name', e.target.value)} /></td>
                  <td>
                    <select className="in" aria-label="Type" value={p.kind} onChange={(e) => setP(i, 'kind', e.target.value)}>
                      <option value="number">Number</option>
                      <option value="choice">Choice</option>
                      <option value="text">Text</option>
                    </select>
                  </td>
                  <td><input className="in" aria-label="Unit" value={p.unit} onChange={(e) => setP(i, 'unit', e.target.value)} style={{ width: 90 }} /></td>
                  <td><input className="in" aria-label="Normal from" type="number" step="any" disabled={p.kind !== 'number'} value={p.refLow} onChange={(e) => setP(i, 'refLow', e.target.value)} style={{ width: 90 }} /></td>
                  <td><input className="in" aria-label="Normal to" type="number" step="any" disabled={p.kind !== 'number'} value={p.refHigh} onChange={(e) => setP(i, 'refHigh', e.target.value)} style={{ width: 90 }} /></td>
                  <td>
                    {p.kind === 'choice' && (
                      <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                        <input className="in" aria-label="Choices" value={p.choices.join(', ')} onChange={(e) => setP(i, 'choices', e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} placeholder="Negative, Positive" />
                        <input className="in" aria-label="Normal choice" value={p.normalChoice} onChange={(e) => setP(i, 'normalChoice', e.target.value)} placeholder="Negative" style={{ width: 120 }} />
                      </span>
                    )}
                  </td>
                  <td>
                    <button type="button" className="btn sm ghost danger" aria-label={`Remove ${p.name || 'parameter'}`} onClick={() => setV({ ...v, parameters: v.parameters.filter((_, j) => j !== i) })}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setV({ ...v, parameters: [...v.parameters, blankParam()] })}>
          <Icon d={ICONS.plus} size={15} /> Add parameter
        </button>
        {errors.form && <div className="banner err">{errors.form}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri">Save test</button>
        </div>
      </form>
    </Dialog>
  );
}
