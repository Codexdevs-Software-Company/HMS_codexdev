import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api.js';
import { fmtDay, ageSex, siteUrl } from '../lib/format.js';
import { qrPath } from '../lib/qr.js';

/** Prints whatever print-only block is mounted while `printing` is true. */
export function usePrint() {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 80);
    return () => (clearTimeout(t), window.removeEventListener('afterprint', done));
  }, [printing]);
  return [printing, () => setPrinting(true)];
}

function Letterhead({ brand, right }) {
  const doc = brand?.documents ?? {};
  return (
    <header>
      {doc.showLogo && brand?.logoUrl && <img src={api.url(brand.logoUrl)} alt="" />}
      <div>
        <h1>{brand?.name}</h1>
        {doc.header && <p>{doc.header}</p>}
        {(() => {
          // The document header often already holds the address; only add what it leaves out.
          const extra = [brand?.contact?.address, brand?.contact?.phone].filter((x) => x && !(doc.header || '').includes(x));
          return extra.length ? <p>{extra.join(' · ')}</p> : null;
        })()}
      </div>
      {right}
    </header>
  );
}

const line = (l) => [l.dose, l.frequency, l.timing, l.durationDays ? `${l.durationDays} days` : ''].filter(Boolean).join(' · ');

/** Text version of a prescription for WhatsApp. */
export function rxText({ encounter: e, patient: p, brand }) {
  const meds = e.rx.items.map((l, i) => `${i + 1}. ${l.name}${l.strength ? ` ${l.strength}` : ''}${l.form ? ` (${l.form})` : ''}\n   ${line(l)}${l.instructionsUr ? `\n   ${l.instructionsUr}` : ''}`).join('\n');
  return [
    `*${brand?.name ?? ''}* · Prescription ${e.rx.number}`,
    `${p.name} (${p.mrNumber}) · ${fmtDay(e.date)}`,
    `${e.doctor?.name ?? ''}`,
    '',
    e.diagnoses.length ? `Diagnosis: ${e.diagnoses.map((d) => d.text).join(', ')}` : '',
    meds,
    e.rx.advice ? `\nAdvice: ${e.rx.advice}` : '',
    e.rx.adviceUr ? e.rx.adviceUr : '',
    e.followUpDate ? `\nFollow-up: ${fmtDay(e.followUpDate)}` : '',
  ]
    .filter((x) => x !== '')
    .join('\n');
}

