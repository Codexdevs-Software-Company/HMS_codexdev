import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { Layout } from '../components/Layout.jsx';
import { Field, ErrorBanner, Icon, ICONS } from '../components/ui.jsx';
import { brandVars, paletteWarnings } from '../theme/theme.js';
import { fmtDay } from '../lib/format.js';

/**
 * Clinic Settings (clinic admins). Each tab saves on its own, so a mistake in one tab never
 * blocks the others. Colours preview live before saving.
 */
const TABS = [
  ['profile', 'Profile'],
  ['branding', 'Branding'],
  ['contact', 'Contact'],
  ['operations', 'Operations'],
  ['website', 'Website'],
  ['modules', 'Modules'],
];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CURRENCIES = [
  ['PKR', 'Pakistani rupee (Rs)'],
  ['USD', 'US dollar'],
  ['AED', 'UAE dirham'],
  ['SAR', 'Saudi riyal'],
  ['GBP', 'British pound'],
  ['EUR', 'Euro'],
  ['INR', 'Indian rupee'],
  ['BDT', 'Bangladeshi taka'],
  ['QAR', 'Qatari riyal'],
  ['OMR', 'Omani rial'],
];
const COMMON_TZ = ['Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Qatar', 'Asia/Kolkata', 'Asia/Dhaka', 'Europe/London', 'America/New_York'];
const allZones = () => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return COMMON_TZ;
  }
};
const IMG = {
  logo: { label: 'Logo', hint: 'PNG, JPG or WebP, up to 1 MB. A square or wide logo on a transparent background works best.', accept: 'image/png,image/jpeg,image/webp', max: 1024 * 1024 },
  favicon: { label: 'Browser tab icon (favicon)', hint: 'Square PNG or ICO, up to 200 KB.', accept: 'image/png,image/x-icon,.ico', max: 200 * 1024 },
  banner: { label: 'Homepage banner image', hint: 'Wide photo, PNG, JPG or WebP, up to 3 MB.', accept: 'image/png,image/jpeg,image/webp', max: 3 * 1024 * 1024 },
  signature: { label: 'Signature', hint: 'PNG with a transparent background, up to 300 KB.', accept: 'image/png,image/jpeg,image/webp', max: 300 * 1024 },
};

export function Settings() {
  const ui = useUi();
  const { refresh } = useAuth();
  const [tab, setTab] = useState('profile');
  const { data, error, reload, setData } = useAsyncState(() => api.get('/settings'), []);

  /** Saves one section and refreshes the dashboard theme. */
  const save = async (section, body) => {
    const r = await api.put(`/settings/${section}`, body);
    setData(r);
    await refresh();
    ui.toast('Saved');
    return r;
  };

  return (
    <Layout title="Settings" sub="Your clinic’s profile, branding, contact details, hours, website and features.">
      <div className="stack">
        <div className="tabs" role="tablist" aria-label="Settings sections" style={{ overflowX: 'auto' }}>
          {TABS.map(([k, l]) => (
            <button key={k} className="tab" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </div>
        <ErrorBanner error={error} onRetry={reload} />
        {!data ? (
          <div className="skeleton" style={{ minHeight: 320 }} />
        ) : (
          <>
            {tab === 'profile' && <Profile d={data} save={save} />}
            {tab === 'branding' && <Branding d={data} save={save} setData={setData} refresh={refresh} />}
            {tab === 'contact' && <Contact d={data} save={save} />}
            {tab === 'operations' && <Operations d={data} save={save} />}
            {tab === 'website' && <Website d={data} save={save} setData={setData} />}
            {tab === 'modules' && <Modules d={data} save={save} />}
          </>
        )}
      </div>
    </Layout>
  );
}

/** useAsync plus the ability to replace the data after a save. */
function useAsyncState(fn, deps) {
  const a = useAsync(fn, deps);
  const [over, setOver] = useState(null);
  useEffect(() => setOver(null), [a.data]);
  return { ...a, data: over ?? a.data, setData: setOver };
}

/** A section form: local copy, dirty check, field errors, save button. */
function useSection(initial, section, save) {
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const base = useRef(JSON.stringify(initial));
  const dirty = JSON.stringify(v) !== base.current;
  const submit = async (e, transform = (x) => x) => {
    e?.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      await save(section, transform(v));
      base.current = JSON.stringify(v);
    } catch (err) {
      setErrors({ ...err.fields, form: err.message });
    }
    setBusy(false);
  };
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e }));
  return { v, setV, set, errors, busy, dirty, submit, reset: () => setV(JSON.parse(base.current)) };
}

