import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { Link } from '../lib/router.jsx';
import { fmtDay, pkr, initials } from '../lib/format.js';

/**
 * Patient portal on the clinic website: sign in with a mobile number and a one-time code, then
 * see appointments, prescriptions, verified lab results and bills for everyone on that number.
 */
export function PortalPage({ site }) {
  const [me, setMe] = useState(undefined); // undefined = checking, null = signed out
  const load = () => api.get('/portal/me').then(setMe, () => setMe(null));
  useEffect(() => {
    if (site.portal) load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const signOut = async () => {
    await api.post('/portal/logout').catch(() => {});
    setMe(null);
  };
  return (
    <div className="site">
      <header className="s-head">
        <div className="s-wrap s-headin">
          <Link to="/" className="s-brand" aria-label={`${site.clinic.name} home`}>
            {site.brand.logoUrl ? <img src={api.url(site.brand.logoUrl)} alt="" /> : <span className="mark">{initials(site.clinic.name).slice(0, 1)}</span>}
            <b>{site.clinic.name}</b>
          </Link>
          <span style={{ flex: 1 }} />
          {me && (
            <button className="btn" onClick={signOut}>
              Sign out
            </button>
          )}
        </div>
      </header>
      <main id="main">
        <div className="s-wrap" style={{ paddingTop: 32, paddingBottom: 64, display: 'flex', flexDirection: 'column', gap: 20 }}>
        {!site.portal ? (
          <section className="s-card" style={{ padding: 28 }}>
            <h1 style={{ fontSize: 26 }}>Patient portal</h1>
            <p>This clinic doesn’t offer online records yet. Please call {site.contact.phones?.[0] ?? 'the clinic'} for reports or bills.</p>
          </section>
        ) : me === undefined ? (
          <p>Loading…</p>
        ) : me === null ? (
          <SignIn onDone={load} />
        ) : (
          <Records me={me} />
        )}
        </div>
      </main>
    </div>
  );
}

function SignIn({ onDone }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState('phone');
  const [hint, setHint] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const ask = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post('/portal/otp', { phone });
      setStep('code');
      setErr('');
      setHint(r.devCode ? `Demo only, no message is really sent: your code is ${r.devCode}` : '');
    } catch (x) {
      setErr(x.fields?.phone || x.message);
    } finally {
      setBusy(false);
    }
  };
  const verify = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/portal/verify', { phone, code });
      onDone();
    } catch (x) {
      setErr(x.fields?.code || x.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="s-card" style={{ padding: 28, maxWidth: 460, width: '100%', alignSelf: 'center', gap: 14 }}>
      <h1 style={{ fontSize: 26 }}>Your records</h1>
      <p>See your appointments, prescriptions, lab reports and bills. We’ll send a code to the mobile number you gave the clinic.</p>
      {step === 'phone' ? (
        <form className="s-form" style={{ display: 'flex', flexDirection: 'column' }} onSubmit={ask} noValidate>
          <label className="field">
            Mobile number
            <input className="in" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="03XX XXXXXXX" aria-invalid={Boolean(err)} />
          </label>
          {err && <div className="banner err" role="alert">{err}</div>}
          <button className="btn pri" disabled={busy}>
            Send code
          </button>
        </form>
      ) : (
        <form className="s-form" style={{ display: 'flex', flexDirection: 'column' }} onSubmit={verify} noValidate>
          <p style={{ margin: 0 }}>
            If <b>{phone}</b> is registered with us, a 6-digit code is on its way by WhatsApp or SMS. It works for 10 minutes.
          </p>
          {hint && <div className="banner">{hint}</div>}
          <label className="field">
            Code
            <input className="in" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-invalid={Boolean(err)} />
          </label>
          {err && <div className="banner err" role="alert">{err}</div>}
          <button className="btn pri" disabled={busy || code.length !== 6}>
            Sign in
          </button>
          <button type="button" className="btn ghost" onClick={() => (setStep('phone'), setCode(''), setErr(''))}>
            Use another number
          </button>
        </form>
      )}
    </section>
  );
}

const APPT = { await: 'Waiting for the clinic', conf: 'Confirmed', arrived: 'Arrived', done: 'Completed', cancel: 'Cancelled', noshow: 'Missed' };
const FLAG = { H: 'High', L: 'Low', A: 'Abnormal' };