/** A4 prescription on the clinic's letterhead, English with Urdu instructions. */
export function Prescription({ encounter: e, patient: p, brand }) {
  const doc = brand?.documents ?? {};
  const v = e.vitals || {};
  const vit = [
    v.bpSys && v.bpDia ? `BP ${v.bpSys}/${v.bpDia}` : '',
    v.pulse ? `Pulse ${v.pulse}` : '',
    v.tempC ? `Temp ${v.tempC} °C` : '',
    v.spo2 ? `SpO₂ ${v.spo2}%` : '',
    v.weightKg ? `Wt ${v.weightKg} kg` : '',
    v.bmi ? `BMI ${v.bmi}` : '',
    v.sugarMgDl ? `Sugar ${v.sugarMgDl} mg/dL${v.sugarType ? ` (${v.sugarType})` : ''}` : '',
  ].filter(Boolean);
  return createPortal(
    <div className="print-only rx">
      <Letterhead
        brand={brand}
        right={
          <div className="doc">
            <b>{e.doctor?.name}</b>
            {e.doctor?.qualifications && <div>{e.doctor.qualifications}</div>}
            {e.doctor?.title && <div>{e.doctor.title}</div>}
            {e.doctor?.registrationNo && <div>PMDC {e.doctor.registrationNo}</div>}
          </div>
        }
      />
      <div className="pt">
        <span>
          <b>{p.name}</b>
        </span>
        <span>{p.mrNumber}</span>
        <span>{ageSex(p)}</span>
        <span>{fmtDay(e.date)}</span>
        <span>Rx {e.rx.number}</span>
      </div>
      {p.allergies?.length > 0 && <div className="allergy">Allergies: {p.allergies.join(', ')}</div>}
      <div className="cols">
        <aside>
          {e.complaint && (
            <>
              <h3>Complaint</h3>
              <p>{e.complaint}</p>
            </>
          )}
          {vit.length > 0 && (
            <>
              <h3>Vitals</h3>
              <p>{vit.join(' · ')}</p>
            </>
          )}
          {e.diagnoses.length > 0 && (
            <>
              <h3>Diagnosis</h3>
              {e.diagnoses.map((d) => (
                <p key={d.text} style={{ margin: 0 }}>
                  {d.text}
                  {d.code ? ` (${d.code})` : ''}
                </p>
              ))}
            </>
          )}
          {e.investigations.length > 0 && (
            <>
              <h3>Tests advised</h3>
              <p>{e.investigations.join(', ')}</p>
            </>
          )}
        </aside>
        <section>
          <p className="big">℞</p>
          <table>
            <tbody>
              {e.rx.items.map((l, i) => (
                <tr key={i}>
                  <td style={{ width: 22 }}>{i + 1}.</td>
                  <td>
                    <b>
                      {l.name} {l.strength}
                    </b>{' '}
                    {l.form && <span>({l.form})</span>}
                    <div>{line(l)}</div>
                    {l.instructionsEn && <div>{l.instructionsEn}</div>}
                    {l.instructionsUr && (
                      <div className="urdu" lang="ur" dir="rtl">
                        {l.instructionsUr}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {(e.rx.advice || e.rx.adviceUr) && (
            <>
              <h3>Advice</h3>
              {e.rx.advice && <p>{e.rx.advice}</p>}
              {e.rx.adviceUr && (
                <p className="urdu" lang="ur" dir="rtl">
                  {e.rx.adviceUr}
                </p>
              )}
            </>
          )}
          {e.followUpDate && (
            <p>
              <b>Next visit:</b> {fmtDay(e.followUpDate)}
            </p>
          )}
        </section>
      </div>
      <div className="sign">
        {doc.signatureUrl && <img src={api.url(doc.signatureUrl)} alt="" />}
        <span>{e.doctor?.name}</span>
      </div>
      {doc.footer && <footer>{doc.footer}</footer>}
    </div>,
    document.body,
  );
}

/** Wallet-size patient card with the MR number and a QR code the desk can scan. */
export function PatientCard({ patient: p, brand }) {
  const { d, n } = qrPath(`HMS|${brand?.slug ?? ''}|${p.mrNumber}`);
  return createPortal(
    <div className="print-only">
      <div className="pcard">
        <div>
          {brand?.logoUrl && brand?.documents?.showLogo && <img className="logo" src={api.url(brand.logoUrl)} alt="" />}
          <h1>{brand?.name}</h1>
          <div className="mr">{p.mrNumber}</div>
          <div>
            <b>{p.name}</b>
          </div>
          <div>{[ageSex(p), p.bloodGroup ? `Blood ${p.bloodGroup}` : ''].filter(Boolean).join(' · ')}</div>
          {p.allergies?.length > 0 && <div>Allergies: {p.allergies.join(', ')}</div>}
          {brand?.contact?.phone && <div>Clinic: {brand.contact.phone}</div>}
        </div>
        <svg viewBox={`0 0 ${n} ${n}`} role="img" aria-label={`QR code for ${p.mrNumber}`} shapeRendering="crispEdges">
          <rect width={n} height={n} fill="#fff" />
          <path d={d} fill="#000" />
        </svg>
      </div>
    </div>,
    document.body,
  );
}

/** A4 document on the clinic's letterhead (lab and radiology reports, bills, discharge summaries). */
export function PrintDoc({ brand, title, meta = [], children, signature, qr }) {
  const doc = brand?.documents ?? {};
  const q = qr ? qrPath(qr.url) : null;
  return createPortal(
    <div className="print-only doc">
      <Letterhead brand={brand} />
      <h2>{title}</h2>
      {meta.length > 0 && (
        <div className="meta2">
          {meta.filter(Boolean).map((m, i) => (
            <span key={i}>{m}</span>
          ))}
        </div>
      )}
      {children}
      {qr && (
        <div className="qr">
          <svg viewBox={`0 0 ${q.n} ${q.n}`} role="img" aria-label="QR code to check this report" shapeRendering="crispEdges">
            <rect width={q.n} height={q.n} fill="#fff" />
            <path d={q.d} fill="#000" />
          </svg>
          <span>
            {qr.label}
            <br />
            {qr.url}
          </span>
        </div>
      )}
      {(signature || doc.signatureUrl) && (
        <div className="sign">
          {doc.signatureUrl && <img src={api.url(doc.signatureUrl)} alt="" />}
          <span>{signature || doc.signatoryName}</span>
        </div>
      )}
      {doc.footer && <footer>{doc.footer}</footer>}
    </div>,
    document.body,
  );
}

const money = (n) => `${Math.round((n || 0) * 100) / 100}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Printed lab report: one table per verified test, flags in bold, QR to check it is genuine. */
export function LabReport({ order: o, brand }) {
  const verified = o.items.filter((i) => i.status === 'verified');
  const url = o.verifyPath ? siteUrl(o.verifyPath) : null;
  return (
    <PrintDoc
      brand={brand}
      title={`Laboratory report · ${o.ref}`}
      meta={[<b key="n">{o.patient.name}</b>, o.patient.mrNumber, ageSex(o.patient), `Sample ${o.sampleId || '—'}`, `Collected ${o.collectedAt ? new Date(o.collectedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}`, o.doctor ? `Referred by ${o.doctor.name}` : null]}
      signature={verified[0]?.verifiedBy ? `Verified by ${verified[0].verifiedBy}` : undefined}
      qr={url ? { url, label: 'Scan to check this report is genuine' } : null}
    >
      {verified.map((i) => (
        <section key={i.id}>
          <h3>
            {i.name} <span style={{ fontWeight: 400 }}>({i.sampleType})</span>
          </h3>
          <table>
            <thead>
              <tr>
                <th>Test</th>
                <th>Result</th>
                <th>Unit</th>
                <th>Reference range</th>
              </tr>
            </thead>
            <tbody>
              {i.results.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td className={r.flag ? 'flag' : ''}>
                    {r.value} {r.flag && r.flag !== 'A' ? r.flag : r.flag === 'A' ? '*' : ''}
                  </td>
                  <td>{r.unit}</td>
                  <td>{r.refText}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {i.comment && <p>Comment: {i.comment}</p>}
        </section>
      ))}
      <p style={{ fontSize: '9pt', marginTop: 10 }}>H = above range · L = below range · * = abnormal. Results should be read together with the clinical picture.</p>
    </PrintDoc>
  );
}

/** Printed bill / receipt. */
export function InvoicePrint({ invoice: i, brand, currency = 'Rs' }) {
  return (
    <PrintDoc brand={brand} title={`${i.status === 'paid' ? 'Receipt' : 'Bill'} · ${i.ref}`} meta={[<b key="n">{i.patient.name}</b>, i.patient.mrNumber, `Date ${i.date}`, i.panel ? `Panel: ${i.panel}` : null, `Status: ${i.status}`]}>
      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th className="num">Qty</th>
            <th className="num">Rate</th>
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {i.items.map((it) => (
            <tr key={it.id}>
              <td>{it.description}</td>
              <td className="num">{it.qty}</td>
              <td className="num">{money(it.unitPrice)}</td>
              <td className="num">{money(it.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="totals">
        <tbody>
          <tr><td>Subtotal</td><td className="num">{currency} {money(i.subtotal)}</td></tr>
          {i.discount.amount > 0 && <tr><td>Discount{i.discount.reason ? ` (${i.discount.reason})` : ''}</td><td className="num">− {money(i.discount.amount)}</td></tr>}
          <tr><td>Total</td><td className="num">{currency} {money(i.total)}</td></tr>
          <tr><td>Paid</td><td className="num">{money(i.paid)}</td></tr>
          {i.refunded > 0 && <tr><td>Refunded</td><td className="num">{money(i.refunded)}</td></tr>}
          <tr><td>Balance due</td><td className="num">{currency} {money(i.balance)}</td></tr>
        </tbody>
      </table>
      {i.payments.length > 0 && (
        <>
          <h3>Payments</h3>
          <table>
            <tbody>
              {i.payments.map((p, k) => (
                <tr key={k}>
                  <td>{new Date(p.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{p.kind === 'refund' ? 'Refund' : 'Payment'} · {p.method}</td>
                  <td className="num">{p.kind === 'refund' ? '− ' : ''}{money(p.amount)}</td>
                  <td>{p.by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </PrintDoc>
  );
}
