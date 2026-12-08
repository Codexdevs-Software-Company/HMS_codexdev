import { useEffect, useMemo, useRef, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync, useDebounced } from '../lib/hooks.js';
import { useRouter, Link } from '../lib/router.jsx';
import { fmtDay, ageSex, addDays } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { StatusPill, Empty, ErrorBanner, Field, Alerts, Icon, ICONS, Dialog } from '../components/ui.jsx';
import { TagInput } from '../features/PatientForm.jsx';
import { Prescription, rxText, usePrint } from '../features/Print.jsx';
import { VitalsFields } from './Opd.jsx';
import { LabOrderDialog } from './Lab.jsx';
import { RadiologyOrderDialog } from './Radiology.jsx';

const TESTS = ['CBC', 'Urine R/E', 'LFT', 'RFT', 'HbA1c', 'Fasting blood sugar', 'Lipid profile', 'TSH', 'Dengue NS1', 'Typhidot', 'X-ray chest', 'Ultrasound abdomen', 'ECG'];
const FALLBACK_FREQ = [
  { en: 'Once a day', ur: 'دن میں ایک بار' },
  { en: 'Twice a day', ur: 'دن میں دو بار' },
  { en: 'Three times a day', ur: 'دن میں تین بار' },
  { en: 'At bedtime', ur: 'سونے سے پہلے' },
  { en: 'When needed', ur: 'ضرورت کے وقت' },
];
const FALLBACK_TIMING = [
  { en: 'After meals', ur: 'کھانے کے بعد' },
  { en: 'Before meals', ur: 'کھانے سے پہلے' },
  { en: '', ur: '' },
];
/** Common words in a dose, in Urdu. */
const UR_WORDS = [
  [/tablets?/i, 'گولی'],
  [/capsules?/i, 'کیپسول'],
  [/\bml\b/i, 'ملی لیٹر'],
  [/drops?/i, 'قطرے'],
  [/puffs?/i, 'پف'],
  [/sachets?/i, 'ساشے'],
  [/teaspoons?|tsp/i, 'چمچ'],
  [/apply/i, 'لگائیں'],
  [/injection/i, 'ٹیکہ'],
];
const doseUr = (d = '') => UR_WORDS.reduce((s, [re, ur]) => s.replace(re, ur), d);
export function urduLine(l, freqs, timings) {
  const f = freqs.find((x) => x.en === l.frequency)?.ur ?? '';
  const t = timings.find((x) => x.en === l.timing)?.ur ?? '';
  const days = Number(l.durationDays) > 0 ? `، ${l.durationDays} دن` : '';
  return [doseUr(l.dose), f, t].filter(Boolean).join(' ') + days;
}

/** Medicines that a recorded allergy rules out. A match is a warning; the doctor decides. */
const ALLERGY_GROUPS = [
  [/penicil/i, /penicil|amoxi|ampicil|cloxacil|flucloxacil|augmentin|co-amox/i],
  [/nsaid|ibuprofen|diclofenac/i, /ibuprofen|diclofenac|naproxen|mefenamic|ketorolac|piroxicam|aspirin|celecoxib/i],
  [/aspirin/i, /aspirin|acetylsalicyl/i],
  [/sulfa|sulph/i, /sulfa|sulpha|co-trimox|septran|trimethoprim/i],
];
function allergyClash(name, allergies = []) {
  if (!name) return null;
  for (const a of allergies) {
    const g = ALLERGY_GROUPS.find(([re]) => re.test(a));
    if ((g && g[1].test(name)) || name.toLowerCase().includes(a.toLowerCase().split(' ')[0])) return a;
  }
  return null;
}

const blankLine = () => ({ name: '', strength: '', form: '', dose: '', frequency: '', timing: '', durationDays: '', instructionsEn: '', instructionsUr: '', _auto: true });
const fromEncounter = (e) => ({
  vitals: Object.fromEntries(Object.entries(e?.vitals ?? {}).filter(([k, v]) => k !== 'bmi' && v != null)),
  complaint: e?.complaint ?? '',
  history: e?.history ?? '',
  examination: e?.examination ?? '',
  diagnoses: e?.diagnoses ?? [],
  investigations: e?.investigations ?? [],
  notes: e?.notes ?? '',
  items: (e?.rx.items ?? []).map((l) => ({ ...blankLine(), ...l, durationDays: l.durationDays ?? '', _auto: false })),
  advice: e?.rx.advice ?? '',
  adviceUr: e?.rx.adviceUr ?? '',
  followUpDate: e?.followUpDate ?? '',
});
const toBody = (f) => ({
  vitals: f.vitals,
  complaint: f.complaint,
  history: f.history,
  examination: f.examination,
  diagnoses: f.diagnoses,
  investigations: f.investigations,
  notes: f.notes,
  rx: { items: f.items.filter((l) => l.name.trim()).map(({ _auto, ...l }) => l), advice: f.advice, adviceUr: f.adviceUr },
  followUpDate: f.followUpDate,
});

