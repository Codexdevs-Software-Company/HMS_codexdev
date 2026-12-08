import { useEffect, useRef, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useDebounced } from '../lib/hooks.js';
import { ymd, ageSex } from '../lib/format.js';
import { Field, Alerts, Icon, ICONS } from '../components/ui.jsx';

const BLOOD = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const COMMON_ALLERGIES = ['Penicillin', 'Sulfa drugs', 'NSAIDs (ibuprofen, diclofenac)', 'Aspirin', 'Peanuts', 'Latex'];
const COMMON_CONDITIONS = ['Hypertension', 'Type 2 diabetes', 'Asthma', 'Heart disease', 'Pregnant', 'Hepatitis B/C', 'Kidney disease'];

/** Free-text list (allergies, conditions): type and press Enter, or pick a common one. */
export function TagInput({ id, value, onChange, suggestions = [], tone = 'bad', placeholder, ...aria }) {
  const [text, setText] = useState('');
  const add = (t) => {
    const v = t.trim();
    if (v && !value.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...value, v]);
    setText('');
  };
  const left = suggestions.filter((s) => !value.includes(s));
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="tagin">
        {value.map((x) => (
          <span key={x} className={`alert-chip ${tone}`}>
            {x}
            <button type="button" aria-label={`Remove ${x}`} onClick={() => onChange(value.filter((y) => y !== x))}>
              ✕
            </button>
          </span>
        ))}
        <input
          id={id}
          {...aria}
          value={text}
          placeholder={value.length ? '' : placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add(text);
            } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => text && add(text)}
        />
      </div>
      {left.length > 0 && (
        <div className="row" style={{ gap: 6 }}>
          {left.slice(0, 6).map((s) => (
            <button key={s} type="button" className="btn sm ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => add(s)}>
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const EMPTY = {
  name: '',
  guardianRelation: 'Father',
  guardianName: '',
  cnic: '',
  phone: '',
  altPhone: '',
  email: '',
  dob: '',
  ageYears: '',
  gender: 'Not stated',
  bloodGroup: '',
  address: '',
  city: '',
  emergencyContact: { name: '', phone: '', relation: '' },
  allergies: [],
  conditions: [],
  consentMessages: true,
  notes: '',
};

/**
 * Patient registration and editing. Date of birth or age (an age is saved as an estimated birth date).
 * `patient` given → edit; otherwise register.
 */
export function PatientForm({ patient, onSaved, onCancel }) {
  const [v, setV] = useState(() =>
    patient
      ? { ...EMPTY, ...patient, cnic: patient.cnic || '', dob: patient.dobEstimated ? '' : patient.dob || '', ageYears: patient.dobEstimated ? String(patient.age ?? '') : '', guardianRelation: patient.guardianRelation || 'Father', emergencyContact: { ...EMPTY.emergencyContact, ...patient.emergencyContact } }
      : EMPTY,
  );
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
  const setEc = (k) => (e) => setV({ ...v, emergencyContact: { ...v.emergencyContact, [k]: e.target.value } });
  const err = (k) => errors[k] || errors[k.split('.')[0]];

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const body = { ...v, ageYears: v.dob ? '' : v.ageYears };
    for (const k of ['id', 'mrNumber', 'age', 'dobEstimated', 'hasPhoto', 'erased', 'createdAt', 'onlineAccount', 'firstContact', 'visits', 'nextVisit']) delete body[k];
    try {
      const p = patient ? await api.patch(`/patients/${patient.id}`, body) : await api.post('/patients', { ...body, firstContact: 'Walk-in' });
      onSaved(p);
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
      setBusy(false);
    }
  };

  return (
    <form className="card pad stack" onSubmit={save} noValidate>
      <b style={{ color: 'var(--ink)' }}>{patient ? `Edit ${patient.name}` : 'Register patient'}</b>
      <section className="formsec">
        <h3>Identity</h3>
        <div className="formgrid">
          <Field label="Full name" error={err('name')} className="span2">{(p) => <input {...p} className="in" value={v.name} onChange={set('name')} autoComplete="off" />}</Field>
          <Field label="CNIC / B-form (optional)" error={err('cnic')} hint="13 digits">{(p) => <input {...p} className="in" inputMode="numeric" value={v.cnic} onChange={set('cnic')} placeholder="35202-1234567-1" />}</Field>
          <Field label="Relation">
            {(p) => (
              <select {...p} className="in" value={v.guardianRelation} onChange={set('guardianRelation')}>
                {['Father', 'Husband', 'Mother', 'Guardian'].map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label={`${v.guardianRelation === 'Guardian' ? 'Guardian' : `${v.guardianRelation}’s`} name (optional)`} error={err('guardianName')} className="span2">
            {(p) => <input {...p} className="in" value={v.guardianName} onChange={set('guardianName')} />}
          </Field>
          <Field label="Date of birth" error={err('dob')} hint="Or enter the age if the date isn’t known">
            {(p) => <input {...p} className="in" type="date" max={ymd()} value={v.dob} onChange={set('dob')} />}
          </Field>
          <Field label="Age in years" error={err('ageYears')}>
            {(p) => <input {...p} className="in" type="number" min="0" max="125" inputMode="numeric" disabled={Boolean(v.dob)} value={v.dob ? '' : v.ageYears} onChange={set('ageYears')} />}
          </Field>
          <Field label="Gender">
            {(p) => (
              <select {...p} className="in" value={v.gender} onChange={set('gender')}>
                {['Not stated', 'Female', 'Male', 'Other'].map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            )}
          </Field>
        </div>
      </section>
      <section className="formsec">
        <h3>Contact</h3>
        <div className="formgrid">
          <Field label="Mobile number" error={err('phone')}>{(p) => <input {...p} className="in" type="tel" value={v.phone} onChange={set('phone')} placeholder="0300 1234567" />}</Field>
          <Field label="Other phone (optional)" error={err('altPhone')}>{(p) => <input {...p} className="in" type="tel" value={v.altPhone} onChange={set('altPhone')} />}</Field>
          <Field label="Email (optional)" error={err('email')}>{(p) => <input {...p} className="in" type="email" value={v.email} onChange={set('email')} />}</Field>
          <Field label="Address (optional)" error={err('address')} className="span2">{(p) => <input {...p} className="in" value={v.address} onChange={set('address')} />}</Field>
          <Field label="City (optional)">{(p) => <input {...p} className="in" value={v.city} onChange={set('city')} />}</Field>
          <Field label="Emergency contact (optional)" error={err('emergencyContact.name')}>{(p) => <input {...p} className="in" value={v.emergencyContact.name} onChange={setEc('name')} placeholder="Name" />}</Field>
          <Field label="Their phone" error={errors['emergencyContact.phone']}>{(p) => <input {...p} className="in" type="tel" value={v.emergencyContact.phone} onChange={setEc('phone')} />}</Field>
          <Field label="Relation to patient">{(p) => <input {...p} className="in" value={v.emergencyContact.relation} onChange={setEc('relation')} placeholder="e.g. Brother" />}</Field>
        </div>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={v.consentMessages} onChange={set('consentMessages')} /> Agrees to WhatsApp / SMS / email about appointments and reports
        </label>
      </section>
      <section className="formsec">
        <h3>Medical alerts</h3>
        <div className="formgrid">
          <Field label="Blood group">
            {(p) => (
              <select {...p} className="in" value={v.bloodGroup} onChange={set('bloodGroup')}>
                {BLOOD.map((b) => (
                  <option key={b} value={b}>
                    {b || 'Not known'}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Allergies" error={err('allergies')} className="span2" hint="Shown in red on every screen and on prescriptions">
            {(p) => <TagInput {...p} value={v.allergies} onChange={set('allergies')} suggestions={COMMON_ALLERGIES} placeholder="Type an allergy and press Enter" />}
          </Field>
          <Field label="Long-term conditions" error={err('conditions')} className="span3">
            {(p) => <TagInput {...p} value={v.conditions} onChange={set('conditions')} suggestions={COMMON_CONDITIONS} tone="warn" placeholder="e.g. Hypertension" />}
          </Field>
          <Field label="Desk notes (not clinical)" className="span3">{(p) => <input {...p} className="in" value={v.notes} onChange={set('notes')} placeholder="e.g. Prefers Urdu, comes with son" />}</Field>
        </div>
      </section>
      {errors.form && (
        <div className="banner err" role="alert">
          {errors.form}
        </div>
      )}
      <div className="row">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn pri" disabled={busy}>
          {busy ? 'Saving…' : patient ? 'Save changes' : 'Register patient'}
        </button>
      </div>
    </form>
  );
}

/** Find a patient by name, phone, CNIC or MR number. Used by walk-ins. */
export function PatientPicker({ value, onChange, label = 'Patient', error }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 200);
  const [res, setRes] = useState(null);
  const box = useRef();
  useEffect(() => {
    if (dq.length < 2) return setRes(null);
    let live = true;
    api.get(`/patients${qs({ q: dq, limit: 8 })}`).then((r) => live && setRes(r.items), () => live && setRes([]));
    return () => {
      live = false;
    };
  }, [dq]);
  if (value)
    return (
      <Field label={label} error={error}>
        {() => (
          <div className="row card" style={{ padding: '8px 12px', gap: 10 }}>
            <div className="grow">
              <b style={{ color: 'var(--ink)' }}>{value.name}</b> <span className="code">{value.mrNumber}</span>
              <div className="meta">
                {ageSex(value)} · {value.phone}
              </div>
              <Alerts patient={value} compact />
            </div>
            <button type="button" className="btn sm ghost" onClick={() => onChange(null)}>
              Change
            </button>
          </div>
        )}
      </Field>
    );
  return (
    <div className="picker" ref={box}>
      <Field label={label} error={error} hint="Name, phone, CNIC or MR number">
        {(p) => <input {...p} className="in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patients" autoComplete="off" />}
      </Field>
      {res && (
        <div className="gres card" role="listbox">
          {res.length ? (
            res.map((p) => (
              <button key={p.id} type="button" role="option" aria-selected="false" onClick={() => (onChange(p), setQ(''))}>
                <Icon d={ICONS.patients} size={16} />
                <span className="grow">
                  <b style={{ color: 'var(--ink)' }}>{p.name}</b> <span className="meta">{p.mrNumber}</span>
                  <span className="meta" style={{ display: 'block' }}>
                    {ageSex(p)} · {p.phone}
                  </span>
                </span>
              </button>
            ))
          ) : (
            <p className="meta" style={{ padding: 10, margin: 0 }}>
              No patient found. Register them first.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
