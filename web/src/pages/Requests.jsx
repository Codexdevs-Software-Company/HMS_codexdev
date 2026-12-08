import { useState } from 'react';
import { api } from '../lib/api.js';
import { useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { fmtDay, relTime } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner } from '../components/ui.jsx';
import { runAction, decideMove } from '../features/actions.js';
import { RejectDialog } from '../features/Dialogs.jsx';

export function Requests() {
  const ui = useUi();
  const [tab, setTab] = useState('new');
  const [rejecting, setRejecting] = useState(null);
  const { data, error, reload } = useAsync(() => api.get('/appointments/requests'), [ui.version]);
  const list = data ? (tab === 'new' ? data.new : data.moves) : [];

  return (
    <Layout title="Requests" sub="Approve or decline what patients asked for.">
      <div className="stack">
        <ErrorBanner error={error} onRetry={reload} />
        <div className="tabs" role="tablist" aria-label="Request type">
          <button className="tab" role="tab" aria-selected={tab === 'new'} onClick={() => setTab('new')}>
            <span className="rq-long">New appointment requests</span>
            <span className="rq-short">New</span> ({data?.new.length ?? '…'})
          </button>
          <button className="tab" role="tab" aria-selected={tab === 'moves'} onClick={() => setTab('moves')}>
            <span className="rq-long">Requests to move</span>
            <span className="rq-short">Moves</span> ({data?.moves.length ?? '…'})
          </button>
        </div>
        <section className="card">
          {!data ? (
            <div className="skeleton" />
          ) : (
            <div className="list">
              {list.length ? (
                list.map((a) => (
                  <div key={a.id} className="li" style={{ flexWrap: 'wrap' }}>
                    <button className="grow linkish" style={{ minWidth: 220 }} onClick={() => ui.openAppointment(a.id)}>
                      <b style={{ color: 'var(--ink)' }}>{a.patient.name}</b> <span className="meta">· {a.returningPatient ? 'Returning' : 'New patient'}</span>
                      <div className="meta">
                        {a.treatment.name} · {a.doctor.name} ·{' '}
                        {tab === 'moves' ? (
                          <>
                            {fmtDay(a.date)} {a.time} →{' '}
                            <b style={{ color: 'var(--ink)' }}>
                              {fmtDay(a.moveRequest.date)} {a.moveRequest.time}
                            </b>
                          </>
                        ) : (
                          `${fmtDay(a.date)} ${a.time}`
                        )}
                      </div>
                      <div className="meta">
                        {tab === 'moves' ? 'Asked' : 'Sent'} {relTime(tab === 'moves' ? a.moveRequest.requestedAt : a.requestedAt)} · {a.source} · <span className="code">{a.ref}</span>
                      </div>
                    </button>
                    <div className="row">
                      {tab === 'moves' ? (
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
                    </div>
                  </div>
                ))
              ) : (
                <Empty title="All caught up">New requests from the website appear here.</Empty>
              )}
            </div>
          )}
        </section>
      </div>
      <RejectDialog open={Boolean(rejecting)} onClose={() => setRejecting(null)} onConfirm={(reason) => runAction(ui, rejecting, 'reject', { reason })} />
    </Layout>
  );
}
