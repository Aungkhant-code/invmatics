/**
 * pages/DocumentDesign.jsx — how quotations and invoices look.
 * Layout of the heading, what to show, colours and font, with a live preview.
 */
import { useState, useEffect, useMemo } from 'react';
import { useApi } from '../lib/api';
import QuotePaper from '../components/shared/QuotePaper';
import { DOC_STYLE_DEFAULTS, withDefaults } from '../utils/docStyle';
import './Quotations.css';

const SWATCHES = ['#0F172A', '#000000', '#047857', '#1D4ED8', '#6D28D9', '#B91C1C', '#B45309'];
const ALIGN = [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']];
const LOGO_POS = [['left', 'Left'], ['top', 'Above name'], ['right', 'Right']];
const SHOW = [
  ['show_logo', 'Logo'], ['show_name', 'Company name'], ['show_address', 'Addresses'],
  ['show_contact', 'Phone and email'], ['show_tax_id', 'Tax ID'], ['show_brand', 'Brand after product name'],
  ['show_history', 'Revision history (on quotations that have been revised)'],
  ['show_closing', 'Closing lines ("If you require any clarification…")'], ['show_footer', 'Footer ("Thank you for your business")'],
];
const HEX = /^#[0-9a-fA-F]{6}$/;

const sample = (ds) => ({
  number: 'QUO-0001', version: 1, date: new Date().toISOString().slice(0, 10),
  validUntil: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
  customer: { name: 'Sample Customer Co., Ltd', contact_name: 'Ko Aung', phone: '09 123 456 789', email: 'aung@example.com', address: '12 Example Road, Yangon', tax_id: '' },
  lines: [
    { code: 'MH600', description: 'Light Duty Manhole Cover 600mm', brand: 'Knack', qty: 4, unit_price: 350, stock_note: 'In stock', show_stock: true, remark: '' },
    { code: 'MH900', description: 'Medium Duty Manhole Cover 900mm', brand: 'Knack', qty: 1, unit_price: 780, stock_note: '1 available', show_stock: true, remark: '' },
  ],
  discountPct: 10, vat: true, taxRate: 5, taxLabel: 'Tax', currencyDisplay: 'code',
  signerName: 'Your Name', signerRole: 'Sales Manager', signerImage: '', authorName: '', projectName: '',
  notes: 'Customer is responsible for bank transfer charges.',
  terms: ['This quotation is valid until the date shown above.', 'Payment is due within the agreed payment terms.'],
  stamp: ds ? 'DRAFT' : '',
  history: [
    { version: 1, date: new Date(Date.now() - 7 * 864e5).toISOString(), author: 'Your Name', note: 'First version' },
    { version: 2, date: new Date().toISOString(), author: 'Your Name', note: 'Prices updated' },
  ],
});

function Seg({ value, options, onChange, label }) {
  return (
    <div className="dd-seg" role="group" aria-label={label}>
      {options.map(([v, t]) => (
        <button key={v} type="button" className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onChange(v)}>{t}</button>
      ))}
    </div>
  );
}

function ColourField({ label, value, onChange }) {
  const [typed, setTyped] = useState(null);      // what is being typed, until it is a valid colour
  return (
    <div className="im-field">
      <label>{label}</label>
      <div className="dd-colour">
        <input type="color" aria-label={`${label} picker`} value={HEX.test(value) ? value : '#000000'}
          onChange={e => { setTyped(null); onChange(e.target.value.toUpperCase()); }} />
        <input value={typed ?? value} maxLength={7} aria-label={`${label} hex code`}
          onChange={e => { setTyped(e.target.value); if (HEX.test(e.target.value)) onChange(e.target.value.toUpperCase()); }}
          onBlur={() => setTyped(null)} />
      </div>
      <div className="dd-swatches">
        {SWATCHES.map(c => <button key={c} type="button" aria-label={`Use ${c}`} title={c} style={{ background: c }} className={value === c ? 'on' : ''} onClick={() => { setTyped(null); onChange(c); }} />)}
      </div>
    </div>
  );
}

