import { useState } from 'react';
import { api } from '../lib/api.js';
import { useUi, useAuth } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { Link } from '../lib/router.jsx';
import { fmtDay, relTime } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { StatusPill, Empty, ErrorBanner, Kpi, Icon, ICONS } from '../components/ui.jsx';
import { runAction, decideMove } from '../features/actions.js';
import { RejectDialog } from '../features/Dialogs.jsx';

/** Where each role's own work lives, shown at the top of "My day". */
const COMING = {
  doctor: 'Your patients wait in My queue; lab results and admitted patients are a click away.',
  lab_technician: 'Orders to collect, results to enter and reports to verify are in the Laboratory worklist.',
  pharmacist: 'Signed prescriptions wait in Pharmacy; counter sales, stock and expiries are there too.',
  nurse: 'Record vitals from the OPD queue; chart vitals and doses for admitted patients in Wards.',
  accountant: 'Bills, payments and the day’s cash closing are in Billing; expenses and payroll in Accounts.',
};

/**
 * Home page. Clinic admins get the clinic overview; other roles get "My day": only the
 * parts their permissions allow, with the actions they can take.
 */
export function Today() {
  const ui = useUi();
  const { user, brand } = useAuth();
  const can = (p) => user?.permissions?.includes(p);
  const admin = user?.role === 'clinic_admin';
  const { data: d, error, reload } = useAsync(() => api.get('/dashboard/today'), [ui.version]);
  const [rejecting, setRejecting] = useState(null);

  const h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const sub = `${greet}, ${user?.name?.replace(/^Dr\.?\s*/, '').split(' ')[0] ?? ''} · ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`;
  const nowHM = `${String(h).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;
  const live = d?.appointments.filter((a) => ['conf', 'arrived'].includes(a.status)) ?? [];
  const next = live.find((a) => a.time >= nowHM) ?? live[0];
  const seeAppts = can('appointments.view');
  const editAppts = can('appointments.edit');
  const seeInbox = can('inbox.view') && brand?.modules?.inbox !== false;

  const quick = [
    seeAppts && { label: user?.doctorId ? 'My queue' : 'OPD queue', icon: 'queue', to: '/opd' },
    can('appointments.create') && { label: 'New booking', icon: 'plus', onClick: () => ui.openBooking() },
    can('patients.view') && { label: 'Find or register patient', icon: 'patients', to: '/patients' },
    seeAppts && { label: 'Schedule', icon: 'schedule', to: '/schedule' },
    can('lab.view') && brand?.modules?.lab !== false && { label: 'Laboratory', icon: 'lab', to: '/lab' },
    can('pharmacy.view') && brand?.modules?.pharmacy !== false && { label: 'Pharmacy', icon: 'pharmacy', to: '/pharmacy' },
    can('ipd.view') && brand?.modules?.ipd !== false && { label: 'Wards', icon: 'ipd', to: '/ipd' },
    can('billing.view') && brand?.modules?.billing !== false && { label: 'Billing', icon: 'billing', to: '/billing' },
    can('doctors.view') && !user?.doctorId && { label: 'Doctors & services', icon: 'doctors', to: '/doctors' },
  ].filter(Boolean);

  return (
    <Layout title={admin ? 'Clinic overview' : 'My day'} sub={sub}>
      <div className="stack">
        <ErrorBanner error={error} onRetry={reload} />
        <StaffAlerts />
        {!admin && (
          <section className="card pad mydayhead">
            <div>
              <span className="rolechip">{user?.roleLabel}</span>
              <h2 style={{ fontSize: 20, marginTop: 8 }}>{brand?.name}</h2>
              {COMING[user?.role] && <p className="meta" style={{ margin: '4px 0 0' }}>{COMING[user.role]}</p>}
            </div>
            <div className="quick">
              {quick.map((q) =>
                q.to ? (
                  <Link key={q.label} to={q.to} className="btn">
                    <Icon d={ICONS[q.icon]} size={16} /> {q.label}
                  </Link>
                ) : (
                  <button key={q.label} className="btn pri" onClick={q.onClick}>
                    <Icon d={ICONS[q.icon]} size={16} /> {q.label}
                  </button>
                ),
              )}
            </div>
          </section>
        )}
        {!d ? (
          <div className="skeleton" style={{ minHeight: 320 }} />
        ) : (
          <>
            {admin && (
              <div className="kpis">
                <Kpi as={Link} to="/schedule" label="Today" value={d.appointments.length} sub={`${d.stillToSee} still to see`} />
                <Kpi as={Link} to="/requests" label="Requests" value={d.requestCount} sub="waiting for a decision" />
                <Kpi as={Link} to="/appointments" label="Next 7 days" value={d.next7} sub="booked" />
                {seeInbox && <Kpi as={Link} to="/inbox" label="New messages" value={d.messages.length} sub="in the inbox" />}
              </div>
            )}
            {(seeAppts || seeInbox) && (
              <div className="grid2">
                {seeAppts && (
                  <section className="card">
                    <div className="h">
                      <h2>{admin ? "Today's appointments" : `Today’s queue · ${d.appointments.length}`}</h2>
                      <Link className="btn sm" to="/schedule">
                        Open schedule
                      </Link>
                    </div>
                    <div className="list">
                      {d.appointments.length ? (
                        d.appointments.map((a) => (
                          <div key={a.id} className={`li ${next?.id === a.id ? 'now' : ''}`}>
                            <span className="time">{a.time}</span>
                            <button className="grow linkish" onClick={() => ui.openAppointment(a.id)}>
                              <b style={{ color: 'var(--ink)' }}>{a.patient.name}</b> {next?.id === a.id && <span className="tagnext">· Next up</span>}
                              <div className="meta">
                                {a.treatment.name} · {a.doctor.name}
                                {a.video ? ' · Video' : ''}
                              </div>
                            </button>
                            <span className="acts row" style={{ gap: 6 }}>
                              <StatusPill status={a.status} />
                              {editAppts && a.status === 'conf' && (
                                <>
                                  <button className="btn sm" onClick={() => runAction(ui, a, 'arrive')}>
                                    Arrived
                                  </button>
                                  <button className="btn sm ghost" onClick={() => runAction(ui, a, 'noshow')}>
                                    No-show
                                  </button>
                                </>
                              )}
                              {editAppts && a.status === 'arrived' && (
                                <button className="btn sm navy" onClick={() => runAction(ui, a, 'complete')}>
                                  Done
                                </button>
                              )}
                            </span>
                          </div>
                        ))
                      ) : (
                        <Empty title="No appointments today">Free consultation times show on the schedule.</Empty>
                      )}
                    </div>
                  </section>
                )}
                <div className="stack">
                  {seeAppts && editAppts && (
                    <section className="card">
                      <div className="h">
                        <h2>
                          Needs a decision <span className="meta" style={{ fontWeight: 400 }}>· oldest first</span>
                        </h2>
                        <Link className="btn sm" to="/requests">
                          All {d.requestCount}
                        </Link>
                      </div>
                      <div className="list">
                        {d.requests.length ? (
                          d.requests.map((a) => (
                            <div key={a.id} className="li" style={{ flexWrap: 'wrap' }}>
                              <div className="grow" style={{ minWidth: 160 }}>
                                <b style={{ color: 'var(--ink)' }}>{a.patient.name}</b>
                                <div className="meta">
                                  {a.moveRequest ? 'Asks to move · ' : ''}
                                  {a.treatment.name} · {fmtDay(a.moveRequest?.date ?? a.date)} {a.moveRequest?.time ?? a.time}
                                </div>
                              </div>
                              <span className="row" style={{ gap: 6 }}>
                                {a.moveRequest ? (
                                  <>
                                    <button className="btn sm pri" onClick={() => decideMove(ui, a, 'approve')}>
                                      Approve move
                                    </button>
                                    <button className="btn sm" onClick={() => decideMove(ui, a, 'decline')}>
                                      Decline
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button className="btn sm pri" onClick={() => runAction(ui, a, 'approve')}>
                                      Approve
                                    </button>
                                    <button className="btn sm danger" onClick={() => setRejecting(a)}>
                                      Reject
                                    </button>
                                  </>
                                )}
                              </span>
                            </div>
                          ))
                        ) : (
                          <Empty title="All caught up">New requests from the website appear here.</Empty>
                        )}
                      </div>
                    </section>
                  )}
                  {seeInbox && (
                    <section className="card">
                      <div className="h">
                        <h2>Inbox</h2>
                        <Link className="btn sm" to="/inbox">
                          Open
                        </Link>
                      </div>
                      <div className="list">
                        {d.messages.length ? (
                          d.messages.map((m) => (
                            <Link key={m.id} to="/inbox" className="li" style={{ textDecoration: 'none', color: 'inherit' }}>
                              <div className="grow">
                                <b style={{ color: 'var(--ink)' }}>{m.name}</b>
                                <div className="meta">
                                  {m.subject} · {relTime(m.createdAt)}
                                </div>
                              </div>
                            </Link>
                          ))
                        ) : (
                          <Empty title="No new messages" />
                        )}
                      </div>
                    </section>
                  )}
                </div>
              </div>
            )}
            {!seeAppts && !seeInbox && (
              <section className="card">
                <Empty title="Nothing waiting for you">{COMING[user?.role] ?? 'Your clinic admin decides what your role can see.'}</Empty>
              </section>
            )}
          </>
        )}
      </div>
      <RejectDialog open={Boolean(rejecting)} onClose={() => setRejecting(null)} onConfirm={(reason) => runAction(ui, rejecting, 'reject', { reason })} />
    </Layout>
  );
}

/** Things waiting on someone (expired stock, reports to verify, beds to free…), for this role only. */
function StaffAlerts() {
  const ui = useUi();
  const { data } = useAsync(() => api.get('/dashboard/alerts'), [ui.version]);
  if (!data?.length) return null;
  return (
    <section className="card" aria-label="Needs attention">
      <div className="h"><h2>Needs attention</h2></div>
      <div className="list">
        {data.map((a) => (
          <Link key={a.text} to={a.to} className="li click rowlink">
            <span className={`dot t-${a.level}`} aria-hidden="true" />
            <span className="grow">{a.text}</span>
            <span className="meta">Open</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
