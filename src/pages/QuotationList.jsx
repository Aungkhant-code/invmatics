/**
 * pages/QuotationList.jsx — All quotations
 * Every quotation with its versions. Open one to preview any version, revise it or invoice it.
 */
import { useState, useEffect } from 'react';
import { useApi } from '../lib/api';
import { baseCurrency } from '../lib/money';
import QuotePaper from '../components/shared/QuotePaper';
import { paperFrom, EDIT_KEY, todayISO } from '../utils/quotes';
import './Quotations.css';

const TABS = ['all', 'draft', 'finalized', 'invoiced'];
const CLS = { draft: 'muted', finalized: 'info', invoiced: 'ok', accepted: 'ok', expired: 'warn', sent: 'blue', rejected: 'out' };
const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const shownStatus = (q) => (q.status === 'finalized' && q.valid_until < todayISO() ? 'expired' : q.status);

export default function QuotationList({ onNavigate, role }) {
  const api = useApi();
  const [rows,     setRows]     = useState(null);
  const [tab,      setTab]      = useState('all');
  const [search,   setSearch]   = useState('');
  const [debounced, setDebounced] = useState('');
  const [selId,    setSelId]    = useState(null);
  const [detail,   setDetail]   = useState(null);
  const [verSel,   setVerSel]   = useState(null);   // null = current
  const [org,      setOrg]      = useState(null);
  const [terms,    setTerms]    = useState([]);
  const [taxLabel, setTaxLabel] = useState('VAT');
  const [curMode,  setCurMode]  = useState('code');
  const [ds,       setDs]       = useState(null);
  const [error,    setError]    = useState(null);
  const [notice,   setNotice]   = useState(null);
  const [busy,     setBusy]     = useState(false);
  const [confirm,  setConfirm]  = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    api.get('/settings').then(s => { setOrg(s.organisation || null); setTaxLabel(s.invoicing?.tax_label || 'VAT'); setCurMode(s.invoicing?.currency_display || 'code'); setDs(s.doc_style || null); }).catch(() => {});
    api.get('/quotation-terms').then(t => setTerms(t.clauses || [])).catch(() => {});
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (tab !== 'all') params.set('status', tab);
    if (debounced) params.set('search', debounced);
    api.get(`/quotations?${params}`)
      .then(d => { if (!cancelled) { setRows(d.quotations || []); setError(null); } })
      .catch(e => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [api, tab, debounced, reloadKey]);

  useEffect(() => {
    if (!selId) return undefined;
    let cancelled = false;
    api.get(`/quotations/${selId}`)
      .then(d => { if (!cancelled) setDetail(d); })
      .catch(e => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [api, selId, reloadKey]);

  const refresh = () => setReloadKey(k => k + 1);
  const open = (id) => { setSelId(id); setVerSel(null); setNotice(null); };

  const run = async (fn) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const openInEditor = (q) => {
    try { sessionStorage.setItem(EDIT_KEY, q.id); } catch { /* ignore */ }
    onNavigate?.('quote-new');
  };
  const revise = (q) => run(async () => {
    await api.post(`/quotations/${q.id}/revise`);
    openInEditor(q);
  });
  const invoice = (q) => { setConfirm(false); run(async () => {
    const inv = await api.post(`/quotations/${q.id}/invoice`);
    setNotice(`Invoice ${inv.invoice_number} created from ${q.quote_number}.`);
    refresh();
  }); };
  const pdf = (q, version) => run(async () => {
    const url = await api.pdf(`/quotations/${q.quote_number}/pdf${version ? `?version=${version}` : ''}`);
    window.open(url, '_blank');
  });

  const q = detail && detail.id === selId ? detail : null;
  const snap = q && verSel != null ? q.versions.find(v => v.version === verSel) : null;
  const paper = !q ? null
    : snap ? { ...paperFrom({ ...snap.snapshot, status: 'superseded' }, terms, taxLabel, curMode), stamp: '' }
    : paperFrom(q, terms, taxLabel, curMode);
  const total = (r) => (r.total_amount != null ? r.total_amount : 0);

  return (
    <div className="im-page qt-page">
      <div className="im-page-header">
        <div>
          <h1 className="im-page-title">All quotations</h1>
          <p className="im-page-sub">{rows === null ? 'Loading…' : `${rows.length} quotation${rows.length === 1 ? '' : 's'}`}</p>
        </div>
        <div className="im-row-actions">
          {onNavigate && role !== 'sales' && <button className="im-btn-ghost" onClick={() => onNavigate('quote-terms')}>Terms &amp; conditions</button>}
          {onNavigate && <button className="im-btn-primary" onClick={() => onNavigate('quote-new')}>+ Create quotation</button>}
        </div>
      </div>

      {error && <div className="im-error" onClick={() => setError(null)}>{error} ✕</div>}
      {notice && <div className="im-error qt-ok" onClick={() => setNotice(null)}>{notice} ✕</div>}

      <div className="im-tabs">
        {TABS.map(t => (
          <button key={t} className={`im-tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      <div className="im-toolbar">
        <input className="im-search" placeholder="Search by number or customer…" value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      <div className="qt-hist">
        <section className="im-panel" style={{ padding: 0 }}>
          <div className="im-table-wrap">
            <table className="im-table qt-list">
              <thead><tr>
                <th>Quotation</th><th>Customer</th><th>Date</th><th className="num">Total</th><th>Version</th><th>Status</th>
              </tr></thead>
              <tbody>
                {rows === null && <tr><td colSpan={6}><div className="im-skeleton" style={{ height: 14, width: '60%' }} /></td></tr>}
                {rows && rows.length === 0 && <tr><td colSpan={6} className="qt-empty">No quotations yet. Create your first one.</td></tr>}
                {rows && rows.map(r => {
                  const s = shownStatus(r);
                  return (
                    <tr key={r.id} className={`qt-row ${selId === r.id ? 'sel' : ''}`} tabIndex={0}
                      onClick={() => open(r.id)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), open(r.id))}>
                      <td className="im-mono"><b>{r.quote_number}</b></td>
                      <td>{r.customers?.name}</td>
                      <td>{r.quote_date}</td>
                      <td className="num">{money(total(r))}</td>
                      <td>v{r.version}</td>
                      <td><span className={`im-status-badge ${CLS[s] || 'muted'}`}>{s}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          {!q ? <div className="im-panel im-panel-empty">Select a quotation to see its versions and preview.</div> : (
            <div className="im-panel qt-card">
              <div className="im-detail-header">
                <div>
                  <h2 className="im-detail-title">{q.quote_number}</h2>
                  <div className="im-detail-sub">{q.customers?.name}{q.author_name ? ` · by ${q.author_name}` : ''}</div>
                </div>
                <span className={`im-status-badge ${CLS[shownStatus(q)] || 'muted'}`}>{shownStatus(q)}</span>
              </div>
              <div className="im-row-actions" style={{ margin: '12px 0' }}>
                {q.status === 'draft' && <button className="im-btn-primary" disabled={busy} onClick={() => openInEditor(q)}>{q.version > 1 ? 'Continue revision' : 'Edit draft'}</button>}
                {(q.status === 'finalized' || q.status === 'accepted') && <>
                  <button className="im-btn-ghost" disabled={busy} onClick={() => revise(q)}>Revise (new version)</button>
                  <button className="im-btn-primary" disabled={busy} onClick={() => setConfirm(true)}>Create invoice</button>
                </>}
                {q.status === 'invoiced' && <span className="im-page-sub">Invoice {q.invoice?.invoice_number || ''}</span>}
                {q.status === 'invoiced' && onNavigate && <button className="im-btn-ghost" onClick={() => onNavigate('invoices')}>Go to invoices</button>}
                <button className="im-btn-ghost" disabled={busy} onClick={() => pdf(q, snap?.version)}>↓ PDF{snap ? ` (v${snap.version})` : ''}</button>
              </div>

              <div className="qt-k">Versions</div>
              <div className="qt-vers">
                <button className={`qt-ver ${verSel == null ? 'on' : ''}`} onClick={() => setVerSel(null)}>
                  <b>Version {q.version}</b>
                  <span>{q.status === 'draft' ? 'Draft (current)' : q.status === 'invoiced' ? 'Invoiced' : 'Current'}{q.author_name ? ` · ${q.author_name}` : ''}</span>
                </button>
                {q.versions.filter(v => !(v.version === q.version && q.status !== 'draft')).map(v => (
                  <button key={v.version} className={`qt-ver ${verSel === v.version ? 'on' : ''}`} onClick={() => setVerSel(v.version)}>
                    <b>Version {v.version}</b><span>{String(v.created_at).slice(0, 10)}{v.snapshot?.author_name ? ` · ${v.snapshot.author_name}` : ''} · Superseded</span>
                  </button>
                ))}
              </div>
              {(snap?.note || (verSel == null && q.revision_note)) && (
                <div className="qt-change"><b>What changed:</b> {snap ? snap.note : q.revision_note}</div>
              )}
              {snap && <div className="qt-change">This is an earlier version, kept for reference. It can't be edited.</div>}
              <QuotePaper org={org} q={paper} ds={ds} />
            </div>
          )}
        </section>
      </div>

      {confirm && q && (
        <div className="im-modal-overlay" onClick={() => setConfirm(false)}>
          <div className="im-modal" style={{ maxWidth: 460, width: '95%' }} onClick={e => e.stopPropagation()}>
            <div className="im-modal-header">
              <h2>Create invoice from {q.quote_number}?</h2>
              <button className="im-modal-close" onClick={() => setConfirm(false)}>✕</button>
            </div>
            <div className="im-modal-body">
              <p>Version {q.version} is locked as the version that was invoiced, and a draft invoice is created with the discount applied.</p>
              <p><b>Total {q.currency || baseCurrency()} {money(q.total_amount)}</b></p>
            </div>
            <div className="im-modal-footer">
              <button className="im-btn-ghost" onClick={() => setConfirm(false)}>Cancel</button>
              <button className="im-btn-primary" onClick={() => invoice(q)}>Create invoice</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
