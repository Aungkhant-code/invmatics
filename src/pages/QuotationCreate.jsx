/**
 * pages/QuotationCreate.jsx — Create quotation (and edit / revise one)
 * Real data from /api/quotations. A draft is editable; a finalized quotation is locked until revised.
 */
import { useState, useEffect, useMemo } from 'react';
import { useApi } from '../lib/api';
import { baseCurrency, convert, effectiveRate } from '../lib/money';
import { SearchSelect, CurrencyInput } from '../components/shared/Pickers';
import SignatureField from '../components/shared/SignatureField';
import QuotePaper from '../components/shared/QuotePaper';
import {
  DISCOUNTS, stockNote, calcTotals, addDaysISO, todayISO, EDIT_KEY, historyFrom,
} from '../utils/quotes';
import './Quotations.css';

let _k = 0;
const blankLine = () => ({ key: ++_k, product_id: '', code: '', description: '', qty: '1', unit_price: '', remark: '', show_stock: true });
const blankForm = () => ({ customer_id: '', signer_id: '', terms_excluded: [], valid_days: '30', validMode: '', discMode: '0', discOther: '', vat: true, notes: '', project_name: '', currency: '', rate: '', revision_note: '', lines: [blankLine()] });
const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function QuotationCreate({ onNavigate, role }) {
  const api = useApi();
  const [customers, setCustomers] = useState([]);
  const [products,  setProducts]  = useState([]);
  const [org,       setOrg]       = useState(null);
  const [terms,     setTerms]     = useState([]);
  const [members,   setMembers]   = useState([]);
  const [me,        setMe]        = useState('');
  const [sigEdit,   setSigEdit]   = useState({});   // unsaved name/role edits, by team member id
  const [tax,       setTax]       = useState({ label: 'VAT', rate: 7 });
  const [curMode,   setCurMode]   = useState('code');
  const [ds,        setDs]        = useState(null);
  const [f,         setF]         = useState(blankForm);
  const [rec,       setRec]       = useState(null);     // the saved quotation, once it exists
  const [ready,     setReady]     = useState(false);
  const [busy,      setBusy]      = useState(false);
  const [errors,    setErrors]    = useState([]);
  const [notice,    setNotice]    = useState(null);
  const [confirm,   setConfirm]   = useState(false);
  const [pane,      setPane]      = useState('form');   // phones: form | preview

  const locked = !!rec && rec.status !== 'draft';

  const bySku = useMemo(() => {
    const m = new Map();
    products.forEach(p => { if (p.sku) m.set(p.sku.trim().toLowerCase(), p); });
    return m;
  }, [products]);
  const byId = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);

  const fromRecord = (q, prods) => {
    const pct = Number(q.discount_pct) || 0;
    const days = Math.max(1, Math.round((new Date(q.valid_until) - new Date(q.quote_date)) / 864e5));
    setRec(q);
    if (Number(q.tax_rate) > 0) setTax(t => ({ ...t, rate: Number(q.tax_rate) }));
    setF({
      customer_id: q.customer_id,
      signer_id: q.signer_id || '',
      terms_excluded: q.terms_excluded || [],
      valid_days: String(days),
      validMode: [15, 30, 45, 60].includes(days) ? '' : 'other',
      discMode: pct === 0 ? '0' : DISCOUNTS.includes(pct) ? String(pct) : 'other',
      discOther: DISCOUNTS.includes(pct) || pct === 0 ? '' : String(pct),
      vat: Number(q.tax_rate) > 0,
      notes: q.notes || '',
      project_name: q.project_name || '',
      currency: q.currency && q.currency.toUpperCase() !== baseCurrency() ? q.currency.toUpperCase() : '',
      rate: q.currency && q.currency.toUpperCase() !== baseCurrency() ? String(q.exchange_rate || '') : '',
      revision_note: q.revision_note || '',
      lines: (q.quotation_items || []).map(i => ({
        key: ++_k, product_id: i.product_id || '',
        code: i.sku || prods.find(p => p.id === i.product_id)?.sku || '',
        description: i.description, qty: String(i.qty), unit_price: String(i.unit_price),
        remark: i.remark || '', show_stock: i.show_stock !== false, brand: i.brand || '', edited: true,
      })),
    });
  };

  const reload = async (id, prods = products) => {
    const q = await api.get(`/quotations/${id}`);
    fromRecord(q, prods);
    return q;
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [c, p, s, t, sg] = await Promise.all([
          api.get('/customers'), api.get('/products'), api.get('/settings'), api.get('/quotation-terms'), api.get('/quotations/signers'),
        ]);
        if (cancelled) return;
        setCustomers(c.customers || []);
        setProducts(p.products || []);
        setOrg(s.organisation || null);
        setTerms(t.clauses || []);
        setMembers(sg.members || []);
        setMe(sg.me || '');
        setTax({ label: s.invoicing?.tax_label || 'VAT', rate: Number(s.invoicing?.default_tax_rate ?? 7) });
        setCurMode(s.invoicing?.currency_display || 'code');
        setDs(s.doc_style || null);
        let id = null;
        try { id = sessionStorage.getItem(EDIT_KEY); sessionStorage.removeItem(EDIT_KEY); } catch { /* ignore */ }
        if (id) {
          const q = await api.get(`/quotations/${id}`);
          if (!cancelled) fromRecord(q, p.products || []);
        }
      } catch (e) {
        if (!cancelled) setErrors([e.message]);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [api]);

  const set = (patch) => setF(x => ({ ...x, ...patch }));
  const setLine = (key, patch) => setF(x => ({ ...x, lines: x.lines.map(l => l.key === key ? { ...l, ...patch } : l) }));
  const addLine = () => setF(x => ({ ...x, lines: [...x.lines, blankLine()] }));
  const delLine = (key) => setF(x => {
    const lines = x.lines.filter(l => l.key !== key);
    return { ...x, lines: lines.length ? lines : [blankLine()] };
  });

  const base   = baseCurrency();
  const docCur = (f.currency || base).toUpperCase();
  const fx     = docCur === base ? 1 : effectiveRate(docCur, f.rate);   // base currency per 1 unit of the quotation currency (null = unknown)

  // a product's price in the quotation currency, at the rate in use
  const priceFor = (p, rate) => {
    const inBase = convert(p.selling_price, p.currency || base, base);
    if (inBase == null) return String(p.selling_price ?? '');
    return String(Math.round((rate ? inBase / rate : inBase) * 100) / 100);
  };

  // change the currency or rate, re-pricing items picked from the catalogue (prices typed by hand stay)
  const changeCurrency = (patch) => setF(x => {
    const n = { ...x, ...patch };
    const cur = (n.currency || base).toUpperCase();
    const rate = cur === base ? 1 : effectiveRate(cur, n.rate);
    return { ...n, lines: n.lines.map(l => {
      const p = l.product_id && !l.edited ? byId.get(l.product_id) : null;
      return p && rate ? { ...l, unit_price: priceFor(p, rate) } : l;
    }) };
  });

  const onCode = (key, value) => {
    const p = bySku.get(value.trim().toLowerCase());
    if (p) {
      setLine(key, {
        code: p.sku, product_id: p.id, description: p.name, edited: false,
        unit_price: priceFor(p, fx),
      });
    } else {
      setLine(key, { code: value, product_id: '' });
    }
  };

  const pct = f.discMode === 'other' ? Math.min(50, Math.max(0, Number(f.discOther) || 0)) : Number(f.discMode);
  const totals = calcTotals(f.lines.filter(l => l.product_id), pct, f.vat, tax.rate);
  const signerId = f.signer_id || me;
  const signer = members.find(m => m.id === signerId) || null;
  const saved = { name: signer?.sign_name || '', useTitle: !!signer?.sign_title, title: signer?.sign_title || signer?.role || '' };
  const sig = (signerId && sigEdit[signerId]) || saved;
  const sigDirty = !!(signerId && sigEdit[signerId]);
  const canEditSig = !locked && !!signer && (role !== 'sales' || signerId === me);
  const setSig = (patch) => setSigEdit(e => ({ ...e, [signerId]: { ...sig, ...patch } }));
  const shownName  = locked ? (rec?.signer_name || '') : (sig.name.trim() || signer?.name || '');
  const shownTitle = locked ? (rec?.signer_role || '') : (sig.useTitle ? sig.title.trim() : '');
  const author = rec ? { name: rec.author_name } : members.find(m => m.id === me) || null;
  const customer = customers.find(c => c.id === f.customer_id) || null;

  const printTerms = locked ? (rec?.terms || []) : terms.filter(c => !f.terms_excluded.includes(c));
  const toggleClause = (c) => setF(x => ({ ...x, terms_excluded: x.terms_excluded.includes(c) ? x.terms_excluded.filter(t => t !== c) : [...x.terms_excluded, c] }));
  const date = rec?.quote_date || todayISO();
  const preview = {
    number: rec?.quote_number, version: rec?.version || 1,
    date, validUntil: addDaysISO(date, Number(f.valid_days) || 30), customer,
    lines: f.lines.filter(l => l.code || l.description).map(l => ({
      code: l.code, description: l.description, qty: l.qty, unit_price: l.unit_price,
      stock_note: l.product_id ? stockNote(byId.get(l.product_id), l.qty) : '',
      remark: l.remark, show_stock: l.show_stock,
      brand: (l.product_id && byId.get(l.product_id)?.brand) || l.brand || '',
    })),
    discountPct: pct, vat: f.vat, taxRate: tax.rate, taxLabel: tax.label, currencyDisplay: curMode, notes: f.notes, projectName: f.project_name,
    signerName: shownName, signerRole: shownTitle,
    signerImage: signer?.signature || rec?.signer_image || '', authorName: author?.name || '',
    currency: docCur === base ? '' : docCur,
    history: historyFrom(rec?.versions, rec?.version),
    terms: printTerms,
    stamp: !rec || rec.status === 'draft' ? 'DRAFT' : rec.status === 'invoiced' ? 'INVOICED' : 'FINALIZED',
  };

  const validate = () => {
    const errs = [];
    if (!f.customer_id) errs.push('Choose a customer from the list.');
    const used = f.lines.filter(l => l.code || l.description);
    if (!used.length) errs.push('Add at least one item with a product code.');
    used.forEach(l => {
      const n = f.lines.indexOf(l) + 1;
      if (!l.product_id) errs.push(`Item ${n}: the code "${l.code || 'blank'}" doesn't match a product.`);
      else if (!(parseInt(l.qty) > 0)) errs.push(`Item ${n}: enter a quantity of 1 or more.`);
    });
    if (docCur !== base && !fx) errs.push(`Enter the exchange rate for ${docCur} (there is no live rate for it).`);
    if (f.discMode === 'other' && !(Number(f.discOther) >= 1 && Number(f.discOther) <= 50))
      errs.push('Enter an other discount between 1 and 50 percent.');
    return errs;
  };

  const payload = () => ({
    customer_id: f.customer_id,
    signer_id: signerId || null,
    terms_excluded: f.terms_excluded,
    valid_days: Number(f.valid_days) || 30,
    discount_pct: pct,
    vat: f.vat,
    notes: f.notes || null,
    project_name: (f.project_name || '').trim(),
    currency: docCur === base ? undefined : docCur,
    exchange_rate: docCur !== base && parseFloat(f.rate) > 0 ? parseFloat(f.rate) : undefined,
    revision_note: f.revision_note || null,
    items: f.lines.filter(l => l.product_id).map(l => ({
      product_id: l.product_id, description: l.description || null,
      qty: parseInt(l.qty), unit_price: parseFloat(l.unit_price) || 0,
      remark: l.remark || null, show_stock: l.show_stock,
    })),
  });

  // how the signer's name shows on documents: saved on their profile and used until they change it
  const persistSig = async () => {
    const m = await api.put(`/quotations/signers/${signerId}`, {
      sign_name: sig.name.trim() || null,
      sign_title: sig.useTitle ? (sig.title.trim() || null) : null,
    });
    setMembers(ms => ms.map(x => (x.id === m.id ? m : x)));
    setSigEdit(e => { const n = { ...e }; delete n[m.id]; return n; });
    return m;
  };

  const saveSignature = async (image) => {
    const m = await api.put(`/quotations/signers/${signerId}/signature`, { image });
    setMembers(ms => ms.map(x => (x.id === m.id ? m : x)));
  };

  const saveSig = () => run(async () => {
    const m = await persistSig();
    setNotice(`Saved. ${m.sign_name || m.name} now appears on every quotation and invoice ${m.name} signs, until you change it.`);
  });

  const save = async () => {
    if (sigDirty && canEditSig) await persistSig();
    const saved = rec ? await api.put(`/quotations/${rec.id}`, payload()) : await api.post('/quotations', payload());
    return reload(saved.id);
  };

  const run = async (fn) => {
    setBusy(true); setNotice(null);
    try { await fn(); setErrors([]); }
    catch (e) { setErrors([e.message]); }
    finally { setBusy(false); }
  };

  const saveDraft = () => {
    const errs = validate(); setErrors(errs);
    if (errs.length) return;
    run(async () => { const q = await save(); setNotice(`Draft saved as ${q.quote_number}, version ${q.version}.`); });
  };

  const finalize = () => {
    const errs = validate(); setErrors(errs);
    if (errs.length) { window.scrollTo(0, 0); return; }
    run(async () => {
      const q = await save();
      await api.post(`/quotations/${q.id}/finalize`);
      const done = await reload(q.id);
      setNotice(`${done.quote_number} version ${done.version} is finalized and locked.`);
      window.scrollTo(0, 0);
    });
  };

  const revise = () => run(async () => {
    await api.post(`/quotations/${rec.id}/revise`);
    const q = await reload(rec.id);
    setNotice(`Version ${q.version} started. The earlier version is kept in All quotations.`);
  });

  const makeInvoice = () => { setConfirm(false); run(async () => {
    const inv = await api.post(`/quotations/${rec.id}/invoice`);
    await reload(rec.id);
    setNotice(`Invoice ${inv.invoice_number} created from ${rec.quote_number}.`);
  }); };

  const downloadPDF = () => run(async () => {
    const url = await api.pdf(`/quotations/${rec.quote_number}/pdf`);
    window.open(url, '_blank');
  });

  const startNew = () => { setRec(null); setF(blankForm()); setErrors([]); setNotice(null); };

  const cOptions = customers.map(c => ({ id: c.id, label: c.name }));

  if (!ready) return <div className="im-page"><p className="im-page-sub">Loading…</p></div>;

  return (
    <div className="im-page qt-page">
      <div className="im-page-header">
        <div>
          <h1 className="im-page-title">{rec ? rec.quote_number : 'Create quotation'}</h1>
          <p className="im-page-sub">
            {rec ? `Version ${rec.version} · ${rec.status}` : 'Pick a customer, add products by code, and the quotation fills in on the right.'}
          </p>
        </div>
        <div className="im-row-actions">
          {rec && <button className="im-btn-ghost" onClick={startNew}>+ New</button>}
          {onNavigate && role !== 'sales' && <button className="im-btn-ghost" onClick={() => onNavigate('quote-terms')}>Terms &amp; conditions</button>}
          {rec && <button className="im-btn-ghost" onClick={downloadPDF} disabled={busy}>↓ PDF</button>}
          {!locked && <>
            <button className="im-btn-ghost" onClick={saveDraft} disabled={busy}>Save draft</button>
            <button className="im-btn-primary" onClick={finalize} disabled={busy}>Finalize quotation</button>
          </>}
          {locked && rec.status !== 'invoiced' && <>
            <button className="im-btn-ghost" onClick={revise} disabled={busy}>Revise (new version)</button>
            <button className="im-btn-primary" onClick={() => setConfirm(true)} disabled={busy}>Create invoice</button>
          </>}
          {rec?.status === 'invoiced' && onNavigate && <button className="im-btn-ghost" onClick={() => onNavigate('invoices')}>Go to invoices</button>}
        </div>
      </div>

      {errors.length > 0 && <div className="im-error" role="alert" onClick={() => setErrors([])}>
        {errors.map((e, i) => <div key={i}>{e}</div>)}
      </div>}
      {notice && <div className="im-error qt-ok" onClick={() => setNotice(null)}>{notice} ✕</div>}
      {locked && !notice && (
        <div className="im-error qt-info">
          {rec.status === 'invoiced'
            ? 'This quotation has been invoiced and is locked.'
            : `Version ${rec.version} is finalized and locked. Create the invoice, or revise it as version ${rec.version + 1}.`}
        </div>
      )}
      {rec && rec.status === 'draft' && rec.version > 1 && (
        <div className="im-error qt-warn">Revising {rec.quote_number}: your changes will be version {rec.version}. Earlier versions stay in All quotations.</div>
      )}

      <div className="qt-tabs">
        <button className={`im-tab ${pane === 'form' ? 'active' : ''}`} onClick={() => setPane('form')}>Form</button>
        <button className={`im-tab ${pane === 'preview' ? 'active' : ''}`} onClick={() => setPane('preview')}>Preview</button>
      </div>

      <div className={`qt-split show-${pane}`}>
        <div className="qt-form">
          <section className="im-panel qt-card">
            <h2 className="qt-h">1 · Quotation details</h2>
            <div className="im-form-grid">
              <div className="im-field"><label>Quotation no.</label><div className="qt-ro">{rec?.quote_number || 'Assigned when you save'}</div></div>
              <div className="im-field"><label>Date</label><div className="qt-ro">{date}</div></div>
              <div className="im-field">
                <label htmlFor="qt-valid">Valid for</label>
                <select id="qt-valid" value={f.validMode === 'other' ? 'other' : f.valid_days} disabled={locked}
                  onChange={e => (e.target.value === 'other' ? set({ validMode: 'other' }) : set({ validMode: '', valid_days: e.target.value }))}>
                  {[15, 30, 45, 60].map(n => <option key={n} value={n}>{n} days</option>)}
                  <option value="other">Other…</option>
                </select>
                {f.validMode === 'other' && (
                  <input type="number" min="1" max="365" step="1" aria-label="Number of days the quotation is valid" value={f.valid_days}
                    disabled={locked} placeholder="Number of days" style={{ marginTop: 6 }}
                    onChange={e => set({ valid_days: e.target.value.replace(/[^0-9]/g, '').slice(0, 3) })} />
                )}
              </div>
              <div className="im-field"><label>Valid until</label><div className="qt-ro">{preview.validUntil}</div></div>
              <div className="im-field">
                <label htmlFor="qt-cur">Currency</label>
                {locked
                  ? <div className="qt-ro">{docCur}</div>
                  : <CurrencyInput id="qt-currencies" value={f.currency} placeholder={`${base} (your default)`}
                      onChange={v => changeCurrency({ currency: v === base ? '' : v, rate: '' })} />}
              </div>
              {docCur !== base && (
                <div className="im-field">
                  <label htmlFor="qt-rate">Exchange rate</label>
                  {locked
                    ? <div className="qt-ro">1 {docCur} = {rec?.exchange_rate} {base}</div>
                    : (
                      <div className="qt-rate">
                        <span>1 {docCur} =</span>
                        <input id="qt-rate" type="number" min="0" step="any" value={f.rate}
                          placeholder={fx ? String(Math.round(fx * 1e6) / 1e6) : 'Enter rate'}
                          onChange={e => changeCurrency({ rate: e.target.value })} />
                        <span>{base}</span>
                      </div>
                    )}
                  {!locked && <small style={{ color: 'var(--text-muted)' }}>Leave blank to use today's rate. Prices from your catalogue are converted at this rate; prices you typed yourself stay as typed.</small>}
                </div>
              )}
              <div className="im-field"><label>Author</label><div className="qt-ro">{author?.name || '—'}</div></div>
              <div className="im-field">
                <label htmlFor="qt-signer">Signed by</label>
                <select id="qt-signer" value={signerId} disabled={locked} onChange={e => set({ signer_id: e.target.value })}>
                  {!signerId && <option value="">Choose a team member</option>}
                  {members.map(m => <option key={m.id} value={m.id}>{m.name}{m.role ? ` (${m.role})` : ''}{m.id === me ? ' · you' : ''}</option>)}
                </select>
              </div>
            </div>
            {signer && !locked && (
              <div className="qt-sig">
                <div className="im-field">
                  <label htmlFor="qt-signame">Name shown on quotations and invoices <span className="qt-opt">optional</span></label>
                  <input id="qt-signame" value={sig.name} placeholder={signer.name} maxLength={80} disabled={!canEditSig}
                    onChange={e => setSig({ name: e.target.value })} />
                </div>
                <label className="qt-chk">
                  <input type="checkbox" checked={sig.useTitle} disabled={!canEditSig} onChange={e => setSig({ useTitle: e.target.checked })} />
                  Add a role under the name
                </label>
                {sig.useTitle && (
                  <div className="im-field">
                    <input aria-label="Role shown under the name" value={sig.title} maxLength={60} placeholder="For example: Sales Manager"
                      disabled={!canEditSig} onChange={e => setSig({ title: e.target.value })} />
                  </div>
                )}
                <SignatureField label={`Signature for ${signer.name}`} value={signer.signature} disabled={!canEditSig} onSave={saveSignature} />
                <div className="qt-sig-row">
                  <button className="im-btn-ghost" onClick={saveSig} disabled={busy || !sigDirty || !canEditSig}>Save for {signer.name}</button>
                  <span className="qt-hint">
                    {canEditSig
                      ? 'Saved with the quotation too. It stays the same on every document they sign until it is changed here.'
                      : "Only an admin or manager can change another person's name on documents."}
                  </span>
                </div>
              </div>
            )}
          </section>

          <section className="im-panel qt-card qt-raise">
            <h2 className="qt-h">2 · Customer</h2>
            <div className="im-field">
              <label>Customer</label>
              {locked
                ? <div className="qt-ro">{customer?.name || rec?.customers?.name}</div>
                : <SearchSelect value={f.customer_id} onChange={id => set({ customer_id: id })} options={cOptions} placeholder="Type to search customers" />}
            </div>
            <div className="im-field">
              <label htmlFor="qt-project">Project name <span className="qt-opt">optional</span></label>
              {locked
                ? <div className="qt-ro">{rec?.project_name || '—'}</div>
                : <input id="qt-project" value={f.project_name} maxLength={200} placeholder="For example: Riverside Tower, Phase 2"
                    onChange={e => set({ project_name: e.target.value })} />}
              <small style={{ color: 'var(--text-muted)' }}>For customers with more than one project. Printed under the customer details.</small>
            </div>
            {customer && (
              <div className="qt-cust">
                {customer.contact_name && <div><span>Contact</span>{customer.contact_name}</div>}
                {customer.phone && <div><span>Phone</span>{customer.phone}</div>}
                {customer.email && <div><span>Email</span>{customer.email}</div>}
                {customer.tax_id && <div><span>Tax ID</span>{customer.tax_id}</div>}
                {customer.address && <div className="wide"><span>Address</span>{customer.address}</div>}
              </div>
            )}
          </section>

          <section className="im-panel qt-card">
            <h2 className="qt-h">3 · Items</h2>
            <div className="im-table-wrap">
              <table className="im-table qt-items">
                <thead><tr>
                  <th>S/N</th><th>Product code</th><th>Description</th>
                  <th className="num">Qty</th><th className="num">Unit price</th><th className="num">Amount</th>
                  <th>Remark</th><th />
                </tr></thead>
                <tbody>
                  {f.lines.map((l, i) => (
                    <tr key={l.key}>
                      <td className="qt-sn">{i + 1}</td>
                      <td><input className="qt-cell qt-mono" list="qt-codes" value={l.code} disabled={locked} placeholder="Code"
                        aria-label={`Product code, item ${i + 1}`} onChange={e => onCode(l.key, e.target.value)} /></td>
                      <td><input className="qt-cell" value={l.description} disabled={locked} placeholder="Fills in from the code"
                        aria-label={`Description, item ${i + 1}`} onChange={e => setLine(l.key, { description: e.target.value })} /></td>
                      <td className="num"><input className="qt-cell num" type="number" min="1" step="1" value={l.qty} disabled={locked}
                        aria-label={`Quantity, item ${i + 1}`} onChange={e => setLine(l.key, { qty: e.target.value })} /></td>
                      <td className="num"><input className="qt-cell num" type="number" min="0" step="0.01" value={l.unit_price} disabled={locked}
                        aria-label={`Unit price, item ${i + 1}`} onChange={e => setLine(l.key, { unit_price: e.target.value, edited: true })} /></td>
                      <td className="num qt-amt">{money((Number(l.qty) || 0) * (Number(l.unit_price) || 0))}</td>
                      <td className="qt-remark">
                        <input className="qt-cell" value={l.remark} disabled={locked} placeholder="Add a remark"
                          aria-label={`Remark, item ${i + 1}`} onChange={e => setLine(l.key, { remark: e.target.value })} />
                        <label className="qt-chk">
                          <input type="checkbox" checked={l.show_stock} disabled={locked}
                            onChange={e => setLine(l.key, { show_stock: e.target.checked })} /> Show stock level
                        </label>
                        {l.show_stock && l.product_id && <div className="qt-stock">{stockNote(byId.get(l.product_id), l.qty)}</div>}
                      </td>
                      <td>{!locked && <button className="qt-x" onClick={() => delLine(l.key)} aria-label={`Remove item ${i + 1}`}>×</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <datalist id="qt-codes">
              {products.filter(p => p.sku).map(p => <option key={p.id} value={p.sku}>{p.name}</option>)}
            </datalist>
            {!locked && <button className="im-btn-ghost qt-add" onClick={addLine}>+ Add item</button>}
          </section>

          <section className="im-panel qt-card">
            <h2 className="qt-h">4 · Discount and total</h2>
            <div className="im-form-grid">
              <div className="im-field">
                <label htmlFor="qt-disc">Discount</label>
                <div className="qt-inline">
                  <select id="qt-disc" value={f.discMode} disabled={locked} onChange={e => set({ discMode: e.target.value })}>
                    <option value="0">No discount</option>
                    {DISCOUNTS.map(d => <option key={d} value={d}>{d}%</option>)}
                    <option value="other">Other…</option>
                  </select>
                  {f.discMode === 'other' && (
                    <input type="number" min="1" max="50" step="1" value={f.discOther} disabled={locked}
                      placeholder="1 to 50 %" aria-label="Other discount percent" style={{ width: 110 }}
                      onChange={e => set({ discOther: e.target.value })} />
                  )}
                </div>
              </div>
              <div className="im-field">
                <label>Tax</label>
                <label className="qt-chk" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={f.vat} disabled={locked} onChange={e => set({ vat: e.target.checked })} /> Add {tax.label} {tax.rate}%
                </label>
              </div>
              <div className="im-field span-2">
                <label htmlFor="qt-notes">Remarks on the quotation</label>
                <textarea id="qt-notes" rows={2} value={f.notes} disabled={locked} onChange={e => set({ notes: e.target.value })} />
              </div>
              {!locked && rec && rec.version > 1 && (
                <div className="im-field span-2">
                  <label htmlFor="qt-note">What changed in version {rec.version}?</label>
                  <input id="qt-note" value={f.revision_note} placeholder="For example: lowered the discount to 10%"
                    onChange={e => set({ revision_note: e.target.value })} />
                </div>
              )}
            </div>
            <div className="qt-totals">
              <div><span>Subtotal</span><b>{money(totals.gross)}</b></div>
              {pct > 0 && <div><span>Discount ({pct}%)</span><b>−{money(totals.disc)}</b></div>}
              {f.vat && <div><span>{tax.label} {tax.rate}%</span><b>{money(totals.tax)}</b></div>}
              <div className="g"><span>Grand total ({docCur})</span><span>{money(totals.total)}</span></div>
            </div>
          </section>

          <section className="im-panel qt-card">
            <h2 className="qt-h">5 · Terms and conditions</h2>
            {locked ? (
              <>
                <p className="qt-hint" style={{ marginTop: 0 }}>These terms were fixed when this version was finalized. Revise the quotation to pick up changes or choose different ones.</p>
                <ol className="qt-terms-list">{printTerms.map((c, i) => <li key={i}>{c}</li>)}</ol>
              </>
            ) : terms.length === 0 ? (
              <p className="qt-hint" style={{ margin: 0 }}>
                No terms and conditions yet.{onNavigate && role !== 'sales' && <> <button className="qt-link" onClick={() => onNavigate('quote-terms')}>Add some</button>.</>}
              </p>
            ) : (
              <>
                <div className="qt-sig-row">
                  <span className="qt-hint">{printTerms.length} of {terms.length} included on this quotation</span>
                  <button className="im-btn-ghost" onClick={() => set({ terms_excluded: [] })} disabled={printTerms.length === terms.length}>Select all</button>
                  <button className="im-btn-ghost" onClick={() => set({ terms_excluded: [...terms] })} disabled={printTerms.length === 0}>Select none</button>
                  {onNavigate && role !== 'sales' && <button className="qt-link" onClick={() => onNavigate('quote-terms')}>Edit terms &amp; conditions</button>}
                </div>
                <div className="qt-clauses">
                  {terms.map((c, i) => (
                    <label className="qt-chk qt-clause-opt" key={i}>
                      <input type="checkbox" checked={!f.terms_excluded.includes(c)} onChange={() => toggleClause(c)} />
                      <span>{c}</span>
                    </label>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>

        <aside className="qt-preview">
          <div className="qt-preview-head"><h2 className="qt-h" style={{ margin: 0 }}>Preview</h2></div>
          <QuotePaper org={org} q={preview} ds={ds} />
        </aside>
      </div>

      {confirm && (
        <div className="im-modal-overlay" onClick={() => setConfirm(false)}>
          <div className="im-modal" style={{ maxWidth: 460, width: '95%' }} onClick={e => e.stopPropagation()}>
            <div className="im-modal-header">
              <h2>Create invoice from {rec.quote_number}?</h2>
              <button className="im-modal-close" onClick={() => setConfirm(false)}>✕</button>
            </div>
            <div className="im-modal-body">
              <p>Version {rec.version} is locked as the version that was invoiced, and a draft invoice for {customer?.name || 'this customer'} is created
                with the discount applied.</p>
              <p><b>Total {docCur} {money(totals.total)}</b></p>
            </div>
            <div className="im-modal-footer">
              <button className="im-btn-ghost" onClick={() => setConfirm(false)}>Cancel</button>
              <button className="im-btn-primary" onClick={makeInvoice}>Create invoice</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
