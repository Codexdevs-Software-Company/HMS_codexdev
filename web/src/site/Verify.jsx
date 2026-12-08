import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

/** Page behind the QR code on printed reports: says whether the report is genuine. No results are shown. */
export function VerifyPage({ site, kind, token }) {
  const [s, setS] = useState({ loading: true });
  useEffect(() => {
    api.get(`/public/verify/${kind}/${token}`).then((data) => setS({ data }), (e) => setS({ error: e.message }));
  }, [kind, token]);
  return (
    <main className="site" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <section className="s-card" style={{ maxWidth: 520, width: '100%', padding: 32, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p className="s-eyebrow">{site?.clinic?.name} · report check</p>
        {s.loading && <p>Checking…</p>}
        {s.error && (
          <>
            <h1 style={{ fontSize: 26 }}>Report not found</h1>
            <p>No report of this clinic matches this code. If you were given this report, ask the clinic to confirm it.</p>
          </>
        )}
        {s.data && (
          <>
            <h1 style={{ fontSize: 26, color: s.data.genuine ? 'var(--ok, #15803D)' : 'inherit' }}>{s.data.genuine ? 'Genuine report' : 'Not verified yet'}</h1>
            <p>
              Report <b>{s.data.ref}</b> for patient <b>{s.data.patient}</b>, dated {s.data.date}, was issued by {s.data.clinic}.
            </p>
            {s.data.tests.length > 0 && (
              <ul>
                {s.data.tests.map((t) => (
                  <li key={t.name}>
                    {t.name} · verified {new Date(t.verifiedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </li>
                ))}
              </ul>
            )}
            <p style={{ fontSize: 14, opacity: 0.8 }}>For privacy this page shows no results. Compare the names and dates with the printed report.</p>
          </>
        )}
      </section>
    </main>
  );
}
