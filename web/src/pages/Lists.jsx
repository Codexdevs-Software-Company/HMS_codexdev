import { useEffect, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useUi } from '../lib/context.jsx';
import { useAsync, useDebounced } from '../lib/hooks.js';
import { fmtDay, fmtDateTime, relTime, STATUS, ymd, ageSex } from '../lib/format.js';
import { useAuth } from '../lib/context.jsx';
import { useRouter } from '../lib/router.jsx';
import { PatientForm } from '../features/PatientForm.jsx';
import { Layout } from '../components/Layout.jsx';
import { StatusPill, SearchBox, Pager, Empty, ErrorBanner, Field, Alerts } from '../components/ui.jsx';

/* ---------------- Appointments ---------------- */
const AP_DEFAULT = { q: '', range: 'upcoming', status: 'any', doctor: 'all' };

export function Appointments() {
  const ui = useUi();
  const [f, setF] = useState(AP_DEFAULT);
  const [page, setPage] = useState(1);
  const q = useDebounced(f.q);
  const docs = useAsync(() => api.get('/doctors'), []);
  const params = { ...f, q, page, limit: 20 };
  const { data, error, reload } = useAsync(() => api.get(`/appointments${qs(params)}`), [q, f.range, f.status, f.doctor, page, ui.version]);
  useEffect(() => setPage(1), [q, f.range, f.status, f.doctor]);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const dirty = JSON.stringify(f) !== JSON.stringify(AP_DEFAULT);

  const exportCsv = async () => {
    try {
      await api.download(`/appointments/export.csv${qs({ ...f, q })}`, `appointments-${ymd()}.csv`);
      ui.toast('CSV downloaded');
    } catch (e) {
      ui.toast(e.message);
    }
  };

  return (
    <Layout title="Appointments" sub="Search, filter and manage every appointment.">
      <div className="stack">
        <div className="row">
          <SearchBox value={f.q} onChange={set('q')} placeholder="Patient, phone, email or BK- ref" />
          <Field label="Dates">
            {(p) => (
              <select {...p} className="in" value={f.range} onChange={set('range')}>
                <option value="today">Today</option>
                <option value="upcoming">Upcoming</option>
                <option value="past30">Last 30 days</option>
                <option value="all">All dates</option>
              </select>
            )}
          </Field>
          <Field label="Status">
            {(p) => (
              <select {...p} className="in" value={f.status} onChange={set('status')}>
                <option value="any">Any status</option>
                <option value="decide">Needs a decision</option>
                {Object.entries(STATUS).map(([k, [l]]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Doctor">
            {(p) => (
              <select {...p} className="in" value={f.doctor} onChange={set('doctor')}>
                <option value="all">All doctors</option>
                {docs.data?.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <span className="row" style={{ alignSelf: 'flex-end' }}>
            {dirty && (
              <button className="btn ghost" onClick={() => setF(AP_DEFAULT)}>
                Reset filters
              </button>
            )}
            <button className="btn" onClick={exportCsv}>
              Export CSV
            </button>
          </span>
        </div>
        <ErrorBanner error={error} onRetry={reload} />
        <section className="card">
          <div className="scroll">
            <table className="stackt">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Time</th>
                  <th>Patient</th>
                  <th>Treatment</th>
                  <th>Doctor</th>
                  <th>Source</th>
                  <th>Status</th>
                  <th>Ref</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((a) => (
                  <tr key={a.id} className="click" tabIndex={0} onClick={() => ui.openAppointment(a.id)} onKeyDown={(e) => e.key === 'Enter' && ui.openAppointment(a.id)}>
                    <td data-l="Date" className="nw">
                      {fmtDay(a.date)}
                    </td>
                    <td data-l="Time" className="nw">
                      {a.time}
                    </td>
                    <td data-l="Patient">
                      <b>{a.patient.name}</b>
                    </td>
                    <td data-l="Treatment">
                      {a.treatment.name}
                      {a.video ? ' · Video' : ''}
                    </td>
                    <td data-l="Doctor" className="nw">
                      {a.doctor.name}
                    </td>
                    <td data-l="Source">{a.source}</td>
                    <td data-l="Status">
                      <StatusPill status={a.status} /> {a.moveRequest && <span className="pill s-await">Asks to move</span>}
                    </td>
                    <td data-l="Ref">
                      <span className="code">{a.ref}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && !data.items.length && <Empty title="No appointments match">Try another date range, status or search.</Empty>}
            {!data && !error && <div className="skeleton" style={{ margin: 16 }} />}
          </div>
          {data && <Pager page={data.page} pages={data.pages} total={data.total} noun="appointments" onPage={setPage} />}
        </section>
      </div>
    </Layout>
  );
}

/* ---------------- Patients ---------------- */
export function Patients() {
  const ui = useUi();
  const { user } = useAuth();
  const { navigate } = useRouter();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q]);
  const { data, error, reload } = useAsync(() => api.get(`/patients${qs({ q, page })}`), [q, page, ui.version]);
  const [adding, setAdding] = useState(false);
  const open = (id) => navigate(`/patients/${id}`);

  return (
    <Layout title="Patients" sub="Registered patients with their MR numbers, alerts and visit history.">
      <div className="stack">
        <div className="row">
          <SearchBox value={search} onChange={setSearch} placeholder="Name, phone, CNIC or MR number" />
          {user?.permissions?.includes('patients.create') && !adding && (
            <button className="btn navy" style={{ alignSelf: 'flex-end' }} onClick={() => setAdding(true)}>
              Register patient
            </button>
          )}
        </div>
        {adding && (
          <PatientForm
            onCancel={() => setAdding(false)}
            onSaved={(p) => {
              ui.bump();
              ui.toast(`Registered · ${p.mrNumber}`);
              open(p.id);
            }}
          />
        )}
        <ErrorBanner error={error} onRetry={reload} />
        <section className="card">
          <div className="scroll">
            <table className="stackt">
              <thead>
                <tr>
                  <th>MR no.</th>
                  <th>Name</th>
                  <th>Age · sex</th>
                  <th>Phone</th>
                  <th>Alerts</th>
                  <th>Next visit</th>
                  <th className="num">Visits</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((p) => (
                  <tr key={p.id} className="click" tabIndex={0} onClick={() => open(p.id)} onKeyDown={(e) => e.key === 'Enter' && open(p.id)}>
                    <td data-l="MR no.">
                      <span className="code">{p.mrNumber || '—'}</span>
                    </td>
                    <td data-l="Name">
                      <b>{p.name}</b>
                      {p.guardianName && (
                        <div className="meta">
                          {p.guardianRelation === 'Husband' ? 'w/o' : p.guardianRelation === 'Guardian' ? 'c/o' : p.gender === 'Female' ? 'd/o' : 's/o'} {p.guardianName}
                        </div>
                      )}
                    </td>
                    <td data-l="Age · sex" className="nw">
                      {ageSex(p) || '—'}
                    </td>
                    <td data-l="Phone" className="nw">
                      {p.phone}
                    </td>
                    <td data-l="Alerts">
                      <Alerts patient={p} compact />
                    </td>
                    <td data-l="Next visit" className="nw">
                      {p.nextVisit ? `${fmtDay(p.nextVisit.date)} ${p.nextVisit.time}` : '—'}
                    </td>
                    <td data-l="Visits" className="num">
                      {p.visits}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && !data.items.length && <Empty title={q ? 'No patients match' : 'No patients yet'}>{q ? 'Try part of the name, the last digits of the phone, the CNIC or the MR number.' : 'Patients appear here when they book or staff register them.'}</Empty>}
            {!data && !error && <div className="skeleton" style={{ margin: 16 }} />}
          </div>
          {data && <Pager page={data.page} pages={data.pages} total={data.total} noun="patients" onPage={setPage} />}
        </section>
      </div>
    </Layout>
  );
}

/* ---------------- Activity log ---------------- */
export function Activity() {
  const ui = useUi();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, category]);
  const { data, error, reload } = useAsync(() => api.get(`/activity${qs({ q, category, page })}`), [q, category, page, ui.version]);

  const openRef = async (ref) => {
    try {
      const r = await api.get(`/appointments${qs({ q: ref, range: 'all', limit: 1 })}`);
      if (r.items[0]) ui.openAppointment(r.items[0].id);
    } catch (e) {
      ui.toast(e.message);
    }
  };

  return (
    <Layout title="Activity log" sub="Every sign-in and change, newest first. Kept for audit.">
      <div className="stack">
        <div className="row">
          <SearchBox value={search} onChange={setSearch} placeholder="Name, action (e.g. appointment.reject) or BK- ref" />
          <Field label="Area">
            {(p) => (
              <select {...p} className="in" value={category} onChange={(e) => setCategory(e.target.value)}>
                {(data?.categories ?? ['All']).map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            )}
          </Field>
          {(search || category !== 'All') && (
            <button className="btn ghost" style={{ alignSelf: 'flex-end' }} onClick={() => (setSearch(''), setCategory('All'))}>
              Reset filters
            </button>
          )}
        </div>
        <ErrorBanner error={error} onRetry={reload} />
        <section className="card">
          <div className="scroll">
            <table className="stackt">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>Action</th>
                  <th>Details</th>
                  <th>Ref</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((a) => (
                  <tr key={a.id}>
                    <td data-l="When" className="nw" title={fmtDateTime(a.at)}>
                      <b>{relTime(a.at)}</b>
                      <div className="meta">{fmtDateTime(a.at)}</div>
                    </td>
                    <td data-l="Who">{a.who}</td>
                    <td data-l="Action">
                      <b>{a.label}</b>
                      <div>
                        <span className="code" style={a.action === 'auth.failed' ? { color: 'var(--bad)' } : undefined}>
                          {a.action}
                        </span>
                      </div>
                    </td>
                    <td data-l="Details">{a.detail}</td>
                    <td data-l="Ref">
                      {a.ref ? (
                        <button className="btn sm ghost" onClick={() => openRef(a.ref)}>
                          <span className="code">{a.ref}</span>
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && !data.items.length && <Empty title="Nothing found">Try a name, an action code or a BK- reference.</Empty>}
            {!data && !error && <div className="skeleton" style={{ margin: 16 }} />}
          </div>
          {data && <Pager page={data.page} pages={data.pages} total={data.total} noun="entries" onPage={setPage} newer="Newer" older="Older" />}
        </section>
      </div>
    </Layout>
  );
}