export default function DocumentDesign() {
  const api = useApi();
  const [org, setOrg]       = useState(null);
  const [saved, setSaved]   = useState(null);
  const [draft, setDraft]   = useState(DOC_STYLE_DEFAULTS);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy]     = useState(false);
  const [error, setError]   = useState(null);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    let off = false;
    api.get('/settings').then(s => {
      if (off) return;
      const d = withDefaults(s.doc_style);
      setOrg(s.organisation || null); setSaved(d); setDraft(d); setCanEdit(!!s.can_edit);
    }).catch(e => !off && setError(e.message));
    return () => { off = true; };
  }, [api]);

  const set = (patch) => { setNotice(null); setDraft(d => ({ ...d, ...patch })); };
  const dirty = saved && JSON.stringify(saved) !== JSON.stringify(draft);
  const preview = useMemo(() => sample(true), []);

  const save = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const r = await api.put('/settings/document-design', draft);
      const d = withDefaults(r.doc_style);
      setSaved(d); setDraft(d);
      setNotice('Saved. New quotations and invoices use this design.');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="im-page">
      <div className="im-page-header">
        <div>
          <h1 className="im-page-title">Document design</h1>
          <p className="im-page-sub">How your quotations and invoices look. Changes apply to both, including documents you create later from older quotations.</p>
        </div>
      </div>

      {error && <div className="im-error" onClick={() => setError(null)}>{error} ✕</div>}
      {notice && <div className="im-error qt-ok" onClick={() => setNotice(null)}>{notice} ✕</div>}
      {!canEdit && saved && <div className="im-error">Only an admin can change the document design.</div>}

      <div className="dd-wrap">
        <div className="dd-controls">
          <section className="im-panel qt-card">
            <h2 className="qt-h">Heading</h2>
            <div className="im-field"><label>Company details alignment</label>
              <Seg label="Company details alignment" value={draft.header_align} options={ALIGN} onChange={v => set({ header_align: v })} /></div>
            <div className="im-field"><label>Logo position</label>
              <Seg label="Logo position" value={draft.logo_position} options={LOGO_POS} onChange={v => set({ logo_position: v })} /></div>
            <div className="im-field"><label>Title ("Quotation" / "Invoice") alignment</label>
              <Seg label="Title alignment" value={draft.title_align} options={ALIGN} onChange={v => set({ title_align: v })} /></div>
          </section>

          <section className="im-panel qt-card">
            <h2 className="qt-h">Show or hide</h2>
            {SHOW.map(([k, t]) => (
              <label className="qt-chk dd-chk" key={k}>
                <input type="checkbox" checked={!!draft[k]} onChange={e => set({ [k]: e.target.checked })} />
                {t}
              </label>
            ))}
          </section>

          <section className="im-panel qt-card">
            <h2 className="qt-h">Colours and font</h2>
            <ColourField label="Accent colour (table heading and lines)" value={draft.accent} onChange={v => set({ accent: v })} />
            <ColourField label="Text colour" value={draft.text_color} onChange={v => set({ text_color: v })} />
            <div className="im-field"><label>Font</label>
              <Seg label="Font" value={draft.font} options={[['serif', 'Serif (Times)'], ['sans', 'Sans-serif (Arial)']]} onChange={v => set({ font: v })} /></div>
            <div className="im-field"><label>Table heading</label>
              <Seg label="Table heading style" value={draft.table_header} options={[['filled', 'Filled colour'], ['light', 'Light, underlined']]} onChange={v => set({ table_header: v })} /></div>
          </section>

          <div className="qt-sig-row">
            <button className="im-btn-primary" onClick={save} disabled={busy || !dirty || !canEdit}>{busy ? 'Saving…' : 'Save design'}</button>
            <button className="im-btn-ghost" onClick={() => set({ ...DOC_STYLE_DEFAULTS })} disabled={busy || !canEdit}>Reset to standard</button>
          </div>
        </div>

        <div className="dd-preview">
          <QuotePaper org={org} q={preview} ds={draft} />
          <p className="qt-hint">Preview with sample items. Invoices use the same design.</p>
        </div>
      </div>
    </div>
  );
}
