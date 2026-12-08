import { useEffect, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync, useDebounced } from '../lib/hooks.js';
import { useRouter, Link } from '../lib/router.jsx';
import { fmtDateTime, pkr, getCurrency } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner, Field, Dialog, Pill, Pager, SearchBox, Kpi, Icon, ICONS } from '../components/ui.jsx';
import { PatientPicker } from '../features/PatientForm.jsx';
import { InvoicePrint, usePrint } from '../features/Print.jsx';

export const METHODS = ['Cash', 'Card', 'JazzCash / Easypaisa', 'Bank transfer', 'Panel / insurance', 'Advance deposit'];
const KINDS = { consultation: 'Consultation', lab: 'Lab', radiology: 'Radiology', pharmacy: 'Pharmacy', room: 'Room', procedure: 'Procedure', ot: 'Operation', emergency: 'Emergency', other: 'Other' };
export const INV_STATUS = { unpaid: ['Unpaid', 'warn'], partial: ['Part paid', 'info'], paid: ['Paid', 'ok'], refunded: ['Refunded', 'muted'], void: ['Void', 'muted'] };
export const InvPill = ({ status }) => <Pill tone={INV_STATUS[status]?.[1]}>{INV_STATUS[status]?.[0] ?? status}</Pill>;

/** Billing: bills, new bill, advance deposits, panels and the cashier's day closing. */
export function Billing() {
  const { user } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const [tab, setTab] = useState('bills');
  const ui = useUi();
  const sum = useAsync(() => api.get('/billing/summary'), [ui.version]);
  const tabs = [['bills', 'Bills'], ...(can('billing.create') ? [['new', 'New bill'], ['deposits', 'Advance deposits']] : []), ...(can('billing.edit') ? [['panels', 'Panels'], ['closings', 'Day closings']] : [])];
  return (
    <Layout title="Billing" sub="Bills for visits, lab, radiology, pharmacy and admissions in one place.">
      <div className="stack">
        <div className="kpis">
          <Kpi label="Collected today" value={pkr(sum.data?.collected ?? 0)} sub={Object.entries(sum.data?.byMethod ?? {}).map(([m, v]) => `${m} ${pkr(v)}`).join(' · ') || 'No payments yet'} />
          <OutstandingKpi />
          <Kpi label="Advance deposits held" value={pkr(sum.data?.depositsHeld ?? 0)} />
          {can('billing.create') ? <CashBox /> : <Kpi label="Cash session" value="—" />}
        </div>
        <div className="tabs" role="tablist" style={{ alignSelf: 'flex-start', maxWidth: '100%', overflowX: 'auto' }}>
          {tabs.map(([k, l]) => (
            <button key={k} className="tab" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </div>
        {tab === 'bills' && <Bills />}
        {tab === 'new' && <NewBill onDone={() => setTab('bills')} />}
        {tab === 'deposits' && <Deposits />}
        {tab === 'panels' && <Panels />}
        {tab === 'closings' && <Closings />}
      </div>
    </Layout>
  );
}

function OutstandingKpi() {
  const ui = useUi();
  const { data } = useAsync(() => api.get('/billing/invoices?status=due&limit=1'), [ui.version]);
  return <Kpi label="Still owed" value={pkr(data?.outstanding ?? 0)} sub={`${data?.outstandingCount ?? 0} open bills`} />;
}

/** The cashier's drawer: open with a float, close with a count. */
function CashBox() {
  const ui = useUi();
  const { data, reload } = useAsync(() => api.get('/billing/session'), [ui.version]);
  const [dlg, setDlg] = useState(null);
  const [amt, setAmt] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [closed, setClosed] = useState(null);
  const s = data?.session;
  const go = async () => {
    try {
      if (dlg === 'open') await api.post('/billing/session/open', { openingFloat: Number(amt || 0) });
      else setClosed((await api.post('/billing/session/close', { countedCash: Number(amt || 0), note })).session);
      setDlg(dlg === 'open' ? null : 'done');
      setAmt('');
      setErr('');
      reload();
      ui.bump();
    } catch (e) {
      setErr(e.message);
    }
  };
  const cash = s ? (s.openingFloat || 0) + (s.expected?.Cash || 0) : 0;
  return (
    <div className="card kpi">
      <span>My cash drawer</span>
      <b>{s ? pkr(cash) : 'Closed'}</b>
      <small>{s ? `Opened ${fmtDateTime(s.openedAt)} · float ${pkr(s.openingFloat)}` : 'Open it to tie payments to your shift'}</small>
      <button className="btn sm" style={{ marginTop: 8 }} onClick={() => (setDlg(s ? 'close' : 'open'), setClosed(null))}>
        {s ? 'Close & count' : 'Open drawer'}
      </button>
      <Dialog open={Boolean(dlg)} onClose={() => setDlg(null)} label="Cash drawer">
        <div className="pad stack">
          {dlg === 'done' && closed ? (
            <>
              <h2 style={{ fontSize: 20 }}>Drawer closed</h2>
              <dl className="kv">
                {Object.entries(closed.expected).flatMap(([m, v]) => [<dt key={`t${m}`}>{m}</dt>, <dd key={`d${m}`}>{pkr(v)}</dd>])}
                <dt>Counted</dt>
                <dd>{pkr(closed.countedCash)}</dd>
                <dt>Difference</dt>
                <dd style={{ color: closed.difference ? 'var(--bad)' : 'var(--ok)', fontWeight: 700 }}>{closed.difference === 0 ? 'None' : `${closed.difference > 0 ? 'Over' : 'Short'} by ${pkr(Math.abs(closed.difference))}`}</dd>
              </dl>
              <button className="btn pri" style={{ alignSelf: 'flex-end' }} onClick={() => setDlg(null)}>
                Done
              </button>
            </>
          ) : (
            <>
              <h2 style={{ fontSize: 20 }}>{dlg === 'open' ? 'Open cash drawer' : 'Close and count'}</h2>
              {dlg === 'close' && s && <p className="meta" style={{ margin: 0 }}>Expected cash in the drawer: {pkr(cash)} (float plus cash taken, minus cash refunds).</p>}
              <Field label={dlg === 'open' ? 'Opening float (cash in the drawer now)' : 'Cash counted in the drawer'} error={err}>
                {(p) => <input {...p} className="in" type="number" min="0" value={amt} onChange={(e) => setAmt(e.target.value)} autoFocus />}
              </Field>
              {dlg === 'close' && <Field label="Note (optional)">{(p) => <input {...p} className="in" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>}
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button className="btn" onClick={() => setDlg(null)}>
                  Cancel
                </button>
                <button className="btn pri" onClick={go}>
                  {dlg === 'open' ? 'Open drawer' : 'Close drawer'}
                </button>
              </div>
            </>
          )}
        </div>
      </Dialog>
    </div>
  );
}

function Bills() {
  const ui = useUi();
  const { navigate } = useRouter();
  const [status, setStatus] = useState('any');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status]);
  const { data, error, reload } = useAsync(() => api.get(`/billing/invoices${qs({ status, q, page })}`), [status, q, page, ui.version]);
  return (
    <>
      <div className="row">
        <SearchBox value={search} onChange={setSearch} placeholder="Patient, MR number or INV- ref" />
        <Field label="Show">
          {(p) => (
            <select {...p} className="in" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="any">All bills</option>
              <option value="due">Still owed</option>
              <option value="paid">Paid</option>
              <option value="refunded">Refunded</option>
              <option value="void">Void</option>
            </select>
          )}
        </Field>
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      <section className="card">
        <div className="scroll">
          <table className="stackt">
            <thead>
              <tr>
                <th>Ref</th>
                <th>Date</th>
                <th>Patient</th>
                <th>Items</th>
                <th className="num">Total</th>
                <th className="num">Owed</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((i) => (
                <tr key={i.id} className="click" tabIndex={0} onClick={() => navigate(`/billing/${i.id}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/billing/${i.id}`)}>
                  <td data-l="Ref"><span className="code">{i.ref}</span></td>
                  <td data-l="Date" className="nw">{i.date}</td>
                  <td data-l="Patient"><b>{i.patient.name}</b><div className="meta">{i.patient.mrNumber}</div></td>
                  <td data-l="Items">{[...new Set(i.items.map((it) => KINDS[it.kind]))].join(', ')}</td>
                  <td data-l="Total" className="num">{pkr(i.total)}</td>
                  <td data-l="Owed" className="num">{i.balance > 0 ? pkr(i.balance) : '—'}</td>
                  <td data-l="Status"><InvPill status={i.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.items.length && <Empty title="No bills">Bills appear when lab tests are ordered or the desk makes one under New bill.</Empty>}
          {!data && !error && <div className="skeleton" style={{ margin: 16 }} />}
        </div>
        {data && <Pager page={data.page} pages={data.pages} total={data.total} noun="bills" onPage={setPage} />}
      </section>
    </>
  );
}

/** New bill: pick the patient, tick what they had (visits, tests not yet billed), add other lines. */
export function NewBill({ onDone, patient: given }) {
  const ui = useUi();
  const { user } = useAuth();
  const { navigate } = useRouter();
  const [patient, setPatient] = useState(given ?? null);
  const ub = useAsync(() => (patient ? api.get(`/billing/unbilled/${patient.id}`) : Promise.resolve(null)), [patient?.id]);
  const panels = useAsync(() => api.get('/billing/panels'), []);
  const [picked, setPicked] = useState([]);
  const [extra, setExtra] = useState([]);
  const [panelId, setPanelId] = useState('');
  const [disc, setDisc] = useState({ percent: '', reason: '' });
  const [pay, setPay] = useState({ amount: '', method: 'Cash' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => setPicked((ub.data?.items ?? []).map((_, i) => i)), [ub.data]);
  const lines = [...(ub.data?.items ?? []).filter((_, i) => picked.includes(i)), ...extra.filter((l) => l.description && Number(l.unitPrice) >= 0)];
  const subtotal = lines.reduce((s, l) => s + (Number(l.qty) || 1) * (Number(l.unitPrice) || 0), 0);
  const panel = (panels.data ?? []).find((p) => p.id === panelId);
  const pct = Number(disc.percent) || panel?.discountPercent || 0;
  const total = Math.max(0, subtotal - (subtotal * pct) / 100);
  const save = async () => {
    setBusy(true);
    try {
      const inv = await api.post('/billing/invoices', {
        patientId: patient.id,
        items: lines.map((l) => ({ kind: l.kind || 'other', refId: l.refId, description: l.description, qty: Number(l.qty) || 1, unitPrice: Number(l.unitPrice) || 0 })),
        panelId: panelId || undefined,
        discount: Number(disc.percent) ? { percent: Number(disc.percent), reason: disc.reason } : undefined,
        payment: Number(pay.amount) > 0 ? { amount: Number(pay.amount), method: pay.method } : undefined,
      });
      ui.bump();
      ui.toast(`Bill ${inv.ref} made`);
      navigate(`/billing/${inv.id}`);
      onDone?.();
    } catch (e) {
      setErrors({ ...e.fields, form: e.message });
    }
    setBusy(false);
  };
  return (
    <section className="card pad stack">
      <PatientPicker value={patient} onChange={(p) => (setPatient(p), setExtra([]))} />
      {patient && (
        <>
          <b style={{ color: 'var(--ink)' }}>Not billed yet</b>
          {ub.data?.items.length ? (
            <div className="checklist">
              {ub.data.items.map((it, i) => (
                <label key={i} aria-checked={picked.includes(i)}>
                  <input type="checkbox" checked={picked.includes(i)} onChange={() => setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]))} />
                  <span className="grow">
                    <Pill tone="muted">{KINDS[it.kind]}</Pill> {it.description}
                  </span>
                  <b>{pkr(it.unitPrice)}</b>
                </label>
              ))}
            </div>
          ) : (
            <p className="meta" style={{ margin: 0 }}>Nothing waiting to be billed for this patient.</p>
          )}
          {ub.data?.deposit > 0 && <div className="banner">This patient has {pkr(ub.data.deposit)} in advance deposits. Choose “Advance deposit” as the method to use it.</div>}
          <b style={{ color: 'var(--ink)' }}>Other items</b>
          {extra.map((l, i) => (
            <div key={i} className="row">
              <select className="in" aria-label="Type" value={l.kind} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)))}>
                {Object.entries(KINDS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <input className="in grow" aria-label="Description" placeholder="e.g. Dressing, nebulisation, certificate" value={l.description} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
              <input className="in" aria-label="Quantity" type="number" min="1" style={{ width: 80 }} value={l.qty} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
              <input className="in" aria-label="Price" type="number" min="0" style={{ width: 120 }} placeholder="Price" value={l.unitPrice} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, unitPrice: e.target.value } : x)))} />
              <button className="btn sm ghost danger" aria-label="Remove line" onClick={() => setExtra(extra.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setExtra([...extra, { kind: 'procedure', description: '', qty: 1, unitPrice: '' }])}>
            <Icon d={ICONS.plus} size={15} /> Add item
          </button>
          <div className="formgrid">
            <Field label="Panel / insurance (optional)">
              {(p) => (
                <select {...p} className="in" value={panelId} onChange={(e) => setPanelId(e.target.value)}>
                  <option value="">None (self-pay)</option>
                  {(panels.data ?? []).filter((x) => x.active).map((x) => (
                    <option key={x.id} value={x.id}>{x.name}{x.discountPercent ? ` · ${x.discountPercent}% off` : ''}</option>
                  ))}
                </select>
              )}
            </Field>
            {user?.permissions?.includes('billing.edit') && (
              <>
                <Field label="Discount %" error={errors['discount.percent']}>{(p) => <input {...p} className="in" type="number" min="0" max="100" value={disc.percent} onChange={(e) => setDisc({ ...disc, percent: e.target.value })} />}</Field>
                <Field label="Reason for discount" error={errors['discount.reason']}>{(p) => <input {...p} className="in" value={disc.reason} onChange={(e) => setDisc({ ...disc, reason: e.target.value })} placeholder="e.g. Staff family" />}</Field>
              </>
            )}
            <Field label="Paying now (optional)">{(p) => <input {...p} className="in" type="number" min="0" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} placeholder={String(Math.round(total))} />}</Field>
            <Field label="Method">
              {(p) => (
                <select {...p} className="in" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                  {METHODS.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <div style={{ maxWidth: 360, marginLeft: 'auto', width: '100%' }}>
            <div className="sumrow"><span>Subtotal</span><span>{pkr(subtotal)}</span></div>
            {pct > 0 && <div className="sumrow"><span>Discount {pct}%</span><span>− {pkr((subtotal * pct) / 100)}</span></div>}
            <div className="sumrow total"><span>Total</span><span>{pkr(total)}</span></div>
          </div>
          {errors.form && <div className="banner err" role="alert">{errors.form}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn pri" disabled={busy || !lines.length} onClick={save}>
              {busy ? 'Saving…' : Number(pay.amount) > 0 ? 'Make bill & take payment' : 'Make bill'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** One bill: lines, payments, take payment, refund, void, print. */
export function InvoicePage({ params: [id] }) {
  const ui = useUi();
  const { user, brand } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const { data: i, error, reload } = useAsync(() => api.get(`/billing/invoices/${id}`), [id, ui.version]);
  const [dlg, setDlg] = useState(null);
  const [f, setF] = useState({ amount: '', method: 'Cash', note: '' });
  const [err, setErr] = useState('');
  const [printing, print] = usePrint();
  if (error) return <Layout title="Bill"><ErrorBanner error={error} onRetry={reload} /></Layout>;
  if (!i) return <Layout title="Bill"><div className="skeleton" /></Layout>;
  const open = (kind) => (setDlg(kind), setErr(''), setF({ amount: kind === 'pay' ? String(i.balance) : '', method: 'Cash', note: '' }));
  const submit = async () => {
    try {
      if (dlg === 'pay') await api.post(`/billing/invoices/${i.id}/pay`, { amount: Number(f.amount), method: f.method, note: f.note || undefined });
      if (dlg === 'refund') await api.post(`/billing/invoices/${i.id}/refund`, { amount: Number(f.amount), method: f.method === 'Advance deposit' ? 'Cash' : f.method, note: f.note });
      if (dlg === 'void') await api.post(`/billing/invoices/${i.id}/void`, { reason: f.note });
      ui.bump();
      ui.toast({ pay: 'Payment recorded', refund: 'Refund recorded', void: 'Bill voided' }[dlg]);
      setDlg(null);
    } catch (e) {
      setErr(e.fields?.note || e.fields?.reason || e.fields?.amount || e.message);
    }
  };
  return (
    <Layout title={`${i.ref} · ${i.patient.name}`} sub={`Bill dated ${i.date}${i.panel ? ` · ${i.panel}` : ''}`}>
      <div className="stack">
        <div className="row">
          <Link to="/billing" className="btn sm ghost" style={{ paddingLeft: 4 }}><Icon d={ICONS.back} size={16} /> Bills</Link>
          <InvPill status={i.status} />
          <span className="grow" />
          {i.balance > 0 && i.status !== 'void' && can('billing.create') && <button className="btn pri" onClick={() => open('pay')}>Take payment</button>}
          {i.paid - i.refunded > 0 && can('billing.delete') && <button className="btn" onClick={() => open('refund')}>Refund</button>}
          {i.status !== 'void' && i.paid - i.refunded <= 0 && can('billing.delete') && <button className="btn ghost danger" onClick={() => open('void')}>Void bill</button>}
          <button className="btn" onClick={print}><Icon d={ICONS.print} size={16} /> Print</button>
        </div>
        {i.status === 'void' && <div className="banner err">Void: {i.voidReason}</div>}
        <section className="card">
          <div className="scroll">
            <table>
              <thead>
                <tr><th>Item</th><th>Type</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr>
              </thead>
              <tbody>
                {i.items.map((it) => (
                  <tr key={it.id}>
                    <td>{it.description}</td>
                    <td><Pill tone="muted">{KINDS[it.kind]}</Pill></td>
                    <td className="num">{it.qty}</td>
                    <td className="num">{pkr(it.unitPrice)}</td>
                    <td className="num">{pkr(it.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pad" style={{ maxWidth: 380, marginLeft: 'auto' }}>
            <div className="sumrow"><span>Subtotal</span><span>{pkr(i.subtotal)}</span></div>
            {i.discount.amount > 0 && <div className="sumrow"><span>Discount{i.discount.reason ? ` · ${i.discount.reason}` : ''}</span><span>− {pkr(i.discount.amount)}</span></div>}
            <div className="sumrow total"><span>Total</span><span>{pkr(i.total)}</span></div>
            <div className="sumrow"><span>Paid</span><span>{pkr(i.paid)}</span></div>
            {i.refunded > 0 && <div className="sumrow"><span>Refunded</span><span>{pkr(i.refunded)}</span></div>}
            <div className="sumrow" style={{ fontWeight: 700, color: i.balance > 0 ? 'var(--bad)' : 'var(--ok)' }}><span>Still owed</span><span>{pkr(i.balance)}</span></div>
          </div>
        </section>
        <section className="card">
          <div className="h"><h2>Payments</h2><span className="meta">Made by {i.createdBy} · {fmtDateTime(i.createdAt)}</span></div>
          <div className="list">
            {i.payments.length ? i.payments.map((p, k) => (
              <div key={k} className="li">
                <span className="grow">
                  <b style={{ color: p.kind === 'refund' ? 'var(--bad)' : 'var(--ink)' }}>{p.kind === 'refund' ? 'Refund' : 'Payment'} · {p.method}</b>
                  <span className="meta" style={{ display: 'block' }}>{fmtDateTime(p.at)} · {p.by}{p.note ? ` · ${p.note}` : ''}</span>
                </span>
                <b>{p.kind === 'refund' ? '− ' : ''}{pkr(p.amount)}</b>
              </div>
            )) : <Empty title="No payments yet" />}
          </div>
        </section>
        <Link to={`/patients/${i.patient.id}`} className="btn ghost" style={{ alignSelf: 'flex-start' }}>Open {i.patient.name}’s record</Link>
      </div>
      <Dialog open={Boolean(dlg)} onClose={() => setDlg(null)} label="Bill action">
        <div className="pad stack">
          <h2 style={{ fontSize: 20 }}>{{ pay: 'Take payment', refund: 'Refund', void: 'Void this bill' }[dlg]}</h2>
          {dlg !== 'void' && (
            <div className="row">
              <Field label="Amount" className="grow">{(p) => <input {...p} className="in" type="number" min="0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} autoFocus />}</Field>
              <Field label="Method">
                {(p) => (
                  <select {...p} className="in" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
                    {METHODS.filter((m) => dlg === 'pay' || m !== 'Advance deposit').map((m) => <option key={m}>{m}</option>)}
                  </select>
                )}
              </Field>
            </div>
          )}
          <Field label={dlg === 'pay' ? 'Note (optional)' : 'Reason'}>{(p) => <input {...p} className="in" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder={dlg === 'void' ? 'e.g. Made by mistake' : dlg === 'refund' ? 'e.g. Test not done' : ''} />}</Field>
          {dlg === 'void' && <p className="meta" style={{ margin: 0 }}>A void bill stays in the records. Lab and radiology orders on it can be billed again.</p>}
          {err && <div className="banner err" role="alert">{err}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setDlg(null)}>Cancel</button>
            <button className={`btn ${dlg === 'void' ? 'danger' : 'pri'}`} onClick={submit}>{{ pay: 'Record payment', refund: 'Record refund', void: 'Void bill' }[dlg]}</button>
          </div>
        </div>
      </Dialog>
      {printing && <InvoicePrint invoice={i} brand={brand} currency={getCurrency() === 'PKR' ? 'Rs' : getCurrency()} />}
    </Layout>
  );
}

function Deposits() {
  const ui = useUi();
  const { data, error, reload } = useAsync(() => api.get('/billing/deposits'), [ui.version]);
  const [patient, setPatient] = useState(null);
  const [v, setV] = useState({ amount: '', method: 'Cash', note: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      const d = await api.post('/billing/deposits', { patientId: patient?.id, amount: Number(v.amount), method: v.method, note: v.note || undefined });
      ui.bump();
      ui.toast(`Deposit ${d.ref} recorded`);
      setV({ amount: '', method: 'Cash', note: '' });
      setPatient(null);
      setErr('');
    } catch (e) {
      setErr(e.fields?.patientId ? 'Find the patient first' : e.fields?.amount || e.message);
    }
  };
  return (
    <div className="grid2">
      <section className="card">
        <ErrorBanner error={error} onRetry={reload} />
        <div className="scroll">
          <table className="stackt">
            <thead><tr><th>Ref</th><th>Patient</th><th>Taken</th><th className="num">Amount</th><th className="num">Left</th></tr></thead>
            <tbody>
              {data?.map((d) => (
                <tr key={d.id}>
                  <td data-l="Ref"><span className="code">{d.ref}</span></td>
                  <td data-l="Patient"><b>{d.patient.name}</b><div className="meta">{d.patient.mrNumber}</div></td>
                  <td data-l="Taken" className="nw">{fmtDateTime(d.at)}<div className="meta">{d.method} · {d.by}</div></td>
                  <td data-l="Amount" className="num">{pkr(d.amount)}</td>
                  <td data-l="Left" className="num">{pkr(d.remaining)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.length && <Empty title="No deposits">Take an advance before admission or a procedure; it is used when bills are paid.</Empty>}
        </div>
      </section>
      <section className="card pad stack">
        <h2 style={{ fontSize: 18 }}>Take an advance deposit</h2>
        <PatientPicker value={patient} onChange={setPatient} />
        <Field label="Amount">{(p) => <input {...p} className="in" type="number" min="1" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />}</Field>
        <Field label="Method">
          {(p) => (
            <select {...p} className="in" value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}>
              {METHODS.filter((m) => !['Advance deposit', 'Panel / insurance'].includes(m)).map((m) => <option key={m}>{m}</option>)}
            </select>
          )}
        </Field>
        <Field label="Note (optional)">{(p) => <input {...p} className="in" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="e.g. Before admission" />}</Field>
        {err && <div className="banner err">{err}</div>}
        <button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={save}>Record deposit</button>
      </section>
    </div>
  );
}

function Panels() {
  const ui = useUi();
  const { data, error, reload } = useAsync(() => api.get('/billing/panels'), [ui.version]);
  const [v, setV] = useState({ name: '', kind: 'Company', discountPercent: '', contact: '' });
  const [err, setErr] = useState({});
  const save = async () => {
    try {
      await api.post('/billing/panels', { ...v, discountPercent: Number(v.discountPercent || 0) });
      ui.bump();
      ui.toast('Panel added');
      setV({ name: '', kind: 'Company', discountPercent: '', contact: '' });
      setErr({});
    } catch (e) {
      setErr({ ...e.fields, form: e.message });
    }
  };
  const toggle = async (p) => {
    await api.patch(`/billing/panels/${p.id}`, { active: !p.active });
    ui.bump();
  };
  return (
    <div className="grid2">
      <section className="card">
        <ErrorBanner error={error} onRetry={reload} />
        <div className="list">
          {data?.map((p) => (
            <div key={p.id} className="li">
              <span className="grow"><b style={{ color: 'var(--ink)' }}>{p.name}</b> {!p.active && <Pill tone="muted">Not in use</Pill>}<span className="meta" style={{ display: 'block' }}>{p.kind} · {p.discountPercent}% discount{p.contact ? ` · ${p.contact}` : ''}</span></span>
              <button className="btn sm ghost" onClick={() => toggle(p)}>{p.active ? 'Stop using' : 'Use again'}</button>
            </div>
          ))}
          {data && !data.length && <Empty title="No panels">Add insurers, companies or welfare schemes the clinic bills, with their agreed discount.</Empty>}
        </div>
      </section>
      <section className="card pad stack">
        <h2 style={{ fontSize: 18 }}>Add a panel</h2>
        <Field label="Name" error={err.name}>{(p) => <input {...p} className="in" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. State Life, Engro staff" />}</Field>
        <Field label="Type">{(p) => <select {...p} className="in" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>{['Insurance', 'Company', 'Welfare', 'Other'].map((k) => <option key={k}>{k}</option>)}</select>}</Field>
        <Field label="Agreed discount %">{(p) => <input {...p} className="in" type="number" min="0" max="100" value={v.discountPercent} onChange={(e) => setV({ ...v, discountPercent: e.target.value })} />}</Field>
        <Field label="Contact (optional)">{(p) => <input {...p} className="in" value={v.contact} onChange={(e) => setV({ ...v, contact: e.target.value })} />}</Field>
        {err.form && <div className="banner err">{err.form}</div>}
        <button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={save}>Add panel</button>
      </section>
    </div>
  );
}

function Closings() {
  const ui = useUi();
  const { data, error, reload } = useAsync(() => api.get('/billing/sessions'), [ui.version]);
  return (
    <section className="card">
      <ErrorBanner error={error} onRetry={reload} />
      <div className="scroll">
        <table className="stackt">
          <thead><tr><th>Cashier</th><th>Opened</th><th>Closed</th><th>Taken</th><th className="num">Expected cash</th><th className="num">Counted</th><th className="num">Difference</th></tr></thead>
          <tbody>
            {data?.map((s) => (
              <tr key={s.id}>
                <td data-l="Cashier"><b>{s.user}</b></td>
                <td data-l="Opened" className="nw">{fmtDateTime(s.openedAt)}</td>
                <td data-l="Closed" className="nw">{fmtDateTime(s.closedAt)}</td>
                <td data-l="Taken">{Object.entries(s.expected).filter(([m]) => m !== 'Cash in drawer').map(([m, v]) => `${m} ${pkr(v)}`).join(' · ') || '—'}</td>
                <td data-l="Expected cash" className="num">{pkr(s.expected['Cash in drawer'] ?? 0)}</td>
                <td data-l="Counted" className="num">{pkr(s.countedCash)}</td>
                <td data-l="Difference" className="num" style={{ color: s.difference ? 'var(--bad)' : 'var(--ok)', fontWeight: 600 }}>{s.difference ? `${s.difference > 0 ? '+' : '−'}${pkr(Math.abs(s.difference))}` : 'None'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.length && <Empty title="No closings yet">Each cashier opens their drawer at the start of a shift and closes it with a count at the end.</Empty>}
      </div>
    </section>
  );
}
