import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useUi, useAuth } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { relTime } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Field, ErrorBanner } from '../components/ui.jsx';

const ROLE_INFO = {
  clinic_admin: 'Full access to this clinic',
  doctor: 'Own OPD queue, patient history, consultations and prescriptions',
  receptionist: 'Patient registration, appointments, billing',
  lab_technician: 'Lab orders, samples, result entry',
  pharmacist: 'Pharmacy sales and stock',
  nurse: 'Check-in and vitals now; admitted patients from Phase 6',
  accountant: 'Billing, payments, expenses, financial reports',
};

/** Staff & roles (clinic admins): accounts, and what each role may do in this clinic. */
export function Staff() {
  const [tab, setTab] = useState('people');
  return (
    <Layout title="Staff & roles" sub="Who can sign in to this clinic, and what each role can do.">
      <div className="stack">
        <div className="tabs" role="tablist">
          <button className="tab" role="tab" aria-selected={tab === 'people'} onClick={() => setTab('people')}>
            Staff accounts
          </button>
          <button className="tab" role="tab" aria-selected={tab === 'roles'} onClick={() => setTab('roles')}>
            Roles & permissions
          </button>
        </div>
        {tab === 'people' ? <People /> : <Roles />}
      </div>
    </Layout>
  );
}

function People() {
  const ui = useUi();
  const { user } = useAuth();
  const can = (p) => user?.permissions?.includes(p);
  const staff = useAsync(() => api.get('/staff'), [ui.version]);
  const roles = useAsync(() => api.get('/staff/roles'), []);
  const doctors = useAsync(() => (can('doctors.view') ? api.get('/doctors') : Promise.resolve([])), [ui.version]);
  const linkable = (doctors.data ?? []).filter((d) => d.active);
  const [nu, setNu] = useState({ name: '', email: '', role: 'receptionist', doctorId: '' });
  const [err, setErr] = useState({});
  const [temp, setTemp] = useState(null);
  const roleOptions = (roles.data?.roles ?? []).filter((r) => r.key !== 'clinic_admin' || user?.role === 'clinic_admin');

  const add = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/staff', nu);
      setTemp({ name: r.staff.name, password: r.temporaryPassword });
      setNu({ name: '', email: '', role: nu.role, doctorId: '' });
      setErr({});
      ui.bump();
    } catch (e2) {
      setErr({ ...e2.fields, form: e2.message });
    }
  };
  const change = async (s, body, msg) => {
    try {
      await api.patch(`/staff/${s.id}`, body);
      ui.bump();
      ui.toast(msg);
    } catch (e2) {
      ui.toast(e2.message);
    }
  };
  const reset = async (s) => {
    try {
      setTemp({ name: s.name, password: (await api.post(`/staff/${s.id}/reset-password`)).temporaryPassword });
    } catch (e2) {
      ui.toast(e2.message);
    }
  };
  return (
    <div className="grid2">
      <section className="card">
        <div className="h">
          <h2>Staff accounts</h2>
          <span className="meta">{staff.data?.length ?? 0} people</span>
        </div>
        <ErrorBanner error={staff.error} onRetry={staff.reload} />
        {temp && (
          <div className="banner" style={{ margin: 16 }} role="status">
            Temporary password for <b>{temp.name}</b>: <span className="code">{temp.password}</span>. Share it in person. It’s shown only once and must be changed at first sign-in.{' '}
            <button className="btn sm" onClick={() => setTemp(null)}>
              Done
            </button>
          </div>
        )}
        <div className="scroll">
          <table className="stackt">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Last sign-in</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {staff.data?.map((s) => (
                <tr key={s.id}>
                  <td data-l="Name">
                    <b>{s.name}</b>
                    <div className="meta">{s.email}</div>
                  </td>
                  <td data-l="Role">
                    {s.id !== user?.id && can('staff.edit') ? (
                      <select className="in" style={{ height: 34 }} value={s.role} aria-label={`Role for ${s.name}`} onChange={(e) => change(s, { role: e.target.value }, 'Role changed')}>
                        {roleOptions.map((r) => (
                          <option key={r.key} value={r.key}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="pill s-conf">{s.roleLabel}</span>
                    )}
                    {s.role === 'doctor' && (
                      <div style={{ marginTop: 6 }}>
                        {can('staff.edit') ? (
                          <select className="in" style={{ height: 34 }} value={s.doctorId ?? ''} aria-label={`Doctor profile for ${s.name}`} onChange={(e) => change(s, { doctorId: e.target.value || null }, 'Doctor profile linked')}>
                            <option value="">Not linked to a profile</option>
                            {linkable.map((d) => (
                              <option key={d.id} value={d.id}>
                                Sees queue of {d.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="meta">{linkable.find((d) => d.id === s.doctorId)?.name ?? 'Not linked'}</span>
                        )}
                      </div>
                    )}
                  </td>
                  <td data-l="Last sign-in" className="nw">
                    {!s.active ? 'No access' : s.lastSignInAt ? relTime(s.lastSignInAt) : 'Never'}
                  </td>
                  <td className="nw">
                    {s.id === user?.id ? (
                      <span className="meta">You</span>
                    ) : can('staff.edit') ? (
                      <span className="row" style={{ gap: 6 }}>
                        <button className="btn sm" onClick={() => reset(s)}>
                          Reset password
                        </button>
                        <button className={`btn sm ${s.active ? 'danger' : ''}`} onClick={() => change(s, { active: !s.active }, s.active ? 'Access removed' : 'Access restored')}>
                          {s.active ? 'Remove access' : 'Restore access'}
                        </button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {can('staff.create') && (
        <form className="card pad stack" onSubmit={add} noValidate>
          <h2 style={{ fontSize: 18 }}>Add a staff member</h2>
          <Field label="Full name" error={err.name}>{(p) => <input {...p} className="in" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} />}</Field>
          <Field label="Email" error={err.email}>{(p) => <input {...p} className="in" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} />}</Field>
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ marginBottom: 6 }}>Role</legend>
            <div className="rolepick">
              {roleOptions.map((r) => (
                <label key={r.key} className="li" aria-checked={nu.role === r.key} style={{ minHeight: 0, cursor: 'pointer' }}>
                  <input type="radio" name="role" checked={nu.role === r.key} onChange={() => setNu({ ...nu, role: r.key })} />
                  <span className="grow">
                    <b style={{ color: 'var(--ink)' }}>{r.label}</b>
                    <span className="meta" style={{ display: 'block' }}>
                      {ROLE_INFO[r.key]}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {nu.role === 'doctor' && (
            <Field label="Doctor profile" error={err.doctorId} hint="The doctor sees only this profile’s queue and patients. Add the profile under Doctors & services first.">
              {(p) => (
                <select {...p} className="in" value={nu.doctorId} onChange={(e) => setNu({ ...nu, doctorId: e.target.value })}>
                  <option value="">Choose later</option>
                  {linkable.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {err.form && <div className="banner err">{err.form}</div>}
          <button className="btn navy" style={{ alignSelf: 'flex-start' }}>
            Add staff member
          </button>
        </form>
      )}
    </div>
  );
}

/** Permission matrix: module rows × view/create/edit/delete, per role. */
function Roles() {
  const ui = useUi();
  const { user, refresh } = useAuth();
  const { data, error, reload } = useAsync(() => api.get('/staff/roles'), [ui.version]);
  const [role, setRole] = useState('doctor');
  const [perms, setPerms] = useState(null);
  const [busy, setBusy] = useState(false);
  const current = data?.roles.find((r) => r.key === role);
  useEffect(() => setPerms(current ? new Set(current.permissions) : null), [current?.key, data]); // eslint-disable-line react-hooks/exhaustive-deps
  const editable = current?.editable && user?.role === 'clinic_admin';
  const dirty = perms && current && (perms.size !== current.permissions.length || current.permissions.some((p) => !perms.has(p)));
  const toggle = (p) => {
    const n = new Set(perms);
    if (n.has(p)) n.delete(p);
    else {
      n.add(p);
      // create / edit / delete need view
      if (!p.endsWith('.view')) n.add(`${p.split('.')[0]}.view`);
    }
    if (p.endsWith('.view') && !n.has(p)) ['create', 'edit', 'delete'].forEach((a) => n.delete(`${p.split('.')[0]}.${a}`));
    setPerms(n);
  };
  const save = async (permissions) => {
    setBusy(true);
    try {
      await api.put(`/staff/roles/${role}`, { permissions });
      ui.toast(permissions ? 'Permissions saved' : 'Back to the default permissions');
      ui.bump();
      await refresh();
      reload();
    } catch (e) {
      ui.toast(e.message);
    }
    setBusy(false);
  };
  return (
    <section className="card">
      <div className="h" style={{ flexWrap: 'wrap', gap: 10 }}>
        <h2>Roles & permissions</h2>
        <div className="chips" role="tablist" aria-label="Role">
          {data?.roles.map((r) => (
            <button key={r.key} className="chip" aria-pressed={role === r.key} onClick={() => setRole(r.key)}>
              {r.label}
              {r.customised && <b style={{ fontSize: 11 }}>custom</b>}
            </button>
          ))}
        </div>
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      {current && perms && (
        <div className="pad stack">
          <p style={{ margin: 0 }}>
            <b style={{ color: 'var(--ink)' }}>{current.label}</b> · {ROLE_INFO[current.key]}.{' '}
            {!current.editable ? 'Clinic admins always have full access to their clinic.' : 'Changes apply the next time the person loads a page.'}
          </p>
          <div className="scroll">
            <table className="permtable">
              <thead>
                <tr>
                  <th>Module</th>
                  {data.actions.map((a) => (
                    <th key={a} className="num" style={{ textTransform: 'capitalize' }}>
                      {a}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.modules.map((m) => (
                  <tr key={m.key}>
                    <th scope="row">
                      {m.label}
                      {m.phase > 1 && <span className="meta"> · Phase {m.phase}</span>}
                    </th>
                    {data.actions.map((a) => {
                      const p = `${m.key}.${a}`;
                      return (
                        <td key={a} className="num">
                          <input type="checkbox" checked={perms.has(p)} disabled={!editable} onChange={() => toggle(p)} aria-label={`${current.label}: ${a} ${m.label}`} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editable && (
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              {current.customised && (
                <button className="btn ghost" disabled={busy} onClick={() => save(null)}>
                  Reset to defaults
                </button>
              )}
              <button className="btn pri" disabled={busy || !dirty} onClick={() => save([...perms])}>
                {dirty ? 'Save permissions' : 'Saved'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