function SaveBar({ s, label = 'Save changes' }) {
  return (
    <div className="row" style={{ justifyContent: 'flex-end' }}>
      {s.errors.form && (
        <div className="banner err grow" role="alert">
          {s.errors.form}
        </div>
      )}
      {s.dirty && (
        <button type="button" className="btn ghost" onClick={s.reset}>
          Discard
        </button>
      )}
      <button className="btn pri" disabled={s.busy || !s.dirty}>
        {s.busy ? 'Saving…' : s.dirty ? label : 'Saved'}
      </button>
    </div>
  );
}
const Card = ({ title, sub, children }) => (
  <section className="card">
    <div className="h" style={{ display: 'block' }}>
      <h2>{title}</h2>
      {sub && <p className="meta" style={{ margin: '2px 0 0' }}>{sub}</p>}
    </div>
    <div className="pad stack">{children}</div>
  </section>
);
const Count = ({ v, max }) => (
  <span className="meta" style={{ color: v.length > max ? 'var(--bad)' : undefined }}>
    {v.length}/{max}
  </span>
);

/* ---------------- images ---------------- */
function ImageField({ kind, url, onChange }) {
  const meta = IMG[kind];
  const input = useRef();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = async (file) => {
    if (!file) return;
    setErr('');
    if (file.size > meta.max) return setErr(`This file is too large. ${meta.hint}`);
    if (file.type === 'image/svg+xml') return setErr('SVG files aren’t accepted. Use PNG, JPG or WebP.');
    setBusy(true);
    try {
      onChange(await api.upload(`/settings/images/${kind}`, file));
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
    input.current.value = '';
  };
  const remove = async () => {
    setBusy(true);
    try {
      onChange(await api.del(`/settings/images/${kind}`));
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };
  return (
    <div className="imgfield">
      <div className={`imgprev ${kind}`}>{url ? <img src={api.url(url)} alt={`${meta.label} preview`} /> : <span className="meta">No {meta.label.toLowerCase()}</span>}</div>
      <div className="stack" style={{ gap: 6 }}>
        <b style={{ color: 'var(--ink)' }}>{meta.label}</b>
        <span className="note">{meta.hint}</span>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn sm" disabled={busy} onClick={() => input.current.click()}>
            <Icon d={ICONS.upload} size={15} /> {busy ? 'Uploading…' : url ? 'Replace' : 'Upload'}
          </button>
          {url && (
            <button type="button" className="btn sm ghost" disabled={busy} onClick={remove}>
              Remove
            </button>
          )}
        </div>
        {err && (
          <span className="err" role="alert">
            {err}
          </span>
        )}
        <input ref={input} type="file" accept={meta.accept} hidden onChange={(e) => pick(e.target.files[0])} aria-label={`Choose ${meta.label}`} />
      </div>
    </div>
  );
}

/* ---------------- Profile ---------------- */
function Profile({ d, save }) {
  const s = useSection({ ...d.settings.profile }, 'profile', save);
  return (
    <form className="stack" onSubmit={s.submit} noValidate>
      <Card title="Clinic profile" sub="Shown on your website, receipts and the dashboard.">
        <Field label="Clinic name" error={s.errors.name}>{(p) => <input {...p} className="in" value={s.v.name} onChange={s.set('name')} />}</Field>
        <Field label="Tagline" error={s.errors.tagline} hint={<Count v={s.v.tagline} max={120} />}>{(p) => <input {...p} className="in" value={s.v.tagline} onChange={s.set('tagline')} placeholder="Family doctors you can reach" />}</Field>
        <Field label="Short description" error={s.errors.description} hint={<Count v={s.v.description} max={1000} />}>{(p) => <textarea {...p} className="in" rows={4} value={s.v.description} onChange={s.set('description')} />}</Field>
        <div className="row">
          <Field label="Doctor / owner name" className="grow" error={s.errors.ownerName}>{(p) => <input {...p} className="in" value={s.v.ownerName} onChange={s.set('ownerName')} placeholder="Dr. Sana Malik" />}</Field>
          <Field label="Qualifications" className="grow" error={s.errors.ownerQualifications}>{(p) => <input {...p} className="in" value={s.v.ownerQualifications} onChange={s.set('ownerQualifications')} placeholder="MBBS, FCPS" />}</Field>
        </div>
        <SaveBar s={s} />
      </Card>
    </form>
  );
}

/* ---------------- Branding (+ documents) ---------------- */
function Branding({ d, save, setData, refresh }) {
  const s = useSection({ ...d.settings.branding, logo: undefined, favicon: undefined }, 'branding', save);
  const docs = useSection({ header: d.settings.documents.header, footer: d.settings.documents.footer, showLogo: d.settings.documents.showLogo, signatoryName: d.settings.documents.signatoryName }, 'documents', save);
  const warnings = paletteWarnings(s.v);
  const onImage = async (r) => {
    setData(r);
    await refresh();
  };
  const body = ({ primary, secondary, accent, mode }) => ({ primary, secondary, accent, mode });
  return (
    <div className="stack">
      <Card title="Logo and icon">
        <ImageField kind="logo" url={d.images.logo} onChange={onImage} />
        <ImageField kind="favicon" url={d.images.favicon} onChange={onImage} />
      </Card>
      <form onSubmit={(e) => s.submit(e, body)} noValidate>
        <Card title="Colours" sub="Used on your website and this dashboard. Text colour on buttons is picked automatically for readability.">
          <div className="grid2 even">
            <div className="stack">
              {[
                ['primary', 'Primary', 'Headings, links, charts'],
                ['secondary', 'Secondary', 'Sidebar and dark areas'],
                ['accent', 'Accent', 'Main buttons (Book, Save)'],
              ].map(([k, l, h]) => (
                <ColorField key={k} label={l} hint={h} value={s.v[k]} error={s.errors[k]} onChange={s.set(k)} />
              ))}
              <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={{ marginBottom: 6 }}>Appearance</legend>
                <div className="row" style={{ gap: 8 }}>
                  {[
                    ['system', 'Follow device'],
                    ['light', 'Light'],
                    ['dark', 'Dark'],
                  ].map(([k, l]) => (
                    <label key={k} className="chip" aria-pressed={s.v.mode === k} style={{ cursor: 'pointer' }}>
                      <input type="radio" name="mode" value={k} checked={s.v.mode === k} onChange={() => s.set('mode')(k)} style={{ position: 'absolute', opacity: 0 }} />
                      {l}
                    </label>
                  ))}
                </div>
              </fieldset>
              {warnings.map((w) => (
                <div key={w} className="banner" style={{ background: 'var(--warnBg)', color: 'var(--warn)' }}>
                  {w}
                </div>
              ))}
            </div>
            <Preview colors={s.v} mode={s.v.mode} name={d.clinic.name} logo={d.images.logo} />
          </div>
          <SaveBar s={s} label="Save colours" />
        </Card>
      </form>
      <form onSubmit={docs.submit} noValidate>
        <Card title="Receipts and prescriptions" sub="Header and footer printed on receipts (and prescriptions when that module is added).">
          <Field label="Header" hint="Usually the clinic name, address and phone." error={docs.errors.header}>{(p) => <textarea {...p} className="in" rows={2} value={docs.v.header} onChange={docs.set('header')} />}</Field>
          <Field label="Footer" error={docs.errors.footer}>{(p) => <textarea {...p} className="in" rows={2} value={docs.v.footer} onChange={docs.set('footer')} />}</Field>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={docs.v.showLogo} onChange={docs.set('showLogo')} /> Print the logo on documents
          </label>
          <Field label="Signed by" error={docs.errors.signatoryName}>{(p) => <input {...p} className="in" value={docs.v.signatoryName} onChange={docs.set('signatoryName')} placeholder="Dr. Sana Malik" />}</Field>
          <ImageField kind="signature" url={d.images.signature} onChange={onImage} />
          <SaveBar s={docs} />
        </Card>
      </form>
    </div>
  );
}

function ColorField({ label, hint, value, error, onChange }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Field label={label} hint={error || hint} error={error}>
      {(p) => (
        <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} onChange={(e) => onChange(e.target.value.toUpperCase())} aria-label={`${label} colour picker`} className="swatch" />
          <input
            {...p}
            className="in code"
            style={{ width: 120, fontSize: 14 }}
            value={text}
            maxLength={7}
            onChange={(e) => {
              const t = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`;
              setText(t);
              if (/^#[0-9a-f]{6}$/i.test(t)) onChange(t.toUpperCase());
            }}
          />
        </span>
      )}
    </Field>
  );
}

/** Live preview of the palette on a mini dashboard and website button. */
function Preview({ colors, mode, name, logo }) {
  const vars = useMemo(() => brandVars(colors), [colors]);
  return (
    <div className="preview" style={{ ...vars, colorScheme: mode === 'system' ? undefined : mode }} data-theme={mode === 'system' ? undefined : mode} aria-label="Preview">
      <div className="pv-rail">
        {logo ? <img src={api.url(logo)} alt="" className="mark logo" style={{ width: 28, height: 28 }} /> : <span className="mark" style={{ width: 28, height: 28, fontSize: 14 }}>{name[0]}</span>}
        <b>{name}</b>
        <span className="pv-nav on">Today</span>
        <span className="pv-nav">Requests</span>
        <span className="pv-nav">Schedule</span>
      </div>
      <div className="pv-main">
        <b className="pv-h">Today</b>
        <span className="pv-link">3 still to see →</span>
        <div className="pv-bars">
          {[40, 70, 55, 90, 65].map((h, i) => (
            <i key={i} style={{ height: `${h}%` }} />
          ))}
        </div>
        <span className="pv-row">
          <span className="pv-btn">Book appointment</span>
          <span className="pv-btn2">Confirm</span>
        </span>
      </div>
    </div>
  );
}

/* ---------------- Contact ---------------- */
function Contact({ d, save }) {
  const c = d.settings.contact;
  const s = useSection({ whatsapp: c.whatsapp, phones: c.phones.length ? c.phones : [''], email: c.email, address: c.address, mapUrl: c.mapUrl, social: { ...c.social } }, 'contact', save);
  const setSocial = (k) => (e) => s.setV((x) => ({ ...x, social: { ...x.social, [k]: e.target.value } }));
  const setPhone = (i, val) => s.setV((x) => ({ ...x, phones: x.phones.map((p, j) => (j === i ? val : p)) }));
  const transform = (v) => ({ ...v, phones: v.phones.map((p) => p.trim()).filter(Boolean) });
  return (
    <form className="stack" onSubmit={(e) => s.submit(e, transform)} noValidate>
      <Card title="How patients reach you">
        <Field label="WhatsApp number" error={s.errors.whatsapp} hint="Shows a “Chat on WhatsApp” button on your website.">
          {(p) => <input {...p} className="in" type="tel" value={s.v.whatsapp} onChange={s.set('whatsapp')} placeholder="0300 1234567" />}
        </Field>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ marginBottom: 6 }}>Phone numbers</legend>
          <div className="stack" style={{ gap: 8 }}>
            {s.v.phones.map((ph, i) => (
              <span key={i} className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                <input className="in grow" type="tel" aria-label={`Phone ${i + 1}`} value={ph} onChange={(e) => setPhone(i, e.target.value)} placeholder="042 3571 0000" aria-invalid={Boolean(s.errors[`phones.${i}`]) || undefined} />
                {s.v.phones.length > 1 && (
                  <button type="button" className="btn sm ghost" onClick={() => s.setV((x) => ({ ...x, phones: x.phones.filter((_, j) => j !== i) }))}>
                    Remove
                  </button>
                )}
              </span>
            ))}
            {Object.keys(s.errors)
              .filter((k) => k.startsWith('phones'))
              .map((k) => (
                <span key={k} className="err">
                  {s.errors[k]}
                </span>
              ))}
            {s.v.phones.length < 4 && (
              <button type="button" className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => s.setV((x) => ({ ...x, phones: [...x.phones, ''] }))}>
                Add another number
              </button>
            )}
          </div>
        </fieldset>
        <Field label="Email" error={s.errors.email}>{(p) => <input {...p} className="in" type="email" value={s.v.email} onChange={s.set('email')} />}</Field>
        <Field label="Full address" error={s.errors.address}>{(p) => <textarea {...p} className="in" rows={2} value={s.v.address} onChange={s.set('address')} />}</Field>
      </Card>
      <Card title="Location on Google Maps" sub="The map on your website uses your address. To pin an exact spot, paste the “Embed a map” link (or a share link) from Google Maps.">
        <Field label="Google Maps link (optional)" error={s.errors.mapUrl}>{(p) => <input {...p} className="in" value={s.v.mapUrl} onChange={s.set('mapUrl')} placeholder="https://www.google.com/maps/embed?pb=…" />}</Field>
        {d.mapEmbed ? <iframe title="Map preview" src={d.mapEmbed} className="mapprev" loading="lazy" referrerPolicy="no-referrer-when-downgrade" /> : <p className="note">Add your address to see the map.</p>}
      </Card>
      <Card title="Social media">
        <div className="grid2 even">
          {[
            ['facebook', 'Facebook', 'https://facebook.com/yourclinic'],
            ['instagram', 'Instagram', 'https://instagram.com/yourclinic'],
            ['tiktok', 'TikTok', 'https://tiktok.com/@yourclinic'],
            ['youtube', 'YouTube', 'https://youtube.com/@yourclinic'],
          ].map(([k, l, ph]) => (
            <Field key={k} label={l} error={s.errors[`social.${k}`]}>
              {(p) => <input {...p} className="in" value={s.v.social[k]} onChange={setSocial(k)} placeholder={ph} />}
            </Field>
          ))}
        </div>
        <SaveBar s={s} />
      </Card>
    </form>
  );
}

/* ---------------- Operations (+ regional) ---------------- */
function Operations({ d, save }) {
  const o = d.settings.operations;
  const s = useSection({ hours: DAYS.map((_, day) => o.hours.find((h) => h.day === day) ?? { day, start: '', end: '' }), holidays: o.holidays, slotMinutes: o.slotMinutes, bookingEnabled: o.bookingEnabled }, 'operations', save);
  const reg = useSection({ ...d.settings.regional }, 'regional', save);
  const [hol, setHol] = useState({ date: '', label: '' });
  const setRow = (i, k, val) => s.setV((x) => ({ ...x, hours: x.hours.map((r, j) => (j === i ? { ...r, [k]: val } : r)) }));
  const transform = (v) => ({ ...v, slotMinutes: Number(v.slotMinutes), hours: v.hours.filter((h) => h.start && h.end) });
  const zones = useMemo(() => [...new Set([...COMMON_TZ, ...allZones()])], []);
  return (
    <div className="stack">
      <form onSubmit={(e) => s.submit(e, transform)} noValidate>
        <Card title="Opening hours" sub="Shown on your website. Doctors’ own hours (Doctors & services) decide which times can be booked.">
          <div className="stack" style={{ gap: 8 }}>
            {[1, 2, 3, 4, 5, 6, 0].map((i) => {
              const r = s.v.hours[i];
              const open = Boolean(r.start || r.end);
              return (
                <div key={i} className="row" style={{ gap: 10 }}>
                  <label className="row" style={{ gap: 8, width: 96 }}>
                    <input type="checkbox" checked={open} onChange={(e) => (e.target.checked ? (setRow(i, 'start', '09:00'), setRow(i, 'end', '17:00')) : (setRow(i, 'start', ''), setRow(i, 'end', '')))} />
                    <b style={{ color: 'var(--ink)' }}>{DAYS[i]}</b>
                  </label>
                  {open ? (
                    <>
                      <input className="in" type="time" aria-label={`${DAYS[i]} opens`} value={r.start} onChange={(e) => setRow(i, 'start', e.target.value)} />
                      <span>to</span>
                      <input className="in" type="time" aria-label={`${DAYS[i]} closes`} value={r.end} onChange={(e) => setRow(i, 'end', e.target.value)} />
                    </>
                  ) : (
                    <span className="meta">Closed</span>
                  )}
                </div>
              );
            })}
            {Object.keys(s.errors)
              .filter((k) => k.startsWith('hours'))
              .slice(0, 1)
              .map((k) => (
                <span key={k} className="err">
                  {s.errors[k]}
                </span>
              ))}
          </div>
        </Card>
        <Card title="Holidays" sub="No bookings can be made on these dates; they’re listed on your website.">
          {s.v.holidays.length ? (
            <div className="list">
              {s.v.holidays.map((h) => (
                <div key={h.date} className="li" style={{ minHeight: 0 }}>
                  <b style={{ width: 120, color: 'var(--ink)' }}>{fmtDay(h.date)}</b>
                  <span className="grow">{h.label}</span>
                  <button type="button" className="btn sm ghost" onClick={() => s.setV((x) => ({ ...x, holidays: x.holidays.filter((y) => y.date !== h.date) }))}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="note">No holidays added.</p>
          )}
          <div className="row">
            <Field label="Date">{(p) => <input {...p} className="in" type="date" value={hol.date} onChange={(e) => setHol({ ...hol, date: e.target.value })} />}</Field>
            <Field label="Name" className="grow">{(p) => <input {...p} className="in" value={hol.label} onChange={(e) => setHol({ ...hol, label: e.target.value })} placeholder="Eid ul-Fitr" />}</Field>
            <button
              type="button"
              className="btn"
              style={{ alignSelf: 'flex-end' }}
              disabled={!hol.date || !hol.label.trim()}
              onClick={() => (s.setV((x) => ({ ...x, holidays: [...x.holidays.filter((y) => y.date !== hol.date), { date: hol.date, label: hol.label.trim() }].sort((a, b) => a.date.localeCompare(b.date)) })), setHol({ date: '', label: '' }))}
            >
              Add holiday
            </button>
          </div>
        </Card>
        <Card title="Appointments">
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={s.v.bookingEnabled} onChange={s.set('bookingEnabled')} /> Patients can book online from the website
          </label>
          <Field label="Default appointment length (minutes)" hint="Used for new doctors. Each doctor can have their own." error={s.errors.slotMinutes}>
            {(p) => <input {...p} className="in" type="number" min="5" max="120" step="5" style={{ width: 120 }} value={s.v.slotMinutes} onChange={s.set('slotMinutes')} />}
          </Field>
          <SaveBar s={s} />
        </Card>
      </form>
      <form onSubmit={reg.submit} noValidate>
        <Card title="Regional" sub="Currency for fees and reports, the clinic’s time zone for “today” and booking times, and the website language.">
          <div className="row">
            <Field label="Currency" error={reg.errors.currency}>
              {(p) => (
                <select {...p} className="in" value={reg.v.currency} onChange={reg.set('currency')}>
                  {CURRENCIES.map(([c, l]) => (
                    <option key={c} value={c}>
                      {c} · {l}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Time zone" error={reg.errors.timezone}>
              {(p) => (
                <select {...p} className="in" value={reg.v.timezone} onChange={reg.set('timezone')}>
                  {zones.map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Language" hint="Sets the page language. Urdu translations aren’t available yet." error={reg.errors.language}>
              {(p) => (
                <select {...p} className="in" value={reg.v.language} onChange={reg.set('language')}>
                  <option value="en">English</option>
                  <option value="ur">Urdu</option>
                </select>
              )}
            </Field>
          </div>
          <SaveBar s={reg} />
        </Card>
      </form>
    </div>
  );
}

/* ---------------- Website ---------------- */
function Website({ d, save, setData }) {
  const w = d.settings.website;
  const s = useSection({ seoTitle: w.seoTitle, seoDescription: w.seoDescription, bannerHeading: w.bannerHeading, bannerText: w.bannerText, showPrices: w.showPrices, customDomain: w.customDomain }, 'website', save);
  const title = s.v.seoTitle || `${d.clinic.name}${d.settings.profile.tagline ? ` · ${d.settings.profile.tagline}` : ''}`;
  const desc = s.v.seoDescription || d.settings.profile.description?.slice(0, 160) || d.settings.profile.tagline;
  // Real deploys: the clinic's own address. Demo / single-file hosting: ?clinic=<slug>.
  const siteUrl = import.meta.env.VITE_HASH_ROUTER === 'true' ? `${location.origin}${location.pathname}?clinic=${d.clinic.slug}#/` : `${location.protocol}//${d.clinic.customDomain || d.clinic.address}${location.port && !d.clinic.customDomain ? `:${location.port}` : ''}/`;
  return (
    <form className="stack" onSubmit={s.submit} noValidate>
      <Card title="Website address">
        <dl className="kv">
          <dt>Your address</dt>
          <dd className="code">{d.clinic.address}</dd>
        </dl>
        <Field label="Your own domain (optional)" error={s.errors.customDomain} hint="Point the domain’s DNS (a CNAME record) at your platform address, then enter it here. HTTPS is set up automatically by the platform.">
          {(p) => <input {...p} className="in" value={s.v.customDomain} onChange={s.set('customDomain')} placeholder="www.yourclinic.pk" />}
        </Field>
        <a className="btn sm" style={{ alignSelf: 'flex-start' }} href={siteUrl} target="_blank" rel="noopener noreferrer">
          <Icon d={ICONS.globe} size={15} /> View website
        </a>
      </Card>
      <Card title="Homepage banner">
        <ImageField kind="banner" url={d.images.banner} onChange={setData} />
        <Field label="Heading" hint={<Count v={s.v.bannerHeading} max={100} />} error={s.errors.bannerHeading}>{(p) => <input {...p} className="in" value={s.v.bannerHeading} onChange={s.set('bannerHeading')} placeholder={d.settings.profile.tagline} />}</Field>
        <Field label="Text" hint={<Count v={s.v.bannerText} max={300} />} error={s.errors.bannerText}>{(p) => <textarea {...p} className="in" rows={3} value={s.v.bannerText} onChange={s.set('bannerText')} />}</Field>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={s.v.showPrices} onChange={s.set('showPrices')} /> Show service prices on the website
        </label>
      </Card>
      <Card title="Search engines" sub="What Google shows for your website. Left empty, your clinic name, tagline and description are used.">
        <Field label="Page title" hint={<Count v={s.v.seoTitle} max={70} />} error={s.errors.seoTitle}>{(p) => <input {...p} className="in" value={s.v.seoTitle} onChange={s.set('seoTitle')} placeholder={title} />}</Field>
        <Field label="Description" hint={<Count v={s.v.seoDescription} max={160} />} error={s.errors.seoDescription}>{(p) => <textarea {...p} className="in" rows={2} value={s.v.seoDescription} onChange={s.set('seoDescription')} placeholder={desc} />}</Field>
        <div className="serp" aria-label="Search result preview">
          <span className="meta">{d.clinic.address}</span>
          <b>{title.slice(0, 70)}</b>
          <span>{(desc || '').slice(0, 160)}</span>
        </div>
        <SaveBar s={s} />
      </Card>
    </form>
  );
}

/* ---------------- Modules ---------------- */
/** Read-only: modules are switched on or off by the platform (Super Admin). */
function Modules({ d }) {
  return (
    <Card title="Modules" sub="The features included for your clinic. Your platform provider switches modules on or off; contact them to change your plan.">
      <div className="list">
        {d.modules.map((m) => (
          <div key={m.key} className="li" style={{ minHeight: 0 }}>
            <span className="grow">
              <b style={{ color: 'var(--ink)' }}>{m.label}</b>
              {m.phase > 1 && <span className="meta"> · available from Phase {m.phase}</span>}
            </span>
            <span className={`pill ${m.on ? 's-done' : 's-cancel'}`}>{m.on ? 'Included' : 'Not included'}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
