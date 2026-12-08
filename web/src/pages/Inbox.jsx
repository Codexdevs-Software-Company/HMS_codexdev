import { useEffect, useRef, useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useUi } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { relTime, fmtDateTime } from '../lib/format.js';
import { Layout } from '../components/Layout.jsx';
import { Empty, ErrorBanner } from '../components/ui.jsx';

const waLink = (phone) => {
  const d = phone.replace(/\D/g, '');
  return `https://wa.me/${d.startsWith('0') ? `92${d.slice(1)}` : d}`;
};

export function Inbox() {
  const ui = useUi();
  const [folder, setFolder] = useState('inbox');
  const [selId, setSelId] = useState(null);
  const detail = useRef();
  const { data, error, reload } = useAsync(() => api.get(`/messages${qs({ folder })}`), [folder, ui.version]);
  const sel = data?.find((m) => m.id === selId) ?? data?.[0];

  useEffect(() => {
    if (sel?.unread) api.patch(`/messages/${sel.id}`, { unread: false }).then(ui.bump, () => {});
  }, [sel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = async (m, body, msg) => {
    try {
      await api.patch(`/messages/${m.id}`, body);
      ui.bump();
      ui.toast(msg);
    } catch (e) {
      ui.toast(e.message);
    }
  };
  const pick = (id) => {
    setSelId(id);
    if (window.innerWidth < 900) setTimeout(() => detail.current?.scrollIntoView({ behavior: 'smooth' }), 50);
  };

  return (
    <Layout title="Inbox" sub="Messages from the website contact form. Reply by phone or WhatsApp.">
      <div className="stack">
        <div className="tabs" role="tablist" aria-label="Folder">
          {['inbox', 'archived'].map((f) => (
            <button key={f} className="tab" role="tab" aria-selected={folder === f} onClick={() => (setFolder(f), setSelId(null))}>
              {f === 'inbox' ? 'Inbox' : 'Archived'}
            </button>
          ))}
        </div>
        <ErrorBanner error={error} onRetry={reload} />
        <section className="card inbox" style={{ overflow: 'hidden' }}>
          <div style={{ borderRight: '1px solid var(--line)' }}>
            {!data ? (
              <div className="skeleton" style={{ margin: 16 }} />
            ) : data.length ? (
              data.map((m) => (
                <button key={m.id} className={`msg ${m.unread ? 'unread' : ''}`} aria-current={sel?.id === m.id} onClick={() => pick(m.id)}>
                  <b style={{ color: 'var(--ink)' }}>{m.name}</b>
                  <div className="meta">
                    {m.subject} · {relTime(m.createdAt)}
                  </div>
                </button>
              ))
            ) : (
              <Empty title="No messages here" />
            )}
          </div>
          <div className="pad stack" ref={detail}>
            {sel ? (
              <>
                <div>
                  <h2 style={{ fontSize: 20 }}>{sel.subject}</h2>
                  <div className="meta">
                    {sel.name} · {sel.phone || sel.email} · {fmtDateTime(sel.createdAt)}
                  </div>
                </div>
                <p style={{ color: 'var(--ink)', maxWidth: '60ch', whiteSpace: 'pre-wrap' }}>{sel.body}</p>
                <div className="row">
                  {sel.phone && (
                    <>
                      <a className="btn pri" href={waLink(sel.phone)} target="_blank" rel="noopener noreferrer">
                        Reply on WhatsApp
                      </a>
                      <a className="btn" href={`tel:${sel.phone.replace(/\s/g, '')}`}>
                        Call {sel.phone}
                      </a>
                    </>
                  )}
                  {sel.email && (
                    <a className="btn" href={`mailto:${sel.email}`}>
                      Email
                    </a>
                  )}
                  <button className="btn" onClick={() => update(sel, { archived: !sel.archived }, sel.archived ? 'Moved to inbox' : 'Archived')}>
                    {sel.archived ? 'Move to inbox' : 'Archive'}
                  </button>
                  <button className="btn ghost" onClick={() => update(sel, { unread: true }, 'Marked unread')}>
                    Mark unread
                  </button>
                </div>
              </>
            ) : (
              <Empty title="Select a message" />
            )}
          </div>
        </section>
      </div>
    </Layout>
  );
}
