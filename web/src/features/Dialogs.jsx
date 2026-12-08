import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useUi } from '../lib/context.jsx';
import { useAsync, useDebounced } from '../lib/hooks.js';
import { ymd, SOURCES, pkr } from '../lib/format.js';
import { Dialog, Field } from '../components/ui.jsx';

export function RejectDialog({ open, onClose, onConfirm }) {
  const [reason, setReason] = useState('No free time that day');
  return (
    <Dialog open={open} onClose={onClose} label="Reject request">
      <form
        className="pad stack"
        onSubmit={(e) => {
          e.preventDefault();
          onClose();
          onConfirm(reason);
        }}
      >
        <h2 style={{ fontSize: 20 }}>Reject this request?</h2>
        <p>The patient sees this in their account and gets a message.</p>
        <Field label="Reason">
          {(p) => (
            <select {...p} className="in" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option>No free time that day</option>
              <option>Doctor unavailable</option>
              <option>Duplicate request</option>
              <option>Other</option>
            </select>
          )}
        </Field>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>
            Back
          </button>
          <button className="btn danger" style={{ borderColor: 'var(--bad)' }}>
            Reject request
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** New booking for patients on the phone or at the desk. Mounted once in App. */
export function BookingDialog() {
  const ui = useUi();
  const prefill = ui.booking;
  const open = prefill !== null;
  const catalog = useAsync(() => (open ? Promise.all([api.get('/doctors'), api.get('/treatments')]) : Promise.resolve(null)), [open]);
  const [doctors, treatments] = catalog.data ?? [[], []];

  const [patient, setPatient] = useState(null);
  const [query, setQuery] = useState('');
  const [isNew, setIsNew] = useState(false);
  const [np, setNp] = useState({ name: '', phone: '' });
  const [form, setForm] = useState({ doctorId: '', treatmentId: '', date: ymd(), time: '', source: 'Phone', note: '' });
  const [free, setFree] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const dq = useDebounced(query, 200);
  const [matches, setMatches] = useState([]);

  // Reset every time the dialog opens, applying any prefill.
  useEffect(() => {
    if (!open) return;
    setPatient(prefill.patient ?? null);
    setQuery('');
    setIsNew(false);
    setNp({ name: '', phone: '' });
    setErrors({});
    setForm({ doctorId: prefill.doctorId ?? '', treatmentId: '', date: prefill.date ?? ymd(), time: prefill.time ?? '', source: 'Phone', note: '' });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeDoctors = doctors.filter((d) => d.active);
  useEffect(() => {
    if (!open || form.doctorId || !activeDoctors.length) return;
    // Default to a doctor who works on the chosen day, so the first suggestion has free times.
    const day = new Date(`${form.date}T00:00:00`).getDay();
    const pick = activeDoctors.find((d) => d.hours?.some((h) => h.day === day)) ?? activeDoctors[0];
    setForm((f) => ({ ...f, doctorId: pick.id }));
  }, [open, activeDoctors.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const doctor = activeDoctors.find((d) => d.id === form.doctorId);
  const offered = useMemo(() => treatments.filter((t) => t.active && (!doctor?.treatments?.length || doctor.treatments.includes(t.id))), [treatments, doctor]);
  useEffect(() => {
    if (offered.length && !offered.some((t) => t.id === form.treatmentId)) setForm((f) => ({ ...f, treatmentId: offered[0].id }));
  }, [offered]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !form.doctorId || !form.date) return;
    let live = true;
    setFree(null);
    api.get(`/schedule/free${qs({ doctor: form.doctorId, date: form.date })}`).then(
      (r) => {
        if (!live) return;
        setFree(r.free);
        setForm((f) => ({ ...f, time: r.free.includes(f.time) ? f.time : r.free[0] ?? '' }));
      },
      () => live && setFree([]),
    );
    return () => {
      live = false;
    };
  }, [open, form.doctorId, form.date]);

  useEffect(() => {
    if (dq.trim().length < 2) return setMatches([]);
    api.get(`/patients${qs({ q: dq, limit: 6 })}`).then((r) => setMatches(r.items), () => setMatches([]));
  }, [dq]);

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!patient && !isNew) errs.patient = 'Find the patient, or add a new one';
    if (isNew && np.name.trim().length < 2) errs.name = 'Enter the patient’s full name';
    if (isNew && !/^(\+92|92|0)?3\d{9}$/.test(np.phone.replace(/[^\d+]/g, ''))) errs.phone = 'Enter a valid mobile number, e.g. 0300 1234567';
    if (!form.time) errs.time = 'Choose a time';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const a = await api.post('/appointments', { ...(isNew ? { newPatient: np } : { patientId: patient.id }), ...form, note: form.note || undefined });
      ui.closeBooking();
      ui.bump();
      ui.toast(`Appointment added · ${a.ref}`);
    } catch (err) {
      setErrors({ ...err.fields, form: err.message });
    } finally {
      setBusy(false);
    }
  };

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <Dialog open={open} onClose={ui.closeBooking} label="New booking">
      <form className="pad stack" onSubmit={submit} noValidate>
        <div>
          <h2 style={{ fontSize: 20 }}>New booking</h2>
          <p className="note">For patients on the phone or at the desk.</p>
        </div>

        {patient ? (
          <div className="row card pad" style={{ padding: 12 }}>
            <div className="grow">
              <b style={{ color: 'var(--ink)' }}>{patient.name}</b>
              <div className="meta">{patient.phone}</div>
            </div>
            <button type="button" className="btn sm" onClick={() => setPatient(null)}>
              Change
            </button>
          </div>
        ) : isNew ? (
          <div className="row">
            <Field label="Full name" error={errors.name} className="grow">
              {(p) => <input {...p} className="in" value={np.name} onChange={(e) => setNp({ ...np, name: e.target.value })} autoComplete="off" />}
            </Field>
            <Field label="Mobile number" error={errors.phone} className="grow">
              {(p) => <input {...p} className="in" type="tel" inputMode="tel" placeholder="0300 1234567" value={np.phone} onChange={(e) => setNp({ ...np, phone: e.target.value })} />}
            </Field>
            <button type="button" className="btn ghost" onClick={() => setIsNew(false)}>
              Find existing patient instead
            </button>
          </div>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            <Field label="Patient" error={errors.patient}>
              {(p) => <input {...p} className="in" type="search" placeholder="Name or phone number" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />}
            </Field>
            {matches.length > 0 && (
              <div className="card list">
                {matches.map((m) => (
                  <button type="button" key={m.id} className="li linkish" style={{ width: '100%' }} onClick={() => setPatient(m)}>
                    <div className="grow">
                      <b style={{ color: 'var(--ink)' }}>{m.name}</b>
                      <div className="meta">{m.phone}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
            {dq.length >= 2 && !matches.length && <p className="meta">No patient found.</p>}
            <button type="button" className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setIsNew(true)}>
              + Add a new patient
            </button>
          </div>
        )}

        <div className="row">
          <Field label="Doctor" className="grow">
            {(p) => (
              <select {...p} className="in" value={form.doctorId} onChange={set('doctorId')}>
                {activeDoctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Treatment" className="grow">
            {(p) => (
              <select {...p} className="in" value={form.treatmentId} onChange={set('treatmentId')}>
                {offered.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {pkr(t.fee)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div className="row">
          <Field label="Date" className="grow">
            {(p) => <input {...p} className="in" type="date" min={ymd()} value={form.date} onChange={set('date')} />}
          </Field>
          <Field label="Time" error={errors.time} className="grow" hint={free && !free.length ? 'No free times left. Try another day.' : undefined}>
            {(p) => (
              <select {...p} className="in" value={form.time} onChange={set('time')} disabled={!free?.length}>
                {free === null && <option>Loading…</option>}
                {free?.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Booked via" className="grow">
            {(p) => (
              <select {...p} className="in" value={form.source} onChange={set('source')}>
                {SOURCES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field label="Note (optional)" hint="Visible to staff. No detailed medical history.">
          {(p) => <input {...p} className="in" value={form.note} onChange={set('note')} maxLength={1000} />}
        </Field>
        {errors.form && <div className="banner err">{errors.form}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={ui.closeBooking}>
            Cancel
          </button>
          <button className="btn pri" disabled={busy}>
            {busy ? 'Adding…' : 'Add booking'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
