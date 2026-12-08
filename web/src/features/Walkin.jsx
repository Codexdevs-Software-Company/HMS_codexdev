import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { pkr, ymd } from '../lib/format.js';
import { Dialog, Field } from '../components/ui.jsx';
import { PatientPicker } from './PatientForm.jsx';

const awayToday = (d) => (d.leaves || []).some((l) => l.from <= ymd() && ymd() <= l.to);

/** Add a walk-in patient to a doctor's queue today. Gives them the next token. */
export function WalkinDialog({ open, onClose, patient: given, doctorId }) {
  const ui = useUi();
  const docs = useAsync(() => (open ? api.get('/doctors') : Promise.resolve(null)), [open]);
  const tr = useAsync(() => (open ? api.get('/treatments') : Promise.resolve(null)), [open]);
  const [patient, setPatient] = useState(given ?? null);
  const [v, setV] = useState({ doctorId: doctorId ?? '', treatmentId: '', note: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setPatient(given ?? null);
      setV({ doctorId: doctorId ?? '', treatmentId: '', note: '' });
      setErrors({});
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const doctors = (docs.data ?? []).filter((d) => d.active);
  const doctor = doctors.find((d) => d.id === v.doctorId);
  const treatments = (tr.data ?? []).filter((t) => t.active && (!doctor?.treatments?.length || doctor.treatments.includes(t.id)));
  useEffect(() => {
    if (treatments.length && !treatments.some((t) => t.id === v.treatmentId)) setV((x) => ({ ...x, treatmentId: treatments[0].id }));
  }, [v.doctorId, tr.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (e) => {
    e.preventDefault();
    if (!patient) return setErrors({ patient: 'Find the patient first' });
    setBusy(true);
    try {
      const a = await api.post('/opd/walkin', { patientId: patient.id, ...v });
      ui.bump();
      ui.toast(`Token ${a.token} · ${a.patient.name} is waiting for ${a.doctor.name}`);
      onClose(a);
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
    }
    setBusy(false);
  };

  return (
    <Dialog open={open} onClose={() => onClose()} label="Add to today’s queue">
      <form className="pad stack" onSubmit={save} noValidate>
        <h2 style={{ fontSize: 20 }}>Add to today’s queue</h2>
        <PatientPicker value={patient} onChange={setPatient} error={errors.patient || errors.patientId} />
        <Field label="Doctor" error={errors.doctorId}>
          {(p) => (
            <select {...p} className="in" value={v.doctorId} onChange={(e) => setV({ ...v, doctorId: e.target.value })}>
              <option value="">Choose a doctor</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id} disabled={awayToday(d)}>
                  {d.name}
                  {awayToday(d) ? ' (on leave today)' : ''}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Service" error={errors.treatmentId}>
          {(p) => (
            <select {...p} className="in" value={v.treatmentId} onChange={(e) => setV({ ...v, treatmentId: e.target.value })}>
              {treatments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {pkr(t.fee)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Note for the doctor (optional)">{(p) => <input {...p} className="in" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="e.g. Fever since last night" />}</Field>
        {errors.form && (
          <div className="banner err" role="alert">
            {errors.form}
          </div>
        )}
        <div className="row">
          <button type="button" className="btn" onClick={() => onClose()}>
            Cancel
          </button>
          <button className="btn pri" disabled={busy}>
            {busy ? 'Adding…' : 'Give token'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
