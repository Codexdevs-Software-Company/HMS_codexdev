import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useAuth, useUi } from '../lib/context.jsx';
import { useAsync, useDebounced } from '../lib/hooks.js';
import { useRouter } from '../lib/router.jsx';
import { fmtDateTime, fmtDay, pkr } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner, Field, Dialog, Pill, SearchBox, Kpi, Alerts, Icon, ICONS } from '../components/ui.jsx';
import { PatientPicker } from '../features/PatientForm.jsx';
import { METHODS } from './Billing.jsx';

const FORMS = ['Tablet', 'Capsule', 'Syrup', 'Suspension', 'Injection', 'Drops', 'Inhaler', 'Cream', 'Ointment', 'Sachet', 'Infusion', 'Supply', 'Other'];

export function Pharmacy() {
  return <StockPage store="pharmacy" />;
}
export function Inventory() {
  return <StockPage store="general" />;
}

function StockPage({ store }) {
  const base = store === 'pharmacy' ? '/pharmacy' : '/inventory';
  const mod = store === 'pharmacy' ? 'pharmacy' : 'inventory';
  const { user } = useAuth();
  const can = (a) => Boolean(user?.permissions?.includes(`${mod}.${a}`));
  const tabs = store === 'pharmacy' ? [['rx', 'Prescriptions'], ...(can('create') ? [['sale', 'Counter sale']] : []), ['stock', 'Stock'], ...(can('create') ? [['receive', 'Receive stock']] : []), ['sales', 'Sales']] : [['stock', 'Stock'], ...(can('create') ? [['receive', 'Receive stock']] : []), ...(can('edit') ? [['issue', 'Issue to department']] : [])];
  const [tab, setTab] = useState(tabs[0][0]);
  return (
    <Layout title={store === 'pharmacy' ? 'Pharmacy' : 'Inventory'} sub={store === 'pharmacy' ? 'Dispense prescriptions, counter sales and medicine stock, earliest expiry first.' : 'Consumables and supplies: receive, issue to departments and track stock.'}>
      <div className="stack">
        <StockKpis base={base} />
        <div className="tabs" role="tablist" style={{ alignSelf: 'flex-start', maxWidth: '100%', overflowX: 'auto' }}>
          {tabs.map(([k, l]) => (
            <button key={k} className="tab" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </div>
        {tab === 'rx' && <RxQueue />}
        {tab === 'sale' && <CounterSale />}
        {tab === 'stock' && <StockList base={base} store={store} can={can} />}
        {tab === 'receive' && <Receive base={base} store={store} onDone={() => setTab('stock')} />}
        {tab === 'sales' && <Sales can={can} />}
        {tab === 'issue' && <Issue base={base} />}
      </div>
    </Layout>
  );
}

function StockKpis({ base }) {
  const ui = useUi();
  const { data } = useAsync(() => api.get(`${base}/items`), [base, ui.version]);
  return (
    <div className="kpis">
      <Kpi label="Items" value={data?.items.length ?? '—'} />
      <Kpi label="Low stock" value={data?.alerts.low ?? '—'} sub="At or under the reorder level" />
      <Kpi label="Expiring in 90 days" value={data?.alerts.expiring ?? '—'} />
      <Kpi label="Stock value (cost)" value={pkr(data?.stockValue ?? 0)} sub={data?.alerts.expired ? `${data.alerts.expired} items with expired batches` : 'No expired batches'} />
    </div>
  );
}

function StockList({ base, store, can }) {
  const ui = useUi();
  const [show, setShow] = useState('all');
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const { data, error, reload } = useAsync(() => api.get(`${base}/items${qs({ q, show })}`), [base, q, show, ui.version]);
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="row">
        <SearchBox value={search} onChange={setSearch} placeholder="Name, generic or barcode" />
        <Field label="Show">
          {(p) => (
            <select {...p} className="in" value={show} onChange={(e) => setShow(e.target.value)}>
              <option value="all">Everything</option>
              <option value="in_stock">In stock</option>
              <option value="low">Low stock</option>
              <option value="expiring">Expiring in 90 days</option>
              <option value="expired">Has expired batches</option>
            </select>
          )}
        </Field>
        {can('create') && (
          <button className="btn navy" style={{ alignSelf: 'flex-end' }} onClick={() => setAdding(true)}>
            <Icon d={ICONS.plus} size={16} /> New item
          </button>
        )}
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      <section className="card">
        <div className="scroll">
          <table className="stackt">
            <thead>
              <tr>
                <th>Item</th>
                <th>Form</th>
                <th className="num">On hand</th>
                <th>Earliest expiry</th>
                <th className="num">Sale price</th>
                <th>Alerts</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((i) => (
                <tr key={i.id} className="click" tabIndex={0} onClick={() => setOpen(i.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(i.id)}>
                  <td data-l="Item">
                    <b>{i.name} {i.strength}</b> {!i.active && <Pill tone="muted">Not stocked</Pill>}
                    <div className="meta">{[i.generic, i.category].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td data-l="Form">{i.form}</td>
                  <td data-l="On hand" className="num">
                    {i.onHand} <span className="meta">{i.unit}</span>
                  </td>
                  <td data-l="Earliest expiry" className="nw">{i.nearestExpiry ? fmtDay(i.nearestExpiry) : '—'}</td>
                  <td data-l="Sale price" className="num">{pkr(i.salePrice)}</td>
                  <td data-l="Alerts">
                    <span className="alerts">
                      {i.low && <Pill tone="warn">Low</Pill>}
                      {i.expiringSoon && <Pill tone="warn">Expiring</Pill>}
                      {i.expiredQty > 0 && <Pill tone="bad">{i.expiredQty} expired</Pill>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.items.length && <Empty title="Nothing here">{show === 'all' ? `Add ${store === 'pharmacy' ? 'medicines' : 'items'}, then receive stock against a supplier invoice.` : 'No items match.'}</Empty>}
          {!data && !error && <div className="skeleton" style={{ margin: 16 }} />}
        </div>
      </section>
      <ItemDialog base={base} id={open} onClose={() => setOpen(null)} can={can} />
      <NewItemDialog base={base} store={store} open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

function ItemDialog({ base, id, onClose, can }) {
  const ui = useUi();
  const { data } = useAsync(() => (id ? api.get(`${base}/items/${id}`) : Promise.resolve(null)), [id, ui.version]);
  const [adj, setAdj] = useState(null);
  const [price, setPrice] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => setPrice(data ? String(data.item.salePrice) : ''), [data]);
  const doAdjust = async () => {
    try {
      await api.post(`${base}/batches/${adj.batch.id}/adjust`, { change: Number(adj.change), reason: adj.reason, expired: adj.expired });
      ui.bump();
      ui.toast('Stock adjusted');
      setAdj(null);
      setErr('');
    } catch (e) {
      setErr(e.fields?.reason || e.fields?.change || e.message);
    }
  };
  const savePrice = async () => {
    try {
      await api.patch(`${base}/items/${id}`, { salePrice: Number(price) });
      ui.bump();
      ui.toast('Price saved');
    } catch (e) {
      ui.toast(e.message);
    }
  };
  return (
    <Dialog open={Boolean(id)} onClose={onClose} label="Stock item" wide>
      {data && (
        <div className="pad stack">
          <div className="row">
            <h2 style={{ fontSize: 20 }} className="grow">
              {data.item.name} {data.item.strength} <span className="meta">· {data.item.form}</span>
            </h2>
            <button className="btn sm ghost" onClick={onClose}>
              Close
            </button>
          </div>
          <div className="row">
            <Kpi label="On hand" value={`${data.item.onHand} ${data.item.unit}`} />
            {can('edit') && (
              <span className="row" style={{ alignItems: 'flex-end' }}>
                <Field label="Sale price">{(p) => <input {...p} className="in" type="number" min="0" value={price} onChange={(e) => setPrice(e.target.value)} style={{ width: 120 }} />}</Field>
                <button className="btn" onClick={savePrice}>
                  Save price
                </button>
              </span>
            )}
          </div>
          <b style={{ color: 'var(--ink)' }}>Batches</b>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>Expiry</th>
                  <th className="num">Left</th>
                  <th className="num">Received</th>
                  <th className="num">Cost</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.batches.map((b) => (
                  <tr key={b.id}>
                    <td>{b.batchNo}</td>
                    <td>
                      {fmtDay(b.expiry)} {b.daysToExpiry < 0 ? <Pill tone="bad">Expired</Pill> : b.daysToExpiry <= 90 ? <Pill tone="warn">{b.daysToExpiry} days</Pill> : null}
                    </td>
                    <td className="num">{b.qty}</td>
                    <td className="num">{b.received}</td>
                    <td className="num">{pkr(b.costPrice)}</td>
                    <td>
                      {can('edit') && b.qty > 0 && (
                        <button className="btn sm ghost" onClick={() => (setAdj({ batch: b, change: b.daysToExpiry < 0 ? -b.qty : '', reason: b.daysToExpiry < 0 ? 'Expired' : '', expired: b.daysToExpiry < 0 }), setErr(''))}>
                          {b.daysToExpiry < 0 ? 'Write off' : 'Adjust'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {adj && (
            <div className="card pad stack" style={{ gap: 10 }}>
              <b style={{ color: 'var(--ink)' }}>
                {adj.expired ? 'Write off' : 'Adjust'} batch {adj.batch.batchNo}
              </b>
              <div className="row">
                <Field label="Change (+ add, − remove)">{(p) => <input {...p} className="in" type="number" value={adj.change} onChange={(e) => setAdj({ ...adj, change: e.target.value })} />}</Field>
                <Field label="Reason" className="grow">{(p) => <input {...p} className="in" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} placeholder="e.g. Count correction, broken bottle" />}</Field>
              </div>
              {err && <div className="banner err">{err}</div>}
              <div className="row">
                <button className="btn" onClick={() => setAdj(null)}>
                  Cancel
                </button>
                <button className="btn pri" onClick={doAdjust}>
                  Save
                </button>
              </div>
            </div>
          )}
          <b style={{ color: 'var(--ink)' }}>Recent movements</b>
          <div className="list card" style={{ maxHeight: 240, overflow: 'auto' }}>
            {data.moves.length ? (
              data.moves.map((m, i) => (
                <div key={i} className="li" style={{ padding: '8px 14px' }}>
                  <span className="grow">
                    <b style={{ color: m.qty < 0 ? 'var(--bad)' : 'var(--ok)' }}>{m.qty > 0 ? '+' : ''}{m.qty}</b> · {m.kind}
                    {m.ref ? ` · ${m.ref}` : ''}
                    {m.note ? ` · ${m.note}` : ''}
                  </span>
                  <span className="meta">
                    {fmtDateTime(m.at)} · {m.by}
                  </span>
                </div>
              ))
            ) : (
              <Empty title="No movements yet" />
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function NewItemDialog({ base, store, open, onClose }) {
  const ui = useUi();
  const blank = { name: '', generic: '', strength: '', form: store === 'pharmacy' ? 'Tablet' : 'Supply', category: '', unit: store === 'pharmacy' ? 'tablet' : 'unit', salePrice: '', reorderLevel: 10 };
  const [v, setV] = useState(blank);
  const [errors, setErrors] = useState({});
  useEffect(() => {
    if (open) (setV(blank), setErrors({}));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.post(`${base}/items`, { ...v, salePrice: Number(v.salePrice || 0), reorderLevel: Number(v.reorderLevel || 0) });
      ui.bump();
      ui.toast('Item added. Receive stock to put it on the shelf.');
      onClose();
    } catch (x) {
      setErrors({ ...x.fields, form: x.message });
    }
  };
  return (
    <Dialog open={open} onClose={onClose} label="New item">
      <form className="pad stack" onSubmit={save} noValidate>
        <h2 style={{ fontSize: 20 }}>{store === 'pharmacy' ? 'New medicine' : 'New stock item'}</h2>
        <div className="formgrid">
          <Field label="Name" error={errors.name} className="span2">{(p) => <input {...p} className="in" value={v.name} onChange={set('name')} placeholder={store === 'pharmacy' ? 'e.g. Panadol' : 'e.g. Surgical gloves (M)'} />}</Field>
          <Field label="Strength">{(p) => <input {...p} className="in" value={v.strength} onChange={set('strength')} placeholder="500 mg" />}</Field>
          {store === 'pharmacy' && <Field label="Generic name">{(p) => <input {...p} className="in" value={v.generic} onChange={set('generic')} placeholder="Paracetamol" />}</Field>}
          <Field label="Form">
            {(p) => (
              <select {...p} className="in" value={v.form} onChange={set('form')}>
                {FORMS.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Counted in" hint="e.g. tablet, bottle, box">{(p) => <input {...p} className="in" value={v.unit} onChange={set('unit')} />}</Field>
          <Field label="Category">{(p) => <input {...p} className="in" value={v.category} onChange={set('category')} />}</Field>
          <Field label="Sale price per unit" error={errors.salePrice}>{(p) => <input {...p} className="in" type="number" min="0" value={v.salePrice} onChange={set('salePrice')} />}</Field>
          <Field label="Reorder when at or below">{(p) => <input {...p} className="in" type="number" min="0" value={v.reorderLevel} onChange={set('reorderLevel')} />}</Field>
        </div>
        {errors.form && <div className="banner err">{errors.form}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri">Add item</button>
        </div>
      </form>
    </Dialog>
  );
}

function Receive({ base, onDone }) {
  const ui = useUi();
  const items = useAsync(() => api.get(`${base}/items`), [base, ui.version]);
  const sups = useAsync(() => api.get(`${base}/suppliers`), [base, ui.version]);
  const [sup, setSup] = useState('');
  const [newSup, setNewSup] = useState('');
  const [inv, setInv] = useState('');
  const line = () => ({ itemId: '', batchNo: '', expiry: '', qty: '', costPrice: '', salePrice: '' });
  const [lines, setLines] = useState([line()]);
  const [err, setErr] = useState('');
  const setL = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.costPrice) || 0), 0);
  const save = async () => {
    try {
      let supplierId = sup || undefined;
      if (!sup && newSup.trim()) supplierId = (await api.post(`${base}/suppliers`, { name: newSup.trim() })).id;
      const g = await api.post(`${base}/receipts`, { supplierId, supplierInvoice: inv || undefined, lines: lines.filter((l) => l.itemId).map((l) => ({ itemId: l.itemId, batchNo: l.batchNo, expiry: l.expiry, qty: Number(l.qty), costPrice: Number(l.costPrice || 0), ...(l.salePrice !== '' ? { salePrice: Number(l.salePrice) } : {}) })) });
      ui.bump();
      ui.toast(`Stock received · ${g.ref}`);
      onDone();
    } catch (e) {
      const f = Object.entries(e.fields ?? {})[0];
      setErr(f ? `${f[0].replace(/lines\.(\d+)\./, (_, n) => `Line ${Number(n) + 1}: `)} ${f[1]}` : e.message);
    }
  };
  return (
    <section className="card pad stack">
      <div className="formgrid">
        <Field label="Supplier">
          {(p) => (
            <select {...p} className="in" value={sup} onChange={(e) => setSup(e.target.value)}>
              <option value="">New supplier / none</option>
              {(sups.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {!sup && <Field label="New supplier name (optional)">{(p) => <input {...p} className="in" value={newSup} onChange={(e) => setNewSup(e.target.value)} />}</Field>}
        <Field label="Supplier’s invoice no. (optional)">{(p) => <input {...p} className="in" value={inv} onChange={(e) => setInv(e.target.value)} />}</Field>
      </div>
      <div className="scroll">
        <table className="resgrid">
          <thead>
            <tr>
              <th>Item</th>
              <th>Batch</th>
              <th>Expiry</th>
              <th>Qty</th>
              <th>Cost / unit</th>
              <th>New sale price</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>
                  <select className="in" aria-label="Item" value={l.itemId} onChange={(e) => setL(i, 'itemId', e.target.value)} style={{ maxWidth: 260 }}>
                    <option value="">Choose</option>
                    {(items.data?.items ?? []).filter((x) => x.active).map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} {x.strength} ({x.form})
                      </option>
                    ))}
                  </select>
                </td>
                <td><input className="in" aria-label="Batch number" value={l.batchNo} onChange={(e) => setL(i, 'batchNo', e.target.value)} style={{ width: 110 }} /></td>
                <td><input className="in" aria-label="Expiry" type="date" value={l.expiry} onChange={(e) => setL(i, 'expiry', e.target.value)} /></td>
                <td><input className="in" aria-label="Quantity" type="number" min="1" value={l.qty} onChange={(e) => setL(i, 'qty', e.target.value)} style={{ width: 90 }} /></td>
                <td><input className="in" aria-label="Cost per unit" type="number" min="0" step="any" value={l.costPrice} onChange={(e) => setL(i, 'costPrice', e.target.value)} style={{ width: 100 }} /></td>
                <td><input className="in" aria-label="Sale price" type="number" min="0" step="any" value={l.salePrice} onChange={(e) => setL(i, 'salePrice', e.target.value)} style={{ width: 100 }} placeholder="keep" /></td>
                <td>
                  <button className="btn sm ghost danger" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row">
        <button className="btn sm" onClick={() => setLines([...lines, line()])}>
          <Icon d={ICONS.plus} size={15} /> Add line
        </button>
        <span className="grow" />
        <b style={{ color: 'var(--ink)' }}>Total cost {pkr(total)}</b>
      </div>
      {err && <div className="banner err" role="alert">{err}</div>}
      <button className="btn pri" style={{ alignSelf: 'flex-end' }} onClick={save} disabled={!lines.some((l) => l.itemId)}>
        Receive stock
      </button>
    </section>
  );
}

/** Basket used by counter sales and dispensing. */
function useCatalog() {
  const ui = useUi();
  return useAsync(() => api.get('/pharmacy/items?show=in_stock'), [ui.version]);
}

function CounterSale() {
  const ui = useUi();
  const { navigate } = useRouter();
  const { user } = useAuth();
  const cat = useCatalog();
  const [patient, setPatient] = useState(null);
  const [customer, setCustomer] = useState('');
  const [find, setFind] = useState('');
  const [cart, setCart] = useState([]);
  const [discount, setDiscount] = useState('');
  const [method, setMethod] = useState('Cash');
  const [err, setErr] = useState('');
  const hits = useMemo(() => (find.length < 2 ? [] : (cat.data?.items ?? []).filter((i) => `${i.name} ${i.generic}`.toLowerCase().includes(find.toLowerCase())).slice(0, 8)), [find, cat.data]);
  const add = (i) => (setCart((c) => (c.some((x) => x.id === i.id) ? c : [...c, { ...i, qty: 1 }])), setFind(''));
  const total = cart.reduce((s, l) => s + l.qty * l.salePrice, 0) - (Number(discount) || 0);
  const sell = async () => {
    try {
      const s = await api.post('/pharmacy/sales', { patientId: patient?.id, customerName: patient ? undefined : customer || undefined, items: cart.map((l) => ({ itemId: l.id, qty: Number(l.qty) })), discount: Number(discount) || 0, method });
      ui.bump();
      ui.toast(`Sale ${s.ref} · ${pkr(s.total)}`);
      setCart([]);
      setDiscount('');
      setErr('');
      if (s.invoiceId && user?.permissions?.includes('billing.view')) navigate(`/billing/${s.invoiceId}`);
    } catch (e) {
      setErr(e.message);
    }
  };
  return (
    <div className="grid2">
      <section className="card pad stack">
        <div className="picker">
          <Field label="Add medicine" hint="Only items in stock are listed">{(p) => <input {...p} className="in" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Type a name" autoComplete="off" />}</Field>
          {hits.length > 0 && (
            <div className="gres card" role="listbox">
              {hits.map((i) => (
                <button key={i.id} type="button" role="option" aria-selected="false" onClick={() => add(i)}>
                  <span className="grow">
                    <b style={{ color: 'var(--ink)' }}>{i.name} {i.strength}</b> <span className="meta">{i.form}</span>
                    <span className="meta" style={{ display: 'block' }}>{i.onHand} {i.unit} in stock · {pkr(i.salePrice)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <table>
          <thead>
            <tr><th>Medicine</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Amount</th><th /></tr>
          </thead>
          <tbody>
            {cart.map((l, i) => (
              <tr key={l.id}>
                <td>{l.name} {l.strength}<div className="meta">{l.onHand} in stock</div></td>
                <td className="num"><input className="in" aria-label={`Quantity of ${l.name}`} type="number" min="1" max={l.onHand} value={l.qty} onChange={(e) => setCart(cart.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} style={{ width: 80 }} /></td>
                <td className="num">{pkr(l.salePrice)}</td>
                <td className="num">{pkr(l.qty * l.salePrice)}</td>
                <td><button className="btn sm ghost danger" aria-label={`Remove ${l.name}`} onClick={() => setCart(cart.filter((_, j) => j !== i))}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!cart.length && <Empty title="Basket is empty">Search above to add medicines.</Empty>}
      </section>
      <section className="card pad stack">
        <PatientPicker value={patient} onChange={setPatient} label="Patient (optional)" />
        {!patient && <Field label="Or customer name (optional)">{(p) => <input {...p} className="in" value={customer} onChange={(e) => setCustomer(e.target.value)} />}</Field>}
        {user?.permissions?.includes('pharmacy.edit') && <Field label="Discount (amount)">{(p) => <input {...p} className="in" type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} />}</Field>}
        <Field label="Paid by">
          {(p) => (
            <select {...p} className="in" value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.filter((m) => m !== 'Panel / insurance').map((m) => <option key={m}>{m}</option>)}
            </select>
          )}
        </Field>
        <div className="sumrow total"><span>Total</span><span>{pkr(Math.max(0, total))}</span></div>
        {!patient && <p className="meta" style={{ margin: 0 }}>Sales without a patient are recorded in the pharmacy ledger but not on a patient bill.</p>}
        {err && <div className="banner err" role="alert">{err}</div>}
        <button className="btn pri" disabled={!cart.length} onClick={sell}>Complete sale</button>
      </section>
    </div>
  );
}

function RxQueue() {
  const ui = useUi();
  const { data, error, reload } = useAsync(() => api.get('/pharmacy/prescriptions?days=3'), [ui.version]);
  const [show, setShow] = useState('waiting');
  const list = (data ?? []).filter((e) => (show === 'waiting' ? !e.dispensed : true));
  return (
    <>
      <div className="row">
        <div className="tabs">
          <button className="tab" aria-selected={show === 'waiting'} onClick={() => setShow('waiting')}>Waiting ({(data ?? []).filter((e) => !e.dispensed).length})</button>
          <button className="tab" aria-selected={show === 'all'} onClick={() => setShow('all')}>Last 3 days</button>
        </div>
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      {list.map((e) => <RxCard key={e.id} rx={e} />)}
      {data && !list.length && <section className="card"><Empty title="No prescriptions waiting">Signed prescriptions from doctors appear here to dispense.</Empty></section>}
    </>
  );
}

function RxCard({ rx }) {
  const ui = useUi();
  const [qty, setQty] = useState(() => rx.lines.map((l) => l.qty));
  const [skip, setSkip] = useState(() => rx.lines.map((l) => !l.match || l.match.onHand <= 0));
  const [method, setMethod] = useState('Cash');
  const [err, setErr] = useState('');
  const total = rx.lines.reduce((s, l, i) => s + (skip[i] || !l.match ? 0 : (Number(qty[i]) || 0) * l.match.salePrice), 0);
  const dispense = async () => {
    try {
      const items = rx.lines.map((l, i) => (!skip[i] && l.match ? { itemId: l.match.id, qty: Number(qty[i]) } : null)).filter(Boolean);
      const s = await api.post('/pharmacy/sales', { patientId: rx.patient.id, encounterId: rx.id, items, method });
      ui.bump();
      ui.toast(`Dispensed · ${s.ref} · ${pkr(s.total)}`);
    } catch (e) {
      setErr(e.message);
    }
  };
  return (
    <section className="card">
      <div className="h">
        <span>
          <b style={{ color: 'var(--ink)' }}>{rx.patient.name}</b> <span className="meta">{rx.patient.mrNumber} · {rx.rxNumber} · {rx.doctor} · {fmtDateTime(rx.signedAt)}</span>
          <div><Alerts patient={rx.patient} compact /></div>
        </span>
        {rx.dispensed ? <Pill tone="ok">Dispensed</Pill> : <Pill tone="warn">Waiting</Pill>}
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Prescribed</th><th>From stock</th><th className="num">Qty</th><th className="num">Amount</th><th>Give</th></tr></thead>
          <tbody>
            {rx.lines.map((l, i) => (
              <tr key={i}>
                <td><b>{l.name} {l.strength}</b><div className="meta">{[l.dose, l.frequency, l.durationDays ? `${l.durationDays} days` : ''].filter(Boolean).join(' · ')}</div>{l.instructionsUr && <div className="urdu" lang="ur" dir="rtl">{l.instructionsUr}</div>}</td>
                <td>{l.match ? <>{l.match.name} {l.match.strength}<div className="meta">{l.match.onHand} {l.match.unit} in stock</div></> : <Pill tone="warn">Not in stock list</Pill>}</td>
                <td className="num">{l.match && !rx.dispensed ? <input className="in" aria-label={`Quantity of ${l.name}`} type="number" min="1" value={qty[i]} onChange={(e) => setQty(qty.map((q, j) => (j === i ? e.target.value : q)))} style={{ width: 80 }} /> : '—'}</td>
                <td className="num">{l.match && !skip[i] ? pkr((Number(qty[i]) || 0) * l.match.salePrice) : '—'}</td>
                <td>{l.match && !rx.dispensed && <input type="checkbox" aria-label={`Give ${l.name}`} checked={!skip[i]} onChange={() => setSkip(skip.map((s, j) => (j === i ? !s : s)))} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rx.dispensed && (
        <div className="pad row">
          <Field label="Paid by">{(p) => <select {...p} className="in" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.filter((m) => m !== 'Panel / insurance').map((m) => <option key={m}>{m}</option>)}</select>}</Field>
          <span className="grow" />
          {err && <span className="err">{err}</span>}
          <b style={{ color: 'var(--ink)' }}>{pkr(total)}</b>
          <button className="btn pri" onClick={dispense} disabled={!total && !skip.some((s) => !s)}>Dispense &amp; take payment</button>
        </div>
      )}
    </section>
  );
}

function Sales({ can }) {
  const ui = useUi();
  const { data, error, reload } = useAsync(() => api.get('/pharmacy/sales?days=7'), [ui.version]);
  const [ret, setRet] = useState(null);
  const [qty, setQty] = useState({});
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const doReturn = async () => {
    try {
      await api.post(`/pharmacy/sales/${ret.id}/return`, { lines: Object.entries(qty).filter(([, q]) => Number(q) > 0).map(([lineId, q]) => ({ lineId, qty: Number(q) })), reason });
      ui.bump();
      ui.toast('Return recorded and stock put back');
      setRet(null);
    } catch (e) {
      setErr(e.fields?.reason || e.message);
    }
  };
  return (
    <section className="card">
      <ErrorBanner error={error} onRetry={reload} />
      <div className="h"><h2>Last 7 days</h2><b style={{ color: 'var(--ink)' }}>{pkr(data?.total ?? 0)}</b></div>
      <div className="scroll">
        <table className="stackt">
          <thead><tr><th>Ref</th><th>When</th><th>Customer</th><th>Items</th><th className="num">Total</th><th /></tr></thead>
          <tbody>
            {data?.items.map((s) => (
              <tr key={s.id}>
                <td data-l="Ref"><span className="code">{s.ref}</span>{s.encounterId && <div className="meta">Prescription</div>}</td>
                <td data-l="When" className="nw">{fmtDateTime(s.at)}<div className="meta">{s.by}</div></td>
                <td data-l="Customer">{s.customer}</td>
                <td data-l="Items">{s.items.map((i) => `${i.name} × ${i.qty}${i.returned ? ` (${i.returned} returned)` : ''}`).join(', ')}</td>
                <td data-l="Total" className="num">{pkr(s.total)}</td>
                <td>{can('edit') && s.status !== 'returned' && <button className="btn sm ghost" onClick={() => (setRet(s), setQty({}), setReason(''), setErr(''))}>Return</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.items.length && <Empty title="No sales this week" />}
      </div>
      <Dialog open={Boolean(ret)} onClose={() => setRet(null)} label="Return medicines">
        {ret && (
          <div className="pad stack">
            <h2 style={{ fontSize: 20 }}>Return from {ret.ref}</h2>
            {ret.items.map((i) => (
              <div key={i.id} className="row">
                <span className="grow">{i.name} · batch {i.batchNo} · sold {i.qty}{i.returned ? `, ${i.returned} returned` : ''}</span>
                <input className="in" aria-label={`Return quantity for ${i.name}`} type="number" min="0" max={i.qty - i.returned} value={qty[i.id] ?? ''} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} style={{ width: 90 }} />
              </div>
            ))}
            <Field label="Reason">{(p) => <input {...p} className="in" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Doctor changed the medicine" />}</Field>
            {err && <div className="banner err">{err}</div>}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setRet(null)}>Cancel</button>
              <button className="btn pri" onClick={doReturn}>Record return &amp; refund</button>
            </div>
          </div>
        )}
      </Dialog>
    </section>
  );
}

function Issue({ base }) {
  const ui = useUi();
  const items = useAsync(() => api.get(`${base}/items?show=in_stock`), [base, ui.version]);
  const [v, setV] = useState({ itemId: '', qty: '', to: '', note: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      await api.post(`${base}/issue`, { ...v, qty: Number(v.qty) });
      ui.bump();
      ui.toast('Issued');
      setV({ itemId: '', qty: '', to: v.to, note: '' });
      setErr('');
    } catch (e) {
      setErr(Object.values(e.fields ?? {})[0] || e.message);
    }
  };
  return (
    <section className="card pad stack" style={{ maxWidth: 720 }}>
      <Field label="Item">
        {(p) => (
          <select {...p} className="in" value={v.itemId} onChange={(e) => setV({ ...v, itemId: e.target.value })}>
            <option value="">Choose</option>
            {(items.data?.items ?? []).map((i) => <option key={i.id} value={i.id}>{i.name} {i.strength} · {i.onHand} {i.unit}</option>)}
          </select>
        )}
      </Field>
      <div className="row">
        <Field label="Quantity">{(p) => <input {...p} className="in" type="number" min="1" value={v.qty} onChange={(e) => setV({ ...v, qty: e.target.value })} />}</Field>
        <Field label="To (department or ward)" className="grow">{(p) => <input {...p} className="in" value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} placeholder="e.g. Ward A, Lab, OT" />}</Field>
      </div>
      <Field label="Note (optional)">{(p) => <input {...p} className="in" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />}</Field>
      {err && <div className="banner err">{err}</div>}
      <button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={save}>Issue stock</button>
    </section>
  );
}