/** Doctor's consultation screen: vitals, notes, diagnosis (ICD-10), e-prescription, sign, print. */
export function Consultation({ params: [apptId] }) {
  const ui = useUi();
  const { user, brand } = useAuth();
  const { navigate } = useRouter();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const { data, error, reload } = useAsync(() => api.get(`/emr/visit/${apptId}`), [apptId]);
  const meds = useAsync(() => api.get('/emr/medicines'), []);
  const freqs = meds.data?.frequencies ?? FALLBACK_FREQ;
  const timings = meds.data?.timings ?? FALLBACK_TIMING;
  const [f, setF] = useState(null);
  const [enc, setEnc] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(null);
  const [errors, setErrors] = useState({});
  const [signing, setSigning] = useState(false);
  const [printing, print] = usePrint();
  const [ordering, setOrdering] = useState(false);
  const [imaging, setImaging] = useState(false);

  useEffect(() => {
    if (data) {
      setEnc(data.encounter);
      setF(fromEncounter(data.encounter));
    }
  }, [data]);

  const signed = enc?.status === 'signed';
  const canWrite = can('emr.create') && !signed;
  const canVitals = !signed && (can('emr.create') || can('emr.edit'));
  const update = (patch) => {
    setF((x) => ({ ...x, ...patch }));
    setDirty(true);
  };

  const save = async ({ quiet = false } = {}) => {
    if (!canWrite) return enc;
    setSaving(true);
    try {
      const r = await api.put(`/emr/visit/${apptId}`, toBody(f));
      setEnc(r.encounter);
      setDirty(false);
      setErrors({});
      setSavedAt(new Date());
      if (!quiet) ui.toast('Draft saved');
      setSaving(false);
      return r.encounter;
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
      setSaving(false);
      if (!quiet) ui.toast(x.message);
      return null;
    }
  };
  // Autosave a few seconds after the doctor stops typing.
  const pending = useDebounced(f, 4000);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    if (dirty && canWrite && !saving) save({ quiet: true });
  }, [pending]); // eslint-disable-line react-hooks/exhaustive-deps
  // Warn before leaving with unsaved changes.
  useEffect(() => {
    const on = (e) => dirty && (e.preventDefault(), (e.returnValue = ''));
    window.addEventListener('beforeunload', on);
    return () => window.removeEventListener('beforeunload', on);
  }, [dirty]);

  const saveVitalsOnly = async () => {
    try {
      const r = await api.put(`/emr/visit/${apptId}/vitals`, { vitals: f.vitals });
      setEnc(r.encounter);
      setDirty(false);
      ui.toast('Vitals saved');
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
    }
  };

  const sign = async () => {
    const saved = await save({ quiet: true });
    if (!saved) return setSigning(false);
    try {
      const r = await api.post(`/emr/visit/${apptId}/sign`);
      setEnc(r.encounter);
      setSigning(false);
      setDirty(false);
      ui.bump();
      ui.toast(r.encounter.rx.number ? `Signed · ${r.encounter.rx.number}` : 'Consultation signed');
    } catch (x) {
      setSigning(false);
      setErrors({ form: x.message });
      ui.toast(x.message);
    }
  };

  const share = async (via) => {
    try {
      await api.post(`/emr/encounters/${enc.id}/printed`, { via });
    } catch {
      /* logging only */
    }
    if (via === 'print') return print();
    const phone = data.patient.phone.replace(/\D/g, '').replace(/^0092|^92|^0/, '');
    window.open(`https://wa.me/92${phone}?text=${encodeURIComponent(rxText({ encounter: enc, patient: data.patient, brand }))}`, '_blank', 'noopener');
  };

  if (error)
    return (
      <Layout title="Consultation">
        <ErrorBanner error={error} onRetry={error.status >= 500 ? reload : undefined} />
        <Link to="/opd" className="btn" style={{ marginTop: 12 }}>
          Back to the queue
        </Link>
      </Layout>
    );
  if (!data || !f)
    return (
      <Layout title="Consultation">
        <div className="skeleton" />
      </Layout>
    );
  const p = data.patient;
  const a = data.appointment;

  return (
    <Layout title={`${p.name}${a.token ? ` · token ${a.token}` : ''}`} sub={`${a.treatment.name} · ${a.doctor.name} · ${fmtDay(a.date)}`}>
      <div className="stack">
        <div className="row">
          <Link to="/opd" className="btn sm ghost" style={{ paddingLeft: 4 }}>
            <Icon d={ICONS.back} size={16} /> Queue
          </Link>
          <StatusPill status={a.status === 'done' || signed ? 'done' : a.status} />
          <span className="meta grow">{signed ? `Signed ${new Date(enc.signedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : saving ? 'Saving…' : dirty ? 'Unsaved changes' : savedAt ? `Draft saved ${savedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
        </div>
        <div className="consult">
          <aside className="stack">
            <section className="card pad stack" style={{ gap: 10 }}>
              <div>
                <Link to={`/patients/${p.id}`}>
                  <b style={{ color: 'var(--ink)', fontSize: 16 }}>{p.name}</b>
                </Link>
                <div className="meta">
                  {p.mrNumber} · {ageSex(p)}
                  {p.bloodGroup ? ` · ${p.bloodGroup}` : ''}
                </div>
              </div>
              <Alerts patient={p} />
              {a.staffNotes?.length > 0 && <p className="meta" style={{ margin: 0 }}>Desk note: {a.staffNotes.map((n) => n.text).join(' · ')}</p>}
              {a.patientNote && <p className="meta" style={{ margin: 0 }}>Patient wrote: {a.patientNote}</p>}
            </section>
            <section className="card">
              <div className="h">
                <h2>Past visits</h2>
              </div>
              <div className="list history">
                {data.past.length ? (
                  data.past.map((e) => (
                    <div key={e.id} className="li" style={{ padding: '12px 16px' }}>
                      <div className="grow stack" style={{ gap: 2 }}>
                        <b style={{ color: 'var(--ink)', fontSize: 13 }}>
                          {fmtDay(e.date)} · {e.doctor?.name}
                        </b>
                        <span style={{ fontSize: 13 }}>{e.diagnoses.map((d) => d.text).join(', ') || e.complaint}</span>
                        {e.vitals?.bpSys && <span className="meta">BP {e.vitals.bpSys}/{e.vitals.bpDia}{e.vitals.weightKg ? ` · ${e.vitals.weightKg} kg` : ''}</span>}
                        {e.rx.items.length > 0 && <span className="meta">{e.rx.items.map((l) => l.name).join(' · ')}</span>}
                        {canWrite && e.rx.items.length > 0 && (
                          <button className="btn sm ghost" style={{ alignSelf: 'flex-start', padding: 0, height: 28 }} onClick={() => update({ items: [...f.items.filter((l) => l.name), ...e.rx.items.map((l) => ({ ...blankLine(), ...l, durationDays: l.durationDays ?? '', _auto: false }))], advice: f.advice || e.rx.advice })}>
                            Repeat this prescription
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <Empty title="First visit">No earlier consultations at this clinic.</Empty>
                )}
              </div>
            </section>
          </aside>

          <div className="stack">
            {signed && (
              <div className="signed" role="status">
                <Icon d="M5 12l5 5L20 7" size={18} stroke={2.4} />
                <span className="grow">Signed{enc.rx.number ? ` · prescription ${enc.rx.number}` : ''}. This record can’t be changed.</span>
                {enc.rx.items.length > 0 && (
                  <>
                    <button className="btn sm" onClick={() => share('print')}>
                      <Icon d={ICONS.print} size={15} /> Print
                    </button>
                    <button className="btn sm" onClick={() => share('whatsapp')}>
                      <Icon d={ICONS.whatsapp} size={15} /> WhatsApp
                    </button>
                  </>
                )}
              </div>
            )}

            <section className="card pad stack">
              <h2 style={{ fontSize: 16 }}>Vitals</h2>
              <VitalsFields value={f.vitals} onChange={(vitals) => update({ vitals })} errors={errors} disabled={!canVitals} />
              {canVitals && !can('emr.create') && (
                <button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={saveVitalsOnly}>
                  Save vitals
                </button>
              )}
            </section>

            <section className="card pad stack">
              <h2 style={{ fontSize: 16 }}>Notes</h2>
              {[
                ['complaint', 'Presenting complaint', 'e.g. Fever and cough for 3 days'],
                ['history', 'History', 'Past illness, medicines, family history'],
                ['examination', 'Examination', 'Findings'],
              ].map(([k, label, ph]) => (
                <Field key={k} label={label} error={errors[k]}>
                  {(x) => <textarea {...x} className="in" rows={k === 'complaint' ? 2 : 3} disabled={!canWrite} value={f[k]} placeholder={ph} onChange={(e) => update({ [k]: e.target.value })} />}
                </Field>
              ))}
            </section>

            <section className="card pad stack">
              <h2 style={{ fontSize: 16 }}>Diagnosis</h2>
              <Diagnoses value={f.diagnoses} onChange={(diagnoses) => update({ diagnoses })} disabled={!canWrite} />
              {(can('lab.create') || (can('radiology.create') && brand?.modules?.radiology)) && (
                <div className="row">
                  {can('lab.create') && brand?.modules?.lab !== false && (
                    <button className="btn" onClick={() => setOrdering(true)}>
                      <Icon d={ICONS.lab} size={16} /> Order lab tests
                    </button>
                  )}
                  {can('radiology.create') && brand?.modules?.radiology && (
                    <button className="btn" onClick={() => setImaging(true)}>
                      <Icon d={ICONS.radiology} size={16} /> Order imaging
                    </button>
                  )}
                  <span className="meta">Sent with this consultation; results appear in the patient record.</span>
                </div>
              )}
              <Field label="Tests advised (printed on the prescription)">
                {(x) => (canWrite ? <TagInput {...x} value={f.investigations} onChange={(investigations) => update({ investigations })} suggestions={TESTS} tone="warn" placeholder="e.g. CBC" /> : <span>{f.investigations.join(', ') || '—'}</span>)}
              </Field>
            </section>

            <section className="card pad stack">
              <div className="row">
                <h2 style={{ fontSize: 16 }} className="grow">
                  Prescription
                </h2>
                {canWrite && <Templates doctorId={user?.doctorId ? undefined : a.doctor.id} items={f.items} advice={f.advice} onApply={(t) => update({ items: [...f.items.filter((l) => l.name), ...t.items.map((l) => ({ ...blankLine(), ...l, durationDays: l.durationDays ?? '', _auto: !l.instructionsUr }))], advice: f.advice || t.advice })} />}
              </div>
              {f.items.length === 0 && !canWrite && <p className="meta">No medicines prescribed.</p>}
              <datalist id="meds">
                {(meds.data?.items ?? []).map((m) => (
                  <option key={`${m.name}|${m.strength}|${m.form}`} value={m.name}>
                    {[m.strength, m.form].filter(Boolean).join(' ')}
                  </option>
                ))}
              </datalist>
              {f.items.map((l, i) => (
                <RxLine
                  key={i}
                  line={l}
                  index={i}
                  disabled={!canWrite}
                  freqs={freqs}
                  timings={timings}
                  allergies={p.allergies}
                  catalog={meds.data?.items ?? []}
                  errors={errors}
                  onChange={(nl) => update({ items: f.items.map((x, j) => (j === i ? nl : x)) })}
                  onRemove={() => update({ items: f.items.filter((_, j) => j !== i) })}
                />
              ))}
              {canWrite && (
                <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => update({ items: [...f.items, blankLine()] })}>
                  <Icon d={ICONS.plus} size={16} /> Add medicine
                </button>
              )}
              <div className="grid2 even">
                <Field label="Advice (English)" error={errors['rx.advice']}>
                  {(x) => <textarea {...x} className="in" rows={3} disabled={!canWrite} value={f.advice} onChange={(e) => update({ advice: e.target.value })} placeholder="e.g. Drink plenty of water" />}
                </Field>
                <Field label="ہدایات (اردو)" error={errors['rx.adviceUr']}>
                  {(x) => <textarea {...x} className="in urdu" lang="ur" dir="rtl" rows={3} disabled={!canWrite} value={f.adviceUr} onChange={(e) => update({ adviceUr: e.target.value })} placeholder="مثلاً پانی زیادہ پئیں" />}
                </Field>
              </div>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <Field label="Follow-up date" error={errors.followUpDate}>
                  {(x) => <input {...x} className="in" type="date" min={addDays(a.date, 1)} disabled={!canWrite} value={f.followUpDate} onChange={(e) => update({ followUpDate: e.target.value })} />}
                </Field>
                {canWrite &&
                  [3, 7, 14, 30].map((d) => (
                    <button key={d} className="btn sm ghost" onClick={() => update({ followUpDate: addDays(a.date, d) })}>
                      +{d} days
                    </button>
                  ))}
              </div>
            </section>

            {errors.form && (
              <div className="banner err" role="alert">
                {errors.form}
              </div>
            )}
            {canWrite && (
              <div className="row card pad" style={{ position: 'sticky', bottom: 12, zIndex: 4, boxShadow: 'var(--shr)' }}>
                <span className="meta grow">Saved as a draft as you type. Sign when finished; the visit is then completed and the prescription gets its number.</span>
                <button className="btn" disabled={saving || !dirty} onClick={() => save()}>
                  Save draft
                </button>
                <button className="btn pri" onClick={() => setSigning(true)}>
                  Sign &amp; complete
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <Dialog open={signing} onClose={() => setSigning(false)} label="Sign consultation">
        <div className="pad stack">
          <h2 style={{ fontSize: 20 }}>Sign and complete this visit?</h2>
          <p style={{ margin: 0 }}>
            {f.items.filter((l) => l.name).length} medicine{f.items.filter((l) => l.name).length === 1 ? '' : 's'}
            {f.diagnoses.length ? ` · ${f.diagnoses.map((d) => d.text).join(', ')}` : ''}. After signing, the notes and prescription can’t be changed.
          </p>
          {f.items.some((l) => allergyClash(l.name, p.allergies)) && <div className="banner err">A medicine may clash with the patient’s allergy. Check it before signing.</div>}
          <div className="row">
            <button className="btn" onClick={() => setSigning(false)}>
              Go back
            </button>
            <button className="btn pri" onClick={sign}>
              Sign &amp; complete
            </button>
          </div>
        </div>
      </Dialog>
      {printing && signed && <Prescription encounter={enc} patient={p} brand={brand} />}
      <LabOrderDialog open={ordering} patient={p} encounterId={enc?.id} onClose={() => setOrdering(false)} />
      <RadiologyOrderDialog open={imaging} patient={p} onClose={() => setImaging(false)} />
    </Layout>
  );
}

function RxLine({ line: l, index, onChange, onRemove, disabled, freqs, timings, allergies, catalog, errors }) {
  const set = (k, v) => {
    const nl = { ...l, [k]: v };
    // Picking a known medicine fills its usual strength and form.
    const known = k === 'name' && !l.strength && catalog.find((m) => m.name.toLowerCase() === v.toLowerCase());
    if (known) Object.assign(nl, { strength: known.strength, form: known.form, dose: nl.dose || (/tablet|capsule/i.test(known.form) ? `1 ${known.form.toLowerCase()}` : '') });
    if (nl._auto && k !== 'instructionsUr') nl.instructionsUr = urduLine(nl, freqs, timings);
    if (k === 'instructionsUr') nl._auto = false;
    onChange(nl);
  };
  const clash = allergyClash(l.name, allergies);
  const e = (k) => errors[`rx.items.${index}.${k}`];
  return (
    <div className="rxrow">
      <Field label={`${index + 1}. Medicine`} error={e('name') || (clash ? `Patient is allergic to ${clash}` : '')}>
        {(x) => <input {...x} className="in" list="meds" disabled={disabled} value={l.name} onChange={(ev) => set('name', ev.target.value)} placeholder="Search or type" autoComplete="off" />}
      </Field>
      <Field label="Strength">{(x) => <input {...x} className="in" disabled={disabled} value={l.strength} onChange={(ev) => set('strength', ev.target.value)} placeholder="500 mg" />}</Field>
      <Field label="Dose" error={e('dose')}>
        {(x) => <input {...x} className="in" disabled={disabled} value={l.dose} onChange={(ev) => set('dose', ev.target.value)} placeholder="1 tablet" />}
      </Field>
      <Field label="How often">
        {(x) => (
          <select {...x} className="in" disabled={disabled} value={l.frequency} onChange={(ev) => set('frequency', ev.target.value)}>
            <option value="">Choose</option>
            {freqs.map((q) => (
              <option key={q.en}>{q.en}</option>
            ))}
            {l.frequency && !freqs.some((q) => q.en === l.frequency) && <option>{l.frequency}</option>}
          </select>
        )}
      </Field>
      <Field label="Days" error={e('durationDays')}>
        {(x) => <input {...x} className="in" type="number" min="0" max="365" disabled={disabled} value={l.durationDays} onChange={(ev) => set('durationDays', ev.target.value)} />}
      </Field>
      {!disabled ? (
        <button type="button" className="btn sm ghost danger" aria-label={`Remove ${l.name || 'medicine'}`} onClick={onRemove} style={{ marginBottom: 2 }}>
          ✕
        </button>
      ) : (
        <span />
      )}
      <Field label="When">
        {(x) => (
          <select {...x} className="in" disabled={disabled} value={l.timing} onChange={(ev) => set('timing', ev.target.value)}>
            {timings.map((t) => (
              <option key={t.en} value={t.en}>
                {t.en || 'Any time'}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Urdu instruction (printed)" className="ur" hint={l._auto && !disabled ? 'Filled in from the dose; you can edit it' : undefined}>
        {(x) => <input {...x} className="in urdu" lang="ur" dir="rtl" disabled={disabled} value={l.instructionsUr} onChange={(ev) => set('instructionsUr', ev.target.value)} />}
      </Field>
    </div>
  );
}

function Diagnoses({ value, onChange, disabled }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 150);
  const { data } = useAsync(() => (dq.length >= 2 ? api.get(`/emr/icd${qs({ q: dq })}`) : Promise.resolve(null)), [dq]);
  const add = (d) => {
    if (!value.some((x) => x.text === d.text)) onChange([...value, d]);
    setQ('');
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      {value.length > 0 && (
        <div className="row" style={{ gap: 6 }}>
          {value.map((d) => (
            <span key={d.text} className="pill s-conf">
              {d.code && <b>{d.code}</b>} {d.text}
              {!disabled && (
                <button type="button" className="linkish" aria-label={`Remove ${d.text}`} onClick={() => onChange(value.filter((x) => x !== d))}>
                  ✕
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {!disabled && (
        <div className="picker">
          <Field label="Add diagnosis" hint="Search ICD-10 by name or code, or type your own and press Enter">
            {(x) => (
              <input
                {...x}
                className="in"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && q.trim()) {
                    e.preventDefault();
                    const t = q.trim().toLowerCase();
                    const exact = data?.items?.find((d) => d.code.toLowerCase() === t || d.text.toLowerCase() === t);
                    add(exact ?? { code: '', text: q.trim() });
                  }
                }}
                placeholder="e.g. hypertension or I10"
                autoComplete="off"
              />
            )}
          </Field>
          {q.trim().length >= 2 && data?.items?.length > 0 && (
            <div className="gres card" role="listbox">
              {data.items.map((d) => (
                <button key={d.code} type="button" role="option" aria-selected="false" onClick={() => add(d)}>
                  <span className="code">{d.code}</span> {d.text}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {disabled && !value.length && <span className="meta">No diagnosis recorded.</span>}
    </div>
  );
}

function Templates({ doctorId, items, advice, onApply }) {
  const ui = useUi();
  const { data, reload } = useAsync(() => api.get(`/emr/templates${qs({ doctor: doctorId })}`), [doctorId]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const list = useMemo(() => data?.templates ?? [], [data]);
  const saveAs = async () => {
    try {
      await api.post('/emr/templates', { doctor: doctorId, name, items: items.filter((l) => l.name).map(({ _auto, ...l }) => ({ ...l, durationDays: l.durationDays === '' ? undefined : l.durationDays })), advice });
      setNaming(false);
      setName('');
      reload();
      ui.toast('Template saved');
    } catch (e) {
      ui.toast(e.message);
    }
  };
  return (
    <span className="row" style={{ gap: 6 }}>
      {list.length > 0 && (
        <select className="in" style={{ height: 36 }} aria-label="Use a template" value="" onChange={(e) => onApply(list.find((t) => t.id === e.target.value))}>
          <option value="">Use a template…</option>
          {list.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.items.length})
            </option>
          ))}
        </select>
      )}
      {naming ? (
        <>
          <input className="in" style={{ height: 36, width: 160 }} aria-label="Template name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Adult fever" />
          <button className="btn sm" onClick={saveAs} disabled={name.trim().length < 2}>
            Save
          </button>
          <button className="btn sm ghost" onClick={() => setNaming(false)}>
            Cancel
          </button>
        </>
      ) : (
        items.some((l) => l.name) && (
          <button className="btn sm ghost" onClick={() => setNaming(true)}>
            Save as template
          </button>
        )
      )}
    </span>
  );
}

