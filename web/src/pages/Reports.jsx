import { useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { fmtDay, pkr, parseDate, STATUS } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Bars, HBars, Kpi, ErrorBanner, Empty } from '../components/ui.jsx';

/* ---------------- Overview (last 30 + next 14 days) ---------------- */
export function Reports() {
  const ui = useUi();
  const { data: d, error, reload } = useAsync(() => api.get('/reports/overview'), [ui.version]);
  return (
    <Layout title="Reports" sub="Last 30 days and the next 14 days.">
      <div className="stack">
        <ErrorBanner error={error} onRetry={reload} />
        {!d ? (
          <div className="skeleton" style={{ minHeight: 300 }} />
        ) : (
          <>
            <div className="kpis">
              <Kpi label="Completed · last 30 days" value={d.figures.completed} />
              <Kpi label="No-show rate · last 30 days" value={`${Math.round(d.figures.noShowRate * 100)}%`} />
              <Kpi label="Cancelled · last 30 days" value={d.figures.cancelled} />
              <Kpi label="Booked ahead" value={d.figures.bookedAhead} />
            </div>
            <section className="card">
              <div className="h">
                <h2>Appointments per day</h2>
                <span className="meta">Solid: past · light: booked ahead</span>
              </div>
              <div className="pad">
                <Bars values={d.perDay.map((x) => x.count)} labels={d.perDay.map((x) => fmtDay(x.date))} futureFrom={d.perDay.findIndex((x) => x.future)} label="Appointments per day" />
              </div>
            </section>
            <div className="grid2 even">
              <section className="card"><div className="h"><h2>Top treatments</h2></div><div className="pad"><HBars rows={d.topTreatments} /></div></section>
              <section className="card"><div className="h"><h2>Appointments by doctor</h2></div><div className="pad"><HBars rows={d.byDoctor} /></div></section>
              <section className="card"><div className="h"><h2>How patients book</h2></div><div className="pad"><HBars rows={d.bySource} /></div></section>
              <section className="card"><div className="h"><h2>Outcomes</h2></div><div className="pad"><HBars rows={d.outcomes.map((o) => ({ ...o, key: STATUS[o.key]?.[0] ?? o.key }))} /></div></section>
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}

/* ---------------- Monthly report ---------------- */
const monthKey = (offset) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

function Delta({ c, goodUp = true }) {
  if (!c) return null;
  if (c.value === null) return <small>New this month</small>;
  if (Math.abs(c.value) < 0.5) return <small>No change vs last month</small>;
  const up = c.value > 0;
  const good = up === goodUp;
  return (
    <small style={{ color: good ? 'var(--ok)' : 'var(--bad)' }}>
      {up ? '▲' : '▼'} {Math.abs(c.value)}
      {c.unit === 'pts' ? ' pts' : '%'} <span style={{ color: 'var(--muted)' }}>vs last month</span>
    </small>
  );
}

export function Monthly() {
  const ui = useUi();
  const [offset, setOffset] = useState(-1); // last complete month
  const [doctor, setDoctor] = useState('all');
  const month = monthKey(offset);
  const docs = useAsync(() => api.get('/doctors'), []);
  const { data: r, error, reload } = useAsync(() => api.get(`/reports/monthly${qs({ month, doctor })}`), [month, doctor, ui.version]);
  const label = parseDate(`${month}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(r.summary);
      ui.toast('Summary copied');
    } catch {
      ui.toast('Copy was blocked by the browser');
    }
  };
  const exportCsv = async () => {
    try {
      await api.download(`/reports/monthly.csv${qs({ month, doctor })}`, `monthly-${month}.csv`);
      ui.toast('CSV downloaded');
    } catch (e) {
      ui.toast(e.message);
    }
  };

  const f = r?.figures;
  const hours = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
  const heatMax = r ? Math.max(1, ...Object.values(r.heat)) : 1;

  return (
    <Layout title="Monthly report" sub="Patient visits, payments and doctor performance for one month.">
      <div className="stack">
        <div className="row">
          <button className="btn sm" onClick={() => setOffset(offset - 1)} aria-label="Previous month">
            ←
          </button>
          <h2 style={{ fontSize: 22, minWidth: 180, textAlign: 'center' }}>{label}</h2>
          <button className="btn sm" onClick={() => setOffset(offset + 1)} disabled={offset >= 0} aria-label="Next month">
            →
          </button>
          {r?.isCurrentMonth && <span className="pill s-await">Month to date</span>}
          <span className="grow" />
          <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            Doctor
            <select className="in" value={doctor} onChange={(e) => setDoctor(e.target.value)}>
              <option value="all">All doctors</option>
              {docs.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" onClick={copySummary} disabled={!r}>
            Copy summary
          </button>
          <button className="btn" onClick={exportCsv}>
            Export CSV
          </button>
        </div>
        <ErrorBanner error={error} onRetry={reload} />
        {!r ? (
          <div className="skeleton" style={{ minHeight: 400 }} />
        ) : (
          <>
            <div className="kpis">
              <Kpi label="Patient visits" value={f.visits}>
                <Delta c={r.changes.visits} />
              </Kpi>
              <Kpi label="Revenue collected" value={pkr(f.revenue)}>
                <Delta c={r.changes.revenue} />
              </Kpi>
              <Kpi label="Unique patients" value={f.uniquePatients} sub={`${f.newPatients} new · ${f.returningPatients} returning`} />
              <Kpi label="Outstanding" value={<span style={{ color: f.outstanding ? 'var(--warn)' : 'inherit' }}>{pkr(f.outstanding)}</span>}>
                <Delta c={r.changes.outstanding} goodUp={false} />
              </Kpi>
              <Kpi label="Average per paid visit" value={pkr(f.avgPerPaidVisit)}>
                <Delta c={r.changes.avgPerPaidVisit} />
              </Kpi>
              <Kpi label="No-show rate" value={`${Math.round(f.noShowRate * 100)}%`}>
                <Delta c={r.changes.noShowRate} goodUp={false} />
              </Kpi>
              <Kpi label="Cancellations" value={f.cancellations}>
                <Delta c={r.changes.cancellations} goodUp={false} />
              </Kpi>
              <Kpi label="Waived fees" value={pkr(f.waived)} sub={`${f.paidVisits} paid visits`} />
            </div>

            <div className="grid2 even">
              <section className="card">
                <div className="h">
                  <h2>Patient visits per day</h2>
                  <span className="meta">Completed visits</span>
                </div>
                <div className="pad">
                  <Bars values={r.daily.map((x) => x.visits)} labels={r.daily.map((x) => fmtDay(x.date))} label="Completed visits per day" format={(v) => `${v} visits`} />
                </div>
              </section>
              <section className="card">
                <div className="h">
                  <h2>Revenue per day</h2>
                  <span className="meta">Payments received</span>
                </div>
                <div className="pad">
                  <Bars values={r.daily.map((x) => x.revenue)} labels={r.daily.map((x) => fmtDay(x.date))} label="Revenue per day" format={pkr} />
                </div>
              </section>
            </div>

            <div className="grid2 even">
              <section className="card"><div className="h"><h2>Revenue by payment method</h2></div><div className="pad"><HBars rows={r.revenueByMethod} format={pkr} /></div></section>
              <section className="card"><div className="h"><h2>Payment status</h2></div><div className="pad"><HBars rows={r.paymentStatus} format={pkr} /></div></section>
              <section className="card"><div className="h"><h2>Revenue by treatment</h2></div><div className="pad"><HBars rows={r.revenueByTreatment} format={pkr} /></div></section>
              <section className="card"><div className="h"><h2>Visits by treatment</h2></div><div className="pad"><HBars rows={r.visitsByTreatment} /></div></section>
              <section className="card"><div className="h"><h2>How patients booked</h2></div><div className="pad"><HBars rows={r.visitsBySource} /></div></section>
              <section className="card">
                <div className="h"><h2>Patients by age and gender</h2></div>
                <div className="pad">
                  <HBars rows={r.patientsByAge} />
                  <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 10 }}>
                    <HBars rows={r.patientsByGender} />
                  </div>
                </div>
              </section>
            </div>

            <section className="card">
              <div className="h">
                <h2>Busiest days and hours</h2>
                <span className="meta">Completed visits · darker is busier</span>
              </div>
              <div className="pad scroll">
                <table style={{ minWidth: 460 }}>
                  <thead>
                    <tr>
                      <th />
                      {hours.map((h) => (
                        <th key={h} className="num">{`${h}:00`}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                      <tr key={d}>
                        <th style={{ background: 'none' }}>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]}</th>
                        {hours.map((h) => {
                          const v = r.heat[`${d}-${h}`] || 0;
                          return (
                            <td key={h} className="num" title={`${v} visits`} style={{ background: `color-mix(in srgb,var(--solid) ${Math.round((v / heatMax) * 85)}%,var(--surface))`, color: v / heatMax > 0.5 ? '#fff' : 'var(--body)', border: '2px solid var(--surface)', borderRadius: 6 }}>
                              {v || ''}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card">
              <div className="h"><h2>Doctor performance</h2></div>
              <div className="scroll">
                <table className="stackt">
                  <thead>
                    <tr>
                      <th>Doctor</th>
                      <th className="num">Visits</th>
                      <th className="num">Revenue</th>
                      <th className="num">Avg per visit</th>
                      <th className="num">No-show rate</th>
                      <th className="num">Outstanding</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.byDoctor.map((x) => (
                      <tr key={x.id}>
                        <td data-l="Doctor"><b>{x.name}</b><div className="meta">{x.title}</div></td>
                        <td data-l="Visits" className="num">{x.visits}</td>
                        <td data-l="Revenue" className="num nw">{pkr(x.revenue)}</td>
                        <td data-l="Avg per visit" className="num nw">{pkr(x.avgPerPaidVisit)}</td>
                        <td data-l="No-show rate" className="num">{Math.round(x.noShowRate * 100)}%</td>
                        <td data-l="Outstanding" className="num nw">{pkr(x.outstanding)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card">
              <div className="h">
                <h2>
                  Unpaid visits <span className="meta" style={{ fontWeight: 400 }}>· {r.unpaid.length} · {pkr(f.outstanding)}</span>
                </h2>
              </div>
              {r.unpaid.length ? (
                <div className="scroll">
                  <table className="stackt">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Patient</th>
                        <th>Treatment</th>
                        <th className="num">Fee</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {r.unpaid.map((a) => (
                        <tr key={a.id}>
                          <td data-l="Date" className="nw">{fmtDay(a.date)}</td>
                          <td data-l="Patient"><b>{a.patientName}</b><div className="meta">{a.patientPhone}</div></td>
                          <td data-l="Treatment">{a.treatment}</td>
                          <td data-l="Fee" className="num nw">{pkr(a.fee)}</td>
                          <td>
                            <button className="btn sm" onClick={() => ui.openAppointment(a.id)}>
                              Record payment
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title="Nothing outstanding">Every completed visit this month is paid or waived.</Empty>
              )}
            </section>
          </>
        )}
      </div>
    </Layout>
  );
}

/* ---------------- Departments (money, lab, pharmacy, wards) ---------------- */
export function Departments() {
  const ui = useUi();
  const today = new Date().toISOString().slice(0, 10);
  const [range, setRange] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const { data: d, error, reload } = useAsync(() => api.get(`/reports/departments${qs(range)}`), [range.from, range.to, ui.version]);
  const preset = (days) => setRange({ from: new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10), to: today });
  return (
    <Layout title="Department report" sub="Money in, laboratory, pharmacy and wards for the dates you choose.">
      <div className="stack">
        <section className="card pad row" style={{ alignItems: 'flex-end' }}>
          <label className="field">
            From
            <input className="in" type="date" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          </label>
          <label className="field">
            To
            <input className="in" type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </label>
          <button className="btn sm" onClick={() => setRange({ from: `${today.slice(0, 7)}-01`, to: today })}>This month</button>
          <button className="btn sm" onClick={() => preset(7)}>Last 7 days</button>
          <button className="btn sm" onClick={() => preset(90)}>Last 90 days</button>
        </section>
        <ErrorBanner error={error} onRetry={reload} />
        {!d ? (
          <div className="skeleton" style={{ minHeight: 300 }} />
        ) : (
          <>
            <div className="kpis">
              {d.modules.billing && <Kpi label="Billed" value={pkr(d.money.billed)} sub="after discounts" />}
              {d.modules.billing && <Kpi label="Collected" value={pkr(d.money.collected)} sub="net of refunds" />}
              {d.modules.billing && <Kpi label="Still owed" value={pkr(d.money.outstanding)} sub="all open bills" />}
              {d.modules.ipd && <Kpi label="Bed occupancy" value={`${d.wards.occupancy}%`} sub={`${d.wards.occupied} of ${d.wards.beds} beds now`} />}
            </div>
            <div className="grid2 even">
              {d.modules.billing && (
                <section className="card">
                  <div className="h"><h2>Billed by department</h2></div>
                  <div className="pad"><HBars rows={d.money.revenue.map((x) => ({ key: x.name, value: x.value }))} format={pkr} /></div>
                </section>
              )}
              {d.modules.billing && (
                <section className="card">
                  <div className="h"><h2>Money received by method</h2></div>
                  <div className="pad"><HBars rows={d.money.methods.map((x) => ({ key: x.name, value: x.value }))} format={pkr} /></div>
                </section>
              )}
              {d.modules.lab && (
                <section className="card">
                  <div className="h">
                    <h2>Laboratory</h2>
                    <span className="meta">{d.lab.orders} orders · {d.lab.tests} tests</span>
                  </div>
                  <div className="pad stack" style={{ gap: 12 }}>
                    <div className="sumrow"><span>Verified</span><span>{d.lab.verified}</span></div>
                    <div className="sumrow"><span>With an abnormal result</span><span>{d.lab.abnormal}</span></div>
                    <div className="sumrow"><span>Average time to verified report</span><span>{d.lab.avgTurnaroundHours ? `${d.lab.avgTurnaroundHours} h` : '—'}</span></div>
                    <b style={{ color: 'var(--ink)' }}>Most requested</b>
                    <HBars rows={d.lab.top.map((x) => ({ key: x.name, value: x.value }))} />
                  </div>
                </section>
              )}
              {d.modules.pharmacy && (
                <section className="card">
                  <div className="h">
                    <h2>Pharmacy</h2>
                    <span className="meta">{d.pharmacy.sales} sales · {pkr(d.pharmacy.total)}</span>
                  </div>
                  <div className="pad stack" style={{ gap: 12 }}>
                    <div className="sumrow"><span>Stock value now (at cost)</span><span>{pkr(d.pharmacy.stockValue)}</span></div>
                    <div className="sumrow"><span>Batches expiring within 90 days</span><span>{d.pharmacy.expiringIn90Days}</span></div>
                    <b style={{ color: 'var(--ink)' }}>Most sold (units)</b>
                    <HBars rows={d.pharmacy.top.map((x) => ({ key: x.name, value: x.value }))} />
                  </div>
                </section>
              )}
              {d.modules.ipd && (
                <section className="card">
                  <div className="h"><h2>Wards</h2></div>
                  <div className="pad stack" style={{ gap: 12 }}>
                    <div className="sumrow"><span>Admitted in this period</span><span>{d.wards.admitted}</span></div>
                    <div className="sumrow"><span>Discharged in this period</span><span>{d.wards.discharged}</span></div>
                    <div className="sumrow"><span>Average stay</span><span>{d.wards.avgStayDays ? `${d.wards.avgStayDays} days` : '—'}</span></div>
                  </div>
                </section>
              )}
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
