import { useEffect, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { fmtDay, pkr } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner, Field, Dialog, Pill, Kpi, HBars, Icon, ICONS } from '../components/ui.jsx';

const thisMonth = () => new Date().toISOString().slice(0, 7);
const todayYmd = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const monthLabel = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const shift = (m, n) => {
  const d = new Date(`${m}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};

/** Accounts & HR: profit & loss, expenses, staff, attendance and payroll. */
export function Accounts() {
  const [tab, setTab] = useState('pnl');
  const [month, setMonth] = useState(thisMonth());
  const tabs = [['pnl', 'Profit & loss'], ['expenses', 'Expenses'], ['staff', 'Staff'], ['attendance', 'Attendance'], ['payroll', 'Payroll']];
  return (
    <Layout title="Accounts & HR" sub="Money in and out, staff, attendance and salaries.">
      <div className="stack">
        <div className="row">
          <div className="tabs" role="tablist" style={{ maxWidth: '100%', overflowX: 'auto' }}>
            {tabs.map(([k, l]) => <button key={k} className="tab" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
          </div>
          <span className="grow" />
          {['pnl', 'expenses', 'payroll'].includes(tab) && (
            <div className="row" style={{ gap: 6 }}>
              <button className="btn sm" onClick={() => setMonth(shift(month, -1))} aria-label="Previous month">‹</button>
              <b style={{ color: 'var(--ink)', minWidth: 130, textAlign: 'center' }}>{monthLabel(month)}</b>
              <button className="btn sm" disabled={month >= thisMonth()} onClick={() => setMonth(shift(month, 1))} aria-label="Next month">›</button>
            </div>
          )}
        </div>
        {tab === 'pnl' && <Pnl month={month} />}
        {tab === 'expenses' && <Expenses month={month} />}
        {tab === 'staff' && <Staff />}
        {tab === 'attendance' && <Attendance />}
        {tab === 'payroll' && <Payroll month={month} />}
      </div>
    </Layout>
  );
}

function Pnl({ month }) {
  const ui = useUi();
  const { data: d, error, reload } = useAsync(() => api.get(`/accounts/pnl?month=${month}`), [month, ui.version]);
  if (error) return <ErrorBanner error={error} onRetry={reload} />;
  if (!d) return <div className="skeleton" style={{ minHeight: 300 }} />;
  return (
    <>
      <div className="kpis">
        <Kpi label="Money collected" value={pkr(d.income.collected)} sub="payments less refunds" />
        <Kpi label="Expenses" value={pkr(d.expenses.total)} sub="including salaries" />
        <Kpi label={d.net >= 0 ? 'Profit' : 'Loss'} value={<span style={{ color: d.net >= 0 ? 'var(--ok)' : 'var(--bad)' }}>{pkr(Math.abs(d.net))}</span>} sub="collected minus expenses" />
        <Kpi label="Billed" value={pkr(d.income.billed)} sub="bills dated this month" />
      </div>
      <div className="grid2 even">
        <section className="card"><div className="h"><h2>Billed by department</h2></div><div className="pad"><HBars rows={d.income.byDepartment.map((x) => ({ key: x.name, value: x.value }))} format={pkr} /></div></section>
        <section className="card"><div className="h"><h2>Expenses by category</h2></div><div className="pad"><HBars rows={d.expenses.byCategory.map((x) => ({ key: x.name, value: x.value }))} format={pkr} /></div></section>
        <section className="card"><div className="h"><h2>Money received by method</h2></div><div className="pad"><HBars rows={d.income.byMethod.map((x) => ({ key: x.name, value: x.value }))} format={pkr} /></div></section>
      </div>
      <p className="meta" style={{ margin: 0 }}>Profit here is cash based: money actually received this month minus money spent. Unpaid bills are not counted until they are paid.</p>
    </>
  );
}

function Expenses({ month }) {
  const ui = useUi();
  const { user } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const { data, error, reload } = useAsync(() => api.get(`/accounts/expenses?month=${month}`), [month, ui.version]);
  const [v, setV] = useState({ date: todayYmd(), category: 'Utilities', description: '', amount: '', method: 'Cash', paidTo: '' });
  const [errors, setErrors] = useState({});
  const [removing, setRemoving] = useState(null);
  const add = async () => {
    try {
      await api.post('/accounts/expenses', { ...v, amount: Number(v.amount), paidTo: v.paidTo || undefined });
      setV({ ...v, description: '', amount: '', paidTo: '' });
      setErrors({});
      ui.bump();
      ui.toast('Expense recorded');
    } catch (e) {
      setErrors({ ...e.fields, form: e.message });
    }
  };
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  return (
    <>
      <ErrorBanner error={error} onRetry={reload} />
      {can('accounts.create') && (
        <section className="card pad stack">
          <div className="formgrid">
            <Field label="Date" error={errors.date}>{(p) => <input {...p} className="in" type="date" max={todayYmd()} value={v.date} onChange={set('date')} />}</Field>
            <Field label="Category">{(p) => <select {...p} className="in" value={v.category} onChange={set('category')}>{(data?.categories ?? []).map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <Field label="What for" error={errors.description} className="span2">{(p) => <input {...p} className="in" value={v.description} onChange={set('description')} placeholder="e.g. Electricity bill November" />}</Field>
            <Field label="Amount" error={errors.amount}>{(p) => <input {...p} className="in" type="number" min="1" value={v.amount} onChange={set('amount')} />}</Field>
            <Field label="Paid by">{(p) => <select {...p} className="in" value={v.method} onChange={set('method')}>{['Cash', 'Card', 'Bank transfer', 'Cheque', 'JazzCash / Easypaisa'].map((m) => <option key={m}>{m}</option>)}</select>}</Field>
            <Field label="Paid to (optional)">{(p) => <input {...p} className="in" value={v.paidTo} onChange={set('paidTo')} />}</Field>
          </div>
          {errors.form && <div className="banner err" role="alert">{errors.form}</div>}
          <button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={add}><Icon d={ICONS.plus} size={16} /> Record expense</button>
        </section>
      )}
      <div className="grid2">
        <section className="card">
          <div className="h"><h2>{monthLabel(month)}</h2><b style={{ color: 'var(--ink)' }}>{pkr(data?.total ?? 0)}</b></div>
          <div className="scroll">
            <table className="stackt">
              <thead><tr><th>Date</th><th>Category</th><th>What for</th><th className="num">Amount</th><th /></tr></thead>
              <tbody>
                {data?.items.map((x) => (
                  <tr key={x.id}>
                    <td data-l="Date" className="nw">{fmtDay(x.date)}</td>
                    <td data-l="Category"><Pill tone="muted">{x.category}</Pill></td>
                    <td data-l="What for">{x.description}<div className="meta">{[x.method, x.paidTo, x.byName].filter(Boolean).join(' · ')}</div></td>
                    <td data-l="Amount" className="num">{pkr(x.amount)}</td>
                    <td>{can('accounts.delete') && !x.fromPayroll && <button className="btn sm ghost danger" onClick={() => setRemoving(x)}>Remove</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && !data.items.length && <Empty title="No expenses this month" />}
          </div>
        </section>
        <section className="card"><div className="h"><h2>By category</h2></div><div className="pad"><HBars rows={(data?.byCategory ?? []).map((x) => ({ key: x.name, value: x.value }))} format={pkr} /></div></section>
      </div>
      <Dialog open={Boolean(removing)} onClose={() => setRemoving(null)} label="Remove expense">
        {removing && <RemoveForm x={removing} onDone={() => setRemoving(null)} />}
      </Dialog>
    </>
  );
}

function RemoveForm({ x, onDone }) {
  const ui = useUi();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const go = async () => {
    try {
      await api.del(`/accounts/expenses/${x.id}`, { reason });
      ui.bump();
      ui.toast('Expense removed (kept in the audit log)');
      onDone();
    } catch (e) {
      setErr(e.fields?.reason || e.message);
    }
  };
  return (
    <div className="pad stack">
      <h2 style={{ fontSize: 20 }}>Remove “{x.description}”, {pkr(x.amount)}?</h2>
      <Field label="Reason" error={err}>{(p) => <input {...p} className="in" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered twice" />}</Field>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onDone}>Keep it</button>
        <button className="btn pri" onClick={go}>Remove</button>
      </div>
    </div>
  );
}

function Staff() {
  const ui = useUi();
  const { user } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const { data, error, reload } = useAsync(() => api.get('/accounts/employees'), [ui.version]);
  const [edit, setEdit] = useState(null);
  return (
    <>
      <div className="row">
        <p className="meta grow" style={{ margin: 0 }}>Everyone on the payroll, including staff without a system login.</p>
        {can('accounts.create') && <button className="btn navy" onClick={() => setEdit({})}><Icon d={ICONS.plus} size={16} /> Add employee</button>}
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      <section className="card">
        <div className="scroll">
          <table className="stackt">
            <thead><tr><th>Name</th><th>Job</th><th>Phone</th><th>Joined</th><th className="num">Salary</th><th className="num">Allowances</th><th /></tr></thead>
            <tbody>
              {data?.map((e) => (
                <tr key={e.id} style={e.active ? undefined : { opacity: 0.55 }}>
                  <td data-l="Name"><b>{e.name}</b>{!e.active && <> <Pill tone="muted">Left</Pill></>}</td>
                  <td data-l="Job">{e.designation}<div className="meta">{e.department}</div></td>
                  <td data-l="Phone">{e.phone || '—'}</td>
                  <td data-l="Joined" className="nw">{e.joinDate ? fmtDay(e.joinDate) : '—'}</td>
                  <td data-l="Salary" className="num">{pkr(e.salary)}</td>
                  <td data-l="Allowances" className="num">{pkr(e.allowances)}</td>
                  <td>{can('accounts.edit') && <button className="btn sm ghost" onClick={() => setEdit(e)}>Edit</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.length && <Empty title="No employees yet">Add staff to mark attendance and run payroll.</Empty>}
        </div>
      </section>
      <Dialog open={Boolean(edit)} onClose={() => setEdit(null)} label="Employee">
        {edit && <EmployeeForm e={edit} onDone={() => setEdit(null)} />}
      </Dialog>
    </>
  );
}

function EmployeeForm({ e, onDone }) {
  const ui = useUi();
  const [v, setV] = useState({ name: e.name ?? '', designation: e.designation ?? '', department: e.department ?? '', phone: e.phone ?? '', cnic: e.cnic ?? '', joinDate: e.joinDate ?? '', salary: e.salary ?? '', allowances: e.allowances ?? 0, active: e.active !== false });
  const [errors, setErrors] = useState({});
  const set = (k) => (x) => setV({ ...v, [k]: x.target.value });
  const save = async (x) => {
    x.preventDefault();
    try {
      const body = { ...v, salary: Number(v.salary || 0), allowances: Number(v.allowances || 0) };
      if (e.id) await api.patch(`/accounts/employees/${e.id}`, body);
      else await api.post('/accounts/employees', body);
      ui.bump();
      ui.toast(e.id ? 'Saved' : 'Employee added');
      onDone();
    } catch (y) {
      setErrors({ ...y.fields, form: y.message });
    }
  };
  return (
    <form className="pad stack" onSubmit={save} noValidate>
      <h2 style={{ fontSize: 20 }}>{e.id ? e.name : 'Add employee'}</h2>
      <div className="formgrid">
        <Field label="Name" error={errors.name} className="span2">{(p) => <input {...p} className="in" value={v.name} onChange={set('name')} />}</Field>
        <Field label="Job title">{(p) => <input {...p} className="in" value={v.designation} onChange={set('designation')} placeholder="e.g. Staff nurse" />}</Field>
        <Field label="Department">{(p) => <input {...p} className="in" value={v.department} onChange={set('department')} />}</Field>
        <Field label="Phone">{(p) => <input {...p} className="in" value={v.phone} onChange={set('phone')} />}</Field>
        <Field label="CNIC (optional)" error={errors.cnic}>{(p) => <input {...p} className="in" value={v.cnic} onChange={set('cnic')} />}</Field>
        <Field label="Joined">{(p) => <input {...p} className="in" type="date" value={v.joinDate} onChange={set('joinDate')} />}</Field>
        <Field label="Monthly salary" error={errors.salary}>{(p) => <input {...p} className="in" type="number" min="0" value={v.salary} onChange={set('salary')} />}</Field>
        <Field label="Allowances">{(p) => <input {...p} className="in" type="number" min="0" value={v.allowances} onChange={set('allowances')} />}</Field>
      </div>
      {e.id && <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={!v.active} onChange={(x) => setV({ ...v, active: !x.target.checked })} /> Has left (kept for records, not paid)</label>}
      {errors.form && <div className="banner err" role="alert">{errors.form}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
        <button className="btn pri">Save</button>
      </div>
    </form>
  );
}

const MARKS = [['present', 'Present'], ['absent', 'Absent'], ['half', 'Half day'], ['leave', 'Leave']];
function Attendance() {
  const ui = useUi();
  const { user } = useAuth();
  const edit = user?.permissions?.includes('accounts.edit');
  const [date, setDate] = useState(todayYmd());
  const { data, error, reload } = useAsync(() => api.get(`/accounts/attendance${qs({ date })}`), [date, ui.version]);
  const [marks, setMarks] = useState({});
  useEffect(() => {
    if (data) setMarks(Object.fromEntries(data.rows.map((r) => [r.employeeId, r.status || 'present'])));
  }, [data]);
  const save = async () => {
    try {
      await api.put('/accounts/attendance', { date, entries: Object.entries(marks).map(([employeeId, status]) => ({ employeeId, status })) });
      ui.toast(`Attendance saved for ${fmtDay(date)}`);
      ui.bump();
    } catch (e) {
      ui.toast(e.message);
    }
  };
  const unsaved = data?.rows.some((r) => !r.status);
  return (
    <>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <Field label="Day">{(p) => <input {...p} className="in" type="date" max={todayYmd()} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <span className="grow meta">{unsaved ? 'Not marked yet for this day: everyone starts as present.' : 'Saved. Change any mark and save again.'}</span>
        {edit && data?.rows.length > 0 && <button className="btn pri" onClick={save}>Save attendance</button>}
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      <section className="card">
        <div className="list">
          {data?.rows.map((r) => (
            <div key={r.employeeId} className="li">
              <span className="grow"><b style={{ color: 'var(--ink)' }}>{r.name}</b><span className="meta" style={{ display: 'block' }}>{r.designation}</span></span>
              <div className="chips" role="group" aria-label={`Attendance for ${r.name}`}>
                {MARKS.map(([k, l]) => <button key={k} className="chip" aria-pressed={marks[r.employeeId] === k} disabled={!edit} onClick={() => setMarks({ ...marks, [r.employeeId]: k })}>{l}</button>)}
              </div>
            </div>
          ))}
          {data && !data.rows.length && <Empty title="No staff yet">Add employees under Staff first.</Empty>}
        </div>
      </section>
    </>
  );
}

function Payroll({ month }) {
  const ui = useUi();
  const { user } = useAuth();
  const can = (p) => Boolean(user?.permissions?.includes(p));
  const { data: p, error, reload } = useAsync(() => api.get(`/accounts/payroll/${month}`), [month, ui.version]);
  const [method, setMethod] = useState('Bank transfer');
  const [confirm, setConfirm] = useState(false);
  const pay = async () => {
    try {
      await api.post(`/accounts/payroll/${month}/pay`, { method });
      ui.toast('Payroll paid and booked as a Salaries expense');
      setConfirm(false);
      ui.bump();
    } catch (e) {
      ui.toast(e.message);
      setConfirm(false);
    }
  };
  if (error) return <ErrorBanner error={error} onRetry={reload} />;
  if (!p) return <div className="skeleton" />;
  return (
    <>
      <div className="row">
        <Pill tone={p.status === 'paid' ? 'ok' : 'warn'}>{p.status === 'paid' ? `Paid by ${p.byName}` : 'Not paid yet: figures update with attendance'}</Pill>
        <span className="grow" />
        <b style={{ color: 'var(--ink)' }}>Total {pkr(p.total)}</b>
        {p.status !== 'paid' && can('accounts.create') && p.lines.length > 0 && <button className="btn pri" disabled={month > thisMonth()} onClick={() => setConfirm(true)}>Pay {monthLabel(month)}</button>}
      </div>
      <section className="card">
        <div className="scroll">
          <table className="stackt">
            <thead><tr><th>Employee</th><th className="num">Basic</th><th className="num">Allowances</th><th className="num">Days absent</th><th className="num">Deductions</th><th className="num">Net pay</th></tr></thead>
            <tbody>
              {p.lines.map((l) => (
                <tr key={l.employeeId}>
                  <td data-l="Employee"><b>{l.name}</b><div className="meta">{l.designation}</div></td>
                  <td data-l="Basic" className="num">{pkr(l.basic)}</td>
                  <td data-l="Allowances" className="num">{pkr(l.allowances)}</td>
                  <td data-l="Days absent" className="num">{l.absentDays}</td>
                  <td data-l="Deductions" className="num">{l.deductions ? `− ${pkr(l.deductions)}` : '—'}</td>
                  <td data-l="Net pay" className="num"><b>{pkr(l.net)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!p.lines.length && <Empty title="No one to pay">Add employees under Staff.</Empty>}
        </div>
      </section>
      <p className="meta" style={{ margin: 0 }}>An absent day costs one day’s basic pay (basic ÷ days in the month); a half day costs half of that. Leave is paid.</p>
      <Dialog open={confirm} onClose={() => setConfirm(false)} label="Pay payroll">
        <div className="pad stack">
          <h2 style={{ fontSize: 20 }}>Pay {pkr(p.total)} to {p.lines.length} staff?</h2>
          <p className="meta" style={{ margin: 0 }}>This freezes {monthLabel(month)}’s payroll and its attendance, and records one Salaries expense. It can’t be paid twice.</p>
          <Field label="Paid by">{(x) => <select {...x} className="in" value={method} onChange={(e) => setMethod(e.target.value)}>{['Bank transfer', 'Cash', 'Cheque'].map((m) => <option key={m}>{m}</option>)}</select>}</Field>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setConfirm(false)}>Cancel</button>
            <button className="btn pri" onClick={pay}>Pay now</button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