function Records({ me }) {
  const [who, setWho] = useState(me.patients[0].id);
  const [tab, setTab] = useState('appointments');
  const p = me.patients.find((x) => x.id === who) ?? me.patients[0];
  const upcoming = p.appointments.filter((a) => a.upcoming);
  const past = p.appointments.filter((a) => !a.upcoming);
  const tabs = [
    ['appointments', `Appointments (${p.appointments.length})`],
    ['prescriptions', `Prescriptions (${p.prescriptions.length})`],
    ['lab', `Lab reports (${p.labReports.length})`],
    ['bills', `Bills (${p.bills.length})`],
  ];
  return (
    <>
      <div>
        <h1 style={{ fontSize: 28 }}>Your records</h1>
        <p style={{ margin: 0 }}>Signed in with the number ending {me.phoneEnding}. Questions? Call {me.clinic.phone || 'the clinic'}.</p>
      </div>
      {me.patients.length > 1 && (
        <div className="chips" role="group" aria-label="Patient">
          {me.patients.map((x) => (
            <button key={x.id} className="chip" aria-pressed={x.id === p.id} onClick={() => setWho(x.id)}>
              {x.name}
            </button>
          ))}
        </div>
      )}
      <section className="s-card" style={{ padding: 20 }}>
        <div>
          <b style={{ fontSize: 18 }}>{p.name}</b> <span style={{ opacity: 0.75 }}>· {p.mrNumber}</span>
        </div>
        {p.allergies.length > 0 && <p style={{ margin: '6px 0 0', color: '#B42318' }}>Allergies: {p.allergies.join(', ')}</p>}
      </section>
      <div className="chips" role="group" aria-label="Records">
        {tabs.map(([k, l]) => (
          <button key={k} className="chip" aria-pressed={tab === k} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'appointments' && (
        <Group empty="No appointments yet.">
          {[...upcoming, ...past].map((a) => (
            <Row key={a.ref} title={`${fmtDay(a.date)} · ${a.time}`} tag={a.upcoming ? 'Upcoming' : APPT[a.status] ?? a.status}>
              {a.service} with {a.doctor} · Ref {a.ref}
            </Row>
          ))}
        </Group>
      )}
      {tab === 'prescriptions' && (
        <Group empty="No prescriptions yet.">
          {p.prescriptions.map((rx) => (
            <Row key={rx.number ?? rx.date} title={`${fmtDay(rx.date)} · ${rx.doctor}`} tag={rx.number}>
              {rx.diagnoses.length > 0 && <div>Diagnosis: {rx.diagnoses.join(', ')}</div>}
              <ol style={{ margin: '6px 0', paddingLeft: 20 }}>
                {rx.items.map((m, i) => (
                  <li key={i}>
                    <b>{m.name}</b> {[m.dose, m.frequency, m.durationDays ? `${m.durationDays} days` : ''].filter(Boolean).join(' · ')}
                    {m.instructions && <div style={{ opacity: 0.8 }}>{m.instructions}</div>}
                    {m.instructionsUr && <div lang="ur" dir="rtl" style={{ opacity: 0.8 }}>{m.instructionsUr}</div>}
                  </li>
                ))}
              </ol>
              {rx.advice && <div>Advice: {rx.advice}</div>}
              {rx.followUp && <div>Follow-up: {fmtDay(rx.followUp)}</div>}
            </Row>
          ))}
        </Group>
      )}
      {tab === 'lab' && (
        <Group empty="No verified lab reports yet. Results appear here once the laboratory has checked them.">
          {p.labReports.map((o) => (
            <Row key={o.ref} title={`${fmtDay(o.date)} · ${o.ref}`}>
              {o.tests.map((t) => (
                <div key={t.name} style={{ marginTop: 8 }}>
                  <b>{t.name}</b>
                  <table className="s-hours">
                    <thead>
                      <tr>
                        <th>Test</th>
                        <th>Result</th>
                        <th>Normal range</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.results.map((x) => (
                        <tr key={x.name}>
                          <td>{x.name}</td>
                          <td style={x.flag ? { color: '#B42318', fontWeight: 700 } : undefined}>
                            {x.value} {x.unit} {x.flag && `(${FLAG[x.flag]})`}
                          </td>
                          <td>{x.ref}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {t.comment && <p style={{ margin: '4px 0 0' }}>{t.comment}</p>}
                </div>
              ))}
            </Row>
          ))}
        </Group>
      )}
      {tab === 'bills' && (
        <Group empty="No bills yet.">
          {p.bills.map((b) => (
            <Row key={b.ref} title={`${fmtDay(b.date)} · ${b.ref}`} tag={b.balance > 0 ? `${pkr(b.balance)} due` : b.status === 'refunded' ? 'Refunded' : 'Paid'}>
              {b.items.join(', ')} · total {pkr(b.total)}, paid {pkr(b.paid)}
            </Row>
          ))}
        </Group>
      )}
      <p style={{ fontSize: 14, opacity: 0.75 }}>This is a copy of your records for information. Ask your doctor about anything you don’t understand.</p>
    </>
  );
}

const Group = ({ children, empty }) => (children?.length ? <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div> : <section className="s-card" style={{ padding: 20 }}>{empty}</section>);
const Row = ({ title, tag, children }) => (
  <section className="s-card" style={{ padding: 18 }}>
    <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
      <b style={{ fontSize: 16 }}>{title}</b>
      {tag && <span className="s-tag">{tag}</span>}
    </div>
    <div style={{ marginTop: 4 }}>{children}</div>
  </section>
);
