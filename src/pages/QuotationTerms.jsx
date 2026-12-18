/**
 * pages/QuotationTerms.jsx — Terms & conditions that print on every quotation.
 * Finalized quotations keep the terms they were finalized with.
 */
import { useState, useEffect } from 'react';
import { useApi } from '../lib/api';
import './Quotations.css';

export default function QuotationTerms({ onNavigate }) {
  const api = useApi();
  const [saved,   setSaved]   = useState(null);   // what the server has
  const [clauses, setClauses] = useState([]);
  const [meta,    setMeta]    = useState({ version: 1, defaults: [] });
  const [busy,    setBusy]    = useState(false);
  const [error,   setError]   = useState(null);
  const [notice,  setNotice]  = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.get('/quotation-terms').then(d => {
      if (cancelled) return;
      setSaved(d.clauses); setClauses(d.clauses);
      setMeta({ version: d.version, defaults: d.defaults || [] });
    }).catch(e => !cancelled && setError(e.message));
    return () => { cancelled = true; };
  }, [api]);

  const dirty = saved !== null && JSON.stringify(clauses.map(c => c.trim()).filter(Boolean)) !== JSON.stringify(saved);

  const edit = (i, v) => setClauses(c => c.map((x, j) => j === i ? v : x));
  const del  = (i)    => setClauses(c => c.filter((_, j) => j !== i));
  const move = (i, d) => setClauses(c => {
    const n = [...c]; const j = i + d;
    if (j < 0 || j >= n.length) return c;
    [n[i], n[j]] = [n[j], n[i]];
    return n;
  });

  const save = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const d = await api.put('/quotation-terms', { clauses });
      setSaved(d.clauses); setClauses(d.clauses); setMeta(m => ({ ...m, version: d.version }));
      // read it back from the server so we know it was kept
      const again = await api.get('/quotation-terms');
      if (JSON.stringify(again.clauses) !== JSON.stringify(d.clauses)) throw new Error('The change was not kept by the server. Please try again.');
      setSaved(again.clauses); setClauses(again.clauses);
      setNotice('Saved. New quotations and any you revise will use these terms. Quotations already finalized keep the terms they were finalized with.');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const shown = clauses.map(c => c.trim()).filter(Boolean);

  return (
    <div className="im-page qt-page">
      <div className="im-page-header">
        <div>
          <h1 className="im-page-title">Terms &amp; conditions</h1>
          <p className="im-page-sub">These print at the bottom of every new quotation. Finalized quotations keep the terms they were finalized with.</p>
        </div>
        <div className="im-row-actions">
          {onNavigate && <button className="im-btn-ghost" onClick={() => onNavigate('quote-new')}>Back to quotation</button>}
          <button className="im-btn-ghost" disabled={busy} onClick={() => setClauses(meta.defaults)}>Reset to default</button>
          <button className="im-btn-primary" disabled={busy || !dirty} onClick={save}>Save changes</button>
        </div>
      </div>

      {error && <div className="im-error" onClick={() => setError(null)}>{error} ✕</div>}
      {notice && <div className="im-error qt-ok" onClick={() => setNotice(null)}>{notice} ✕</div>}

      <div className="qt-terms">
        <section className="im-panel qt-card">
          <h2 className="qt-h">Clauses</h2>
          {saved === null && !error && <p className="im-page-sub">Loading…</p>}
          {clauses.map((c, i) => (
            <div className="qt-clause" key={i}>
              <span className="qt-sn">{i + 1}.</span>
              <textarea value={c} rows={2} maxLength={1000} aria-label={`Clause ${i + 1}`} onChange={e => edit(i, e.target.value)} />
              <div className="qt-mv">
                <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move clause ${i + 1} up`}>↑</button>
                <button onClick={() => move(i, 1)} disabled={i === clauses.length - 1} aria-label={`Move clause ${i + 1} down`}>↓</button>
                <button onClick={() => del(i)} aria-label={`Delete clause ${i + 1}`}>×</button>
              </div>
            </div>
          ))}
          <button className="im-btn-ghost qt-add" onClick={() => setClauses(c => [...c, ''])} disabled={clauses.length >= 30}>+ Add clause</button>
        </section>

        <aside className="qt-preview">
          <div className="qt-preview-head"><h2 className="qt-h" style={{ margin: 0 }}>How it prints</h2></div>
          <div className="qt-terms-paper">
            <div className="qp-k">Terms and conditions</div>
            <ol>{shown.map((c, i) => <li key={i}>{c}</li>)}</ol>
            {shown.length === 0 && <p className="qp-faint">No clauses. Quotations will print without terms.</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}
