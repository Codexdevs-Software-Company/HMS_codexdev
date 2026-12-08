import { useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { ymd, addDays, parseDate, fmtDay, STATUS } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { StatusPill, ErrorBanner, Empty } from '../components/ui.jsx';

const HOURS = Array.from({ length: 11 }, (_, i) => 9 + i); // 09:00–19:00 rows
const mondayOf = (s) => addDays(s, -((parseDate(s).getDay() + 6) % 7));

export function Schedule() {
  const ui = useUi();
  const [start, setStart] = useState(() => mondayOf(ymd()));
  const [doctor, setDoctor] = useState('all');
  const [day, setDay] = useState(ymd());
  const docs = useAsync(() => api.get('/doctors'), []);
  const { data, error, reload } = useAsync(() => api.get(`/schedule/week${qs({ start, doctor })}`), [start, doctor, ui.version]);
  const today = ymd();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));

  /** For a day/hour: the first booking, else whether any doctor has a free slot that hour. */
  const cell = (date, h) => {
    const appts = data?.appointments.filter((a) => a.date === date && Number(a.time.slice(0, 2)) === h) ?? [];
    const dayInfo = data?.days.find((x) => x.date === date);
    const free = dayInfo?.doctors.flatMap((d) => d.free.filter((t) => Number(t.slice(0, 2)) === h).map((t) => ({ doctorId: d.id, time: t }))) ?? [];
    const working = dayInfo?.doctors.some((d) => d.working.some((t) => Number(t.slice(0, 2)) === h));
    return { appts, free, working };
  };

  const shift = (n) => {
    const s = addDays(start, n * 7);
    setStart(s);
    setDay(s);
  };

  return (
    <Layout title="Schedule" sub="Free times, bookings and breaks by week.">
      <div className="stack">
        <div className="row">
          <button className="btn sm" onClick={() => shift(-1)} aria-label="Previous week">
            ←
          </button>
          <button className="btn sm" onClick={() => (setStart(mondayOf(today)), setDay(today))}>
            This week
          </button>
          <button className="btn sm" onClick={() => shift(1)} aria-label="Next week">
            →
          </button>
          <b style={{ color: 'var(--ink)', marginLeft: 6 }}>
            {fmtDay(days[0])} – {fmtDay(days[6])}
          </b>
          <span className="grow" />
          <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            Doctor
            <select className="in" value={doctor} onChange={(e) => setDoctor(e.target.value)}>
              <option value="all">All doctors</option>
              {docs.data?.filter((d) => d.active).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <ErrorBanner error={error} onRetry={reload} />
        {!data ? (
          <div className="skeleton" style={{ minHeight: 400 }} />
        ) : !data.doctors.length ? (
          <Empty title="No doctors yet">Add a doctor under Doctors & services to start taking appointments.</Empty>
        ) : (
          <>
            {/* Desktop: week grid */}
            <section className="card scroll wk-desk">
              <div className="week">
                <div className="hr" style={{ background: 'var(--alt)', borderBottom: '1px solid var(--line)' }} />
                {days.map((d) => (
                  <div key={d} className={`dh ${d === today ? 'today' : ''}`}>
                    {parseDate(d).toLocaleDateString('en-GB', { weekday: 'short' })}
                    <small>{parseDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</small>
                  </div>
                ))}
                {HOURS.map((h) => (
                  <Row key={h} h={h} days={days} cell={cell} ui={ui} today={today} />
                ))}
              </div>
            </section>
            {/* Phone: one day as a list */}
            <div className="wk-mob stack">
              <div className="chips" role="group" aria-label="Day">
                {days.map((d) => (
                  <button key={d} className="chip" aria-pressed={d === day} onClick={() => setDay(d)}>
                    {parseDate(d).toLocaleDateString('en-GB', { weekday: 'short' })}
                    <b>{parseDate(d).getDate()}</b>
                  </button>
                ))}
              </div>
              <section className="card agenda list">
                {HOURS.map((h) => {
                  const c = cell(day, h);
                  if (!c.working && !c.appts.length) return null;
                  return c.appts.length ? (
                    c.appts.map((a) => (
                      <button key={a.id} className="li linkish" style={{ width: '100%' }} onClick={() => ui.openAppointment(a.id)}>
                        <span className="time">{a.time}</span>
                        <div className="grow">
                          <b style={{ color: 'var(--ink)' }}>{a.patient.name}</b>
                          <div className="meta">
                            {a.treatment.name} · {a.doctor.name}
                          </div>
                        </div>
                        <StatusPill status={a.status} />
                      </button>
                    ))
                  ) : (
                    <div key={h} className="li">
                      <span className="time">{`${String(h).padStart(2, '0')}:00`}</span>
                      <span className="free grow">{c.free.length ? `${c.free.length} free` : 'Break'}</span>
                      {c.free[0] && (
                        <button className="btn sm" onClick={() => ui.openBooking({ date: day, time: c.free[0].time, doctorId: c.free[0].doctorId })}>
                          Book
                        </button>
                      )}
                    </div>
                  );
                })}
              </section>
            </div>
            <p className="note">Tap a free time to book it for a patient on the phone or at the desk. Striped cells are breaks or hours nobody works.</p>
          </>
        )}
      </div>
    </Layout>
  );
}

function Row({ h, days, cell, ui, today }) {
  return (
    <>
      <div className="hr">{`${String(h).padStart(2, '0')}:00`}</div>
      {days.map((d) => {
        const c = cell(d, h);
        if (c.appts.length) {
          const a = c.appts[0];
          return (
            <div key={d} className="cell">
              <button className={`ev ${STATUS[a.status][1]}`} onClick={() => ui.openAppointment(a.id)} aria-label={`${a.patient.name}, ${a.time}`}>
                <b>
                  {a.time} {a.patient.name}
                  {c.appts.length > 1 ? ` +${c.appts.length - 1}` : ''}
                </b>
                {a.treatment.name}
              </button>
            </div>
          );
        }
        if (c.free.length && d >= today)
          return (
            <div
              key={d}
              className="cell free"
              role="button"
              tabIndex={0}
              aria-label={`Book ${d} ${c.free[0].time}`}
              onClick={() => ui.openBooking({ date: d, time: c.free[0].time, doctorId: c.free[0].doctorId })}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), ui.openBooking({ date: d, time: c.free[0].time, doctorId: c.free[0].doctorId }))}
            />
          );
        return <div key={d} className={`cell ${c.working ? '' : 'off'}`} />;
      })}
    </>
  );
}
