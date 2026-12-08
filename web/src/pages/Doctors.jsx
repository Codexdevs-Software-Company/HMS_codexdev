import { useState } from 'react';
import { api } from '../lib/api.js';
import { useUi, useAuth } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { initials, getCurrency, fmtDay, ymd } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Dialog, Field, ErrorBanner, Empty } from '../components/ui.jsx';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function Doctors() {
  const ui = useUi();
  const { user } = useAuth();
  // Manage = add/edit doctors and services; hours can also be changed with doctors.edit.
  const isAdmin = Boolean(user?.permissions?.includes('doctors.create'));
  const canHours = Boolean(user?.permissions?.includes('doctors.edit'));
  const { data, error, reload } = useAsync(() => Promise.all([api.get('/doctors'), api.get('/treatments')]), [ui.version]);
  const [hoursFor, setHoursFor] = useState(null);
  const [leaveFor, setLeaveFor] = useState(null);
  const [editDoc, setEditDoc] = useState(null);
  const [editTreat, setEditTreat] = useState(null);
  const [doctors, treatments] = data ?? [[], []];

  return (
    <Layout title="Doctors & services" sub={isAdmin ? 'Who patients can book, what they offer and when they work.' : 'Doctors’ working hours. Ask an admin to change profiles or treatments.'}>
      <div className="stack">
        <ErrorBanner error={error} onRetry={reload} />
        {isAdmin && (
          <div className="row">
            <button className="btn navy" onClick={() => setEditDoc({})}>
              Add doctor
            </button>
          </div>
        )}
        {!data ? (
          <div className="skeleton" />
        ) : !doctors.length ? (
          <Empty title="No doctors yet">Add a doctor and their weekly hours so patients can book.</Empty>
        ) : (
          <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))' }}>
            {doctors.map((d) => (
              <section key={d.id} className="card pad stack" style={{ gap: 10, opacity: d.active ? 1 : 0.6 }}>
                <div className="row">
                  {d.photoUrl ? (
                    <img className="av" src={api.url(d.photoUrl)} alt="" style={{ objectFit: 'cover' }} />
                  ) : (
                    <span className="av">{initials(d.name.replace(/^Dr\.?\s*/, ''))}</span>
                  )}
                  <div className="grow">
                    <b style={{ color: 'var(--ink)' }}>{d.name}</b>
                    <div className="meta">
                      {d.title || 'No title yet'} · {d.department}
                    </div>
                  </div>
                </div>
                <div className="row">
                  <span className={`pill ${!d.active ? 's-cancel' : d.onlineBooking ? 's-done' : 's-conf'}`}>{!d.active ? 'Inactive' : d.onlineBooking ? 'Online booking on' : 'Phone/desk only'}</span>
                </div>
                <div className="meta">
                  Weekly hours: <b style={{ color: 'var(--ink)', fontWeight: 500 }}>{d.hoursSummary}</b>
                </div>
                {d.leaves?.some((l) => l.to >= ymd()) && (
                  <div className="meta">
                    On leave:{' '}
                    <b style={{ color: 'var(--warn)', fontWeight: 600 }}>
                      {d.leaves
                        .filter((l) => l.to >= ymd())
                        .slice(0, 2)
                        .map((l) => (l.from === l.to ? fmtDay(l.from) : `${fmtDay(l.from)} – ${fmtDay(l.to)}`))
                        .join(', ')}
                    </b>
                  </div>
                )}
                <div className="row">
                  {canHours && (
                    <button className="btn sm" onClick={() => setHoursFor(d)}>
                      Weekly hours
                    </button>
                  )}
                  {canHours && (
                    <button className="btn sm" onClick={() => setLeaveFor(d)}>
                      Leave
                    </button>
                  )}
                  {isAdmin && (
                    <button className="btn sm ghost" onClick={() => setEditDoc(d)}>
                      Edit profile
                    </button>
                  )}
                </div>
              </section>
            ))}
          </div>
        )}
        <section className="card">
          <div className="h">
            <h2>Treatments</h2>
            {isAdmin && (
              <button className="btn sm" onClick={() => setEditTreat({})}>
                Add treatment
              </button>
            )}
          </div>
          <div className="scroll">
            <table className="stackt">
              <thead>
                <tr>
                  <th>Treatment</th>
                  <th>Department</th>
                  <th className="num">Minutes</th>
                  <th className="num">Fee ({getCurrency()})</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {treatments.map((t) => (
                  <tr key={t.id} style={{ opacity: t.active ? 1 : 0.6 }}>
                    <td data-l="Treatment">
                      <b>{t.name}</b>
                      {t.video ? ' · Video' : ''}
                    </td>
                    <td data-l="Department">{t.department}</td>
                    <td data-l="Minutes" className="num">
                      {t.minutes}
                    </td>
                    <td data-l="Fee" className="num">
                      {t.fee.toLocaleString('en-PK')}
                    </td>
                    <td>
                      {isAdmin && (
                        <button className="btn sm ghost" onClick={() => setEditTreat(t)}>
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <HoursDialog doctor={hoursFor} onClose={() => setHoursFor(null)} />
      <LeaveDialog doctor={leaveFor} onClose={() => setLeaveFor(null)} onChanged={setLeaveFor} />
      <DoctorDialog doctor={editDoc} onClose={() => setEditDoc(null)} />
      <TreatmentDialog treatment={editTreat} onClose={() => setEditTreat(null)} />
    </Layout>
  );
}

/** Days a doctor is away: no online or desk bookings and no walk-ins on those days. */
function LeaveDialog({ doctor, onClose, onChanged }) {
  const ui = useUi();
  const [v, setV] = useState({ from: '', to: '', reason: '' });
  const [errors, setErrors] = useState({});
  const close = () => {
    setV({ from: '', to: '', reason: '' });
    setErrors({});
    onClose();
  };
  const add = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post(`/doctors/${doctor.id}/leaves`, { ...v, to: v.to || v.from });
      setV({ from: '', to: '', reason: '' });
      setErrors({});
      onChanged(r.doctor);
      ui.bump();
      ui.toast(r.affected ? `Leave added · ${r.affected} booked patient${r.affected === 1 ? '' : 's'} on those days need moving` : 'Leave added');
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
    }
  };
  const remove = async (l) => {
    try {
      const r = await api.del(`/doctors/${doctor.id}/leaves/${l.from}`);
      onChanged(r.doctor);
      ui.bump();
      ui.toast('Leave removed');
    } catch (x) {
      ui.toast(x.message);
    }
  };
  const upcoming = (doctor?.leaves ?? []).filter((l) => l.to >= ymd());
  return (
    <Dialog open={Boolean(doctor)} onClose={close} label="Leave">
      {doctor && (
        <form className="pad stack" onSubmit={add} noValidate>
          <h2 style={{ fontSize: 20 }}>Leave · {doctor.name}</h2>
          <p className="meta" style={{ margin: 0 }}>
            Patients can’t book this doctor on these days, online or at the desk.
          </p>
          <div className="list card">
            {upcoming.length ? (
              upcoming.map((l) => (
                <div key={l.from} className="li" style={{ padding: '10px 14px' }}>
                  <span className="grow">
                    <b style={{ color: 'var(--ink)' }}>{l.from === l.to ? fmtDay(l.from) : `${fmtDay(l.from)} – ${fmtDay(l.to)}`}</b>
                    {l.reason && <span className="meta"> · {l.reason}</span>}
                  </span>
                  <button type="button" className="btn sm ghost danger" onClick={() => remove(l)}>
                    Remove
                  </button>
                </div>
              ))
            ) : (
              <p className="meta" style={{ padding: '10px 14px', margin: 0 }}>
                No leave planned.
              </p>
            )}
          </div>
          <div className="row">
            <Field label="From" error={errors.from}>{(p) => <input {...p} className="in" type="date" min={ymd()} value={v.from} onChange={(e) => setV({ ...v, from: e.target.value, to: v.to && v.to < e.target.value ? e.target.value : v.to })} />}</Field>
            <Field label="To" error={errors.to}>{(p) => <input {...p} className="in" type="date" min={v.from || ymd()} value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} />}</Field>
            <Field label="Reason (optional)" className="grow">{(p) => <input {...p} className="in" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} placeholder="e.g. Conference" />}</Field>
          </div>
          {errors.form && <div className="banner err">{errors.form}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={close}>
              Close
            </button>
            <button className="btn pri" disabled={!v.from}>
              Add leave
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function HoursDialog({ doctor, onClose }) {
  const ui = useUi();
  const [rows, setRows] = useState(null);
  const [slot, setSlot] = useState(20);
  const [err, setErr] = useState('');
  if (doctor && rows === null) {
    setRows(DAYS.map((_, day) => doctor.hours.find((h) => h.day === day) ?? { day, start: '', end: '' }));
    setSlot(doctor.slotMinutes);
  }
  const close = () => {
    setRows(null);
    setErr('');
    onClose();
  };
  const save = async (e) => {
    e.preventDefault();
    const hours = rows.filter((r) => r.start && r.end);
    if (hours.some((h) => h.start >= h.end)) return setErr('Each end time must be after its start time');
    try {
      await api.put(`/doctors/${doctor.id}/hours`, { hours, slotMinutes: Number(slot) });
      ui.bump();
      ui.toast('Weekly hours saved');
      close();
    } catch (e2) {
      setErr(e2.message);
    }
  };
  const setRow = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <Dialog open={Boolean(doctor)} onClose={close} label="Weekly hours">
      {rows && (
        <form className="pad stack" onSubmit={save}>
          <h2 style={{ fontSize: 20 }}>Weekly hours · {doctor.name}</h2>
          {[1, 2, 3, 4, 5, 6, 0].map((i) => (
            <div key={i} className="row">
              <b style={{ width: 44, color: 'var(--ink)' }}>{DAYS[i]}</b>
              <input className="in" type="time" aria-label={`${DAYS[i]} start`} value={rows[i].start} onChange={(e) => setRow(i, 'start', e.target.value)} />
              <span>to</span>
              <input className="in" type="time" aria-label={`${DAYS[i]} end`} value={rows[i].end} onChange={(e) => setRow(i, 'end', e.target.value)} />
              {(rows[i].start || rows[i].end) && (
                <button type="button" className="btn sm ghost" onClick={() => setRows((r) => r.map((x, j) => (j === i ? { ...x, start: '', end: '' } : x)))}>
                  Not working
                </button>
              )}
            </div>
          ))}
          <div className="row">
            <button type="button" className="btn sm" onClick={() => setRows(rows.map((r) => (r.day >= 2 && r.day <= 5 ? { ...rows[1], day: r.day } : r)))}>
              Copy Monday to Tue–Fri
            </button>
            <Field label="Start times every (minutes)">{(p) => <input {...p} className="in" type="number" min="5" max="120" value={slot} onChange={(e) => setSlot(e.target.value)} />}</Field>
          </div>
          {err && <div className="banner err">{err}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn pri">Save hours</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function DoctorDialog({ doctor, onClose }) {
  const ui = useUi();
  const [v, setV] = useState(null);
  const [errors, setErrors] = useState({});
  if (doctor && v === null) setV({ name: '', title: '', department: '', qualifications: '', registrationNo: '', bio: '', onlineBooking: true, active: true, ...doctor });
  const close = () => {
    setV(null);
    setErrors({});
    onClose();
  };
  const save = async (e) => {
    e.preventDefault();
    const body = { name: v.name, title: v.title, department: v.department, qualifications: v.qualifications, registrationNo: v.registrationNo, bio: v.bio, onlineBooking: v.onlineBooking, active: v.active };
    try {
      if (doctor.id) await api.patch(`/doctors/${doctor.id}`, body);
      else await api.post('/doctors', body);
      ui.bump();
      ui.toast('Doctor saved');
      close();
    } catch (err) {
      setErrors({ ...err.fields, form: err.message });
    }
  };
  const set = (k) => (e) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <Dialog open={Boolean(doctor)} onClose={close} label="Doctor profile">
      {v && (
        <form className="pad stack" onSubmit={save} noValidate>
          <h2 style={{ fontSize: 20 }}>{doctor.id ? 'Edit profile' : 'Add doctor'}</h2>
          <div className="row">
            <Field label="Name" error={errors.name} className="grow">{(p) => <input {...p} className="in" value={v.name} onChange={set('name')} />}</Field>
            <Field label="Title" className="grow">{(p) => <input {...p} className="in" value={v.title} onChange={set('title')} placeholder="Family physician" />}</Field>
          </div>
          <div className="row">
            <Field label="Department" className="grow">{(p) => <input {...p} className="in" value={v.department} onChange={set('department')} />}</Field>
            <Field label="PMDC Reg. No." className="grow">{(p) => <input {...p} className="in" value={v.registrationNo} onChange={set('registrationNo')} />}</Field>
          </div>
          <Field label="Qualifications">{(p) => <input {...p} className="in" value={v.qualifications} onChange={set('qualifications')} />}</Field>
          <Field label="Biography">{(p) => <textarea {...p} className="in" rows={3} value={v.bio} onChange={set('bio')} />}</Field>
          {doctor.id ? <PhotoField doctor={doctor} /> : <p className="note">You can add a photo after saving.</p>}
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={v.onlineBooking} onChange={set('onlineBooking')} /> Patients can book this doctor online
          </label>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={v.active} onChange={set('active')} /> Active (shown on the website and bookable)
          </label>
          {errors.form && <div className="banner err">{errors.form}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn pri">Save</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function TreatmentDialog({ treatment, onClose }) {
  const ui = useUi();
  const [v, setV] = useState(null);
  const [errors, setErrors] = useState({});
  if (treatment && v === null) setV({ name: '', department: '', description: '', minutes: 20, fee: 0, video: false, active: true, ...treatment });
  const close = () => {
    setV(null);
    setErrors({});
    onClose();
  };
  const save = async (e) => {
    e.preventDefault();
    const body = { name: v.name, department: v.department, description: v.description, minutes: Number(v.minutes), fee: Number(v.fee), video: v.video, active: v.active };
    try {
      if (treatment.id) await api.patch(`/treatments/${treatment.id}`, body);
      else await api.post('/treatments', body);
      ui.bump();
      ui.toast('Treatment saved');
      close();
    } catch (err) {
      setErrors({ ...err.fields, form: err.message });
    }
  };
  const set = (k) => (e) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <Dialog open={Boolean(treatment)} onClose={close} label="Treatment">
      {v && (
        <form className="pad stack" onSubmit={save} noValidate>
          <h2 style={{ fontSize: 20 }}>{treatment.id ? 'Edit treatment' : 'Add treatment'}</h2>
          <div className="row">
            <Field label="Name" error={errors.name} className="grow">{(p) => <input {...p} className="in" value={v.name} onChange={set('name')} />}</Field>
            <Field label="Department" className="grow">{(p) => <input {...p} className="in" value={v.department} onChange={set('department')} />}</Field>
          </div>
          <div className="row">
            <Field label="Minutes" error={errors.minutes}>{(p) => <input {...p} className="in" type="number" min="5" value={v.minutes} onChange={set('minutes')} />}</Field>
            <Field label={`Fee (${getCurrency()})`} error={errors.fee}>{(p) => <input {...p} className="in" type="number" min="0" value={v.fee} onChange={set('fee')} />}</Field>
          </div>
          <Field label="Short description (shown on the website)" error={errors.description}>{(p) => <input {...p} className="in" value={v.description} onChange={set('description')} maxLength={300} />}</Field>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={v.video} onChange={set('video')} /> Video call
          </label>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={v.active} onChange={set('active')} /> Active
          </label>
          {errors.form && <div className="banner err">{errors.form}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn pri">Save</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** Doctor photo for the clinic website (PNG, JPG or WebP, up to 1 MB). */
function PhotoField({ doctor }) {
  const ui = useUi();
  const [url, setUrl] = useState(doctor.photoUrl);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn) => {
    setBusy(true);
    setErr('');
    try {
      const d = await fn();
      setUrl(d.photoUrl);
      ui.bump();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };
  return (
    <div className="row" style={{ gap: 12 }}>
      {url ? <img src={api.url(url)} alt="" style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover' }} /> : <span className="av" style={{ width: 64, height: 64, fontSize: 18 }}>{initials(doctor.name.replace(/^Dr\.?\s*/, ''))}</span>}
      <span className="stack" style={{ gap: 4 }}>
        <label className="btn sm" style={{ cursor: 'pointer' }}>
          {busy ? 'Uploading…' : url ? 'Replace photo' : 'Add photo'}
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => e.target.files[0] && run(() => api.upload(`/doctors/${doctor.id}/photo`, e.target.files[0]))} />
        </label>
        {url && (
          <button type="button" className="btn sm ghost" onClick={() => run(() => api.del(`/doctors/${doctor.id}/photo`))}>
            Remove photo
          </button>
        )}
        {err ? <span className="err">{err}</span> : <span className="note">PNG, JPG or WebP, up to 1 MB.</span>}
      </span>
    </div>
  );
}
