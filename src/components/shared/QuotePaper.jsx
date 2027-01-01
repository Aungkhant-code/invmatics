// The quotation as a printed page (A4 width), scaled to fit its container.
// Always drawn light, like paper, whatever the app theme is.
import { useRef, useState, useEffect } from 'react';
import { baseCurrency } from '../../lib/money';
import { calcTotals } from '../../utils/quotes';
import { currencyPrefix } from '../../utils/docCurrency';
import { withDefaults, contrastText, FONT_STACK } from '../../utils/docStyle';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso) => {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export default function QuotePaper({ org, q, ds: dsProp }) {
  const boxRef = useRef(null);
  const paperRef = useRef(null);
  const [fit, setFit] = useState({ scale: 1, height: 0 });

  useEffect(() => {
    const measure = () => {
      const box = boxRef.current, paper = paperRef.current;
      if (!box || !paper) return;
      const scale = Math.min(1, box.clientWidth / 794);
      const height = Math.ceil(paper.offsetHeight * scale);
      setFit(f => (f.scale === scale && f.height === height ? f : { scale, height }));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro && boxRef.current) ro.observe(boxRef.current);
    return () => ro && ro.disconnect();
  });

  if (!q) return null;
  const o = org || {};
  const c = q.customer;
  const cur = (q.currency || baseCurrency()).toUpperCase();
  const t = calcTotals(q.lines, q.discountPct, q.vat, q.taxRate);
  const taxName = q.taxLabel || 'VAT';
  const cp = currencyPrefix(cur, q.currencyDisplay);
  const mny = (n) => `${cp}${money(n)}`;
  const rows = q.lines.filter(l => l.code || l.description);

  const addrs = [o.address, ...String(o.extra_addresses || '').split('\n')].map(s => (s || '').trim()).filter(Boolean);
  const span = 4;
  const cols = 7;
  const ds = withDefaults(dsProp);
  const logoOn = ds.show_logo && o.logo_url;
  const light = ds.table_header === 'light';
  const paperVars = {
    '--qa': ds.accent, '--qh': light ? ds.accent : contrastText(ds.accent), '--qt': ds.text_color,
    fontFamily: FONT_STACK[ds.font] || FONT_STACK.serif,
  };
  const text = (
    <td className="qc-addr" style={{ textAlign: ds.header_align }}>
      {logoOn && ds.logo_position === 'top' && <div style={{ textAlign: ds.header_align }}><img className="qc-toplogo" src={o.logo_url} alt="" /></div>}
      {ds.show_name && <div className="qc-name">{o.name || 'Your company'}</div>}
      {ds.show_address && addrs.map((a, k) => <div key={k}>{a}</div>)}
      {ds.show_contact && (o.phone || o.email) && <div className="qc-b">{[o.phone && `Contact No. ${o.phone}`, o.email].filter(Boolean).join('  |  ')}</div>}
      {ds.show_tax_id && o.tax_id && <div>Tax ID : {o.tax_id}</div>}
    </td>
  );
  const logoCell = (side) => <td className="qc-logo" style={{ textAlign: side }}>{logoOn && <img src={o.logo_url} alt="" />}</td>;
  const spacer = ds.header_align === 'center' ? <td className="qc-logo" /> : null;

  return (
    <div className="qp-fit" ref={boxRef} style={{ height: fit.height || undefined }}>
      <div className="qp-paper qc" ref={paperRef} style={{ transform: `scale(${fit.scale})`, ...paperVars }}>
        <table className="qc-head"><tbody><tr>
          {logoOn && ds.logo_position === 'top' ? text
            : logoOn && ds.logo_position === 'right' ? <>{spacer}{text}{logoCell('right')}</>
            : logoOn ? <>{logoCell('left')}{text}{spacer}</>
            : text}
        </tr></tbody></table>

        <div className="qc-titlebar" style={{ textAlign: ds.title_align }}>
          <div className="qc-title">Quotation</div>
          {q.stamp && <span className="qc-stamp" style={ds.title_align === 'right' ? { left: 0, right: 'auto' } : undefined}>{q.stamp}</span>}
        </div>

        <table className="qc-info"><tbody>
          <tr><td className="k">Attention</td><td>: {c ? (c.contact_name || c.name) : ''}</td><td className="sp" /><td className="r">Ref. No.</td><td>: {q.number || 'Assigned on save'}</td></tr>
          <tr><td className="k">Company</td><td>: {c?.name || ''}</td><td /><td className="r">Date</td><td>: {day(q.date)}</td></tr>
          <tr><td className="k">Contact No.</td><td>: {c ? ([c.phone, c.email].filter(Boolean).join('  |  ') || '-') : ''}</td><td /><td className="r">Valid until</td><td>: {day(q.validUntil)}</td></tr>
          <tr><td className="k">Address</td><td>: {c ? (c.address || '-') : ''}</td><td /><td className="r">Currency</td><td>: {cur}</td></tr>
          {q.projectName && <tr><td className="k">Project</td><td>: {q.projectName}</td><td /><td className="r" /><td /></tr>}
          {(c?.tax_id || (q.version || 1) > 1) && (
            <tr><td className="k">{c?.tax_id ? 'Tax ID' : ''}</td><td>{c?.tax_id ? `: ${c.tax_id}` : ''}</td><td /><td className="r">{(q.version || 1) > 1 ? 'Version' : ''}</td><td>{(q.version || 1) > 1 ? `: ${q.version}` : ''}</td></tr>
          )}
        </tbody></table>
        {!c && <p className="qp-faint" style={{ margin: '0 0 8px' }}>Choose a customer to fill in these details.</p>}

        <table className={`qc-table${light ? ' light' : ''}`}>
          <thead>
            <tr>
              <th style={{ width: 28 }}>No.</th>
              <th style={{ width: 80 }}>Code</th>
              <th>Description</th>
              <th style={{ width: 36 }}>Qty</th>
              <th style={{ width: 94 }}>Unit Price<br />({cur})</th>
              <th style={{ width: 98 }}>Total Price<br />({cur})</th>
              <th style={{ width: 84 }}>Remark</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td className="empty" colSpan={cols}>No items yet</td></tr>}
            {rows.map((l, i) => (
              <tr key={i}>
                <td className="c">{i + 1}</td>
                <td className="c">{l.code}</td>
                <td>{l.description}{ds.show_brand && l.brand ? ` (${l.brand})` : ''}</td>
                <td className="c">{Number(l.qty) || 0}</td>
                <td className="n">{mny(l.unit_price)}</td>
                <td className="n">{mny((Number(l.qty) || 0) * (Number(l.unit_price) || 0))}</td>
                <td className="sm">
                  {l.show_stock !== false && l.stock_note && <div>{l.stock_note}</div>}
                  {l.remark && <div>{l.remark}</div>}
                </td>
              </tr>
            ))}
            <tr className="sum"><td /><td colSpan={span}>Total Amount ({cur})</td><td className="n">{mny(t.gross)}</td><td /></tr>
            {q.discountPct > 0 && <>
              <tr className="sum"><td /><td colSpan={span}>Discount ({q.discountPct}%)</td><td className="n">−{mny(t.disc)}</td><td /></tr>
              <tr className="sum"><td /><td colSpan={span}>After Discount</td><td className="n">{mny(t.after)}</td><td /></tr>
            </>}
            {q.vat && <tr className="sum"><td /><td colSpan={span}>{taxName} ({q.taxRate}%)</td><td className="n">{mny(t.tax)}</td><td /></tr>}
            <tr className="sum grand"><td /><td colSpan={span}>Grand Total Amount ({cur})</td><td className="n">{mny(t.total)}</td><td /></tr>
          </tbody>
        </table>

        {q.terms?.length > 0 && (
          <>
            <div className="qc-bar">Terms and Condition:</div>
            <ol className="qc-terms">{q.terms.map((x, i) => <li key={i}>{x}</li>)}</ol>
          </>
        )}
        {ds.show_history && q.history?.length > 1 && (
          <>
            <div className="qc-bar">Revision history:</div>
            <table className="qc-hist">
              <thead><tr><th>Version</th><th>Date</th><th>By</th><th>Change</th></tr></thead>
              <tbody>{q.history.map(r => <tr key={r.version}><td>{r.version}</td><td>{day(r.date)}</td><td>{r.author}</td><td>{r.note}</td></tr>)}</tbody>
            </table>
          </>
        )}
        {q.notes && <div className="qc-note">*** {q.notes}</div>}

        {ds.show_closing && <div className="qc-closing">
          If you require any clarification on our offer above please do not hesitate to contact us.<br />
          In the mean time, we thank you for opportunity to work with you and look forward to receiving your order soon.
        </div>}

        <div className="qc-sign">
          <div>
            <div className="qc-top">Yours faithfully,</div>
            <div className="qc-sigspace">{q.signerImage && <img src={q.signerImage} alt="" />}</div>
            {q.signerName && <div>{q.signerName}</div>}
            {q.signerRole && <div>{q.signerRole}</div>}
            <div>{o.name || ''}</div>
          </div>
          <div className="qc-accept">
            <div className="qc-top">Accepted and confirmed by on behalf of<br />{c?.name || ''}</div>
            <div className="qc-sigspace" />
            <div className="qc-cap">Signature / Company Stamp / Date</div>
          </div>
        </div>
        {ds.show_footer && <div className="qc-foot">{o.name} · Thank you for your business</div>}
      </div>
    </div>
  );
}
