// The quotation as a printed page (A4 width), scaled to fit its container.
// Always drawn light, like paper, whatever the app theme is.
import { useRef, useState, useEffect } from 'react';
import { baseCurrency } from '../../lib/money';
import { calcTotals } from '../../utils/quotes';
import { currencyPrefix } from '../../utils/docCurrency';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso) => {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
const initials = (name) => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

export default function QuotePaper({ org, q }) {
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
  const cur = baseCurrency();
  const t = calcTotals(q.lines, q.discountPct, q.vat, q.taxRate);
  const taxName = q.taxLabel || 'VAT';
  const cp = currencyPrefix(cur, q.currencyDisplay);
  const mny = (n) => `${cp}${money(n)}`;
  const rows = q.lines.filter(l => l.code || l.description);

  return (
    <div className="qp-fit" ref={boxRef} style={{ height: fit.height || undefined }}>
      <div className="qp-paper" ref={paperRef} style={{ transform: `scale(${fit.scale})` }}>
        <div className="qp-top">
          <div className="qp-co">
            {o.logo_url
              ? <img className="qp-logo-img" src={o.logo_url} alt="" />
              : <div className="qp-logo">{initials(o.name)}</div>}
            <div>
              <h3>{o.name || 'Your company'}</h3>
              <p>
                {o.address && <>{o.address}<br /></>}
                {[o.phone && `Tel ${o.phone}`, o.email].filter(Boolean).join(' · ')}
                {o.tax_id && <><br />Tax ID {o.tax_id}</>}
              </p>
            </div>
          </div>
          <div className="qp-title">
            <h3>QUOTATION</h3>
            <dl>
              <dt>No.</dt><dd>{q.number || 'Assigned on save'}</dd>
              <dt>Version</dt><dd>{q.version || 1}</dd>
              <dt>Date</dt><dd>{day(q.date)}</dd>
              <dt>Valid until</dt><dd>{day(q.validUntil)}</dd>
            </dl>
            {q.stamp && <span className={`qp-stamp ${q.stamp.toLowerCase()}`}>{q.stamp}</span>}
          </div>
        </div>

        <div className="qp-party">
          <div>
            <div className="qp-k">Quotation for</div>
            {c ? (
              <>
                <b>{c.name}</b>
                <p>
                  {c.contact_name && <>Attn: {c.contact_name}<br /></>}
                  {c.address && <>{c.address}<br /></>}
                  {[c.phone && `Tel ${c.phone}`, c.email].filter(Boolean).join(' · ')}
                  {c.tax_id && <><br />Tax ID {c.tax_id}</>}
                </p>
              </>
            ) : <p className="qp-faint">Choose a customer to fill in these details.</p>}
          </div>
          <div>
            <div className="qp-k">Details</div>
            <p>{q.authorName && <>Prepared by {q.authorName}<br /></>}Currency: {cur}<br />Prices exclude shipping</p>
          </div>
        </div>

        <table className="qp-tbl">
          <thead>
            <tr>
              <th className="c" style={{ width: 30 }}>No.</th>
              <th style={{ width: 78 }}>Code</th>
              <th>Description</th>
              <th className="r" style={{ width: 40 }}>Qty</th>
              <th className="r" style={{ width: 92 }}>Unit price</th>
              <th className="r" style={{ width: 100 }}>Amount</th>
              <th style={{ width: 118 }}>Remark</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td className="empty" colSpan={7}>No items yet</td></tr>}
            {rows.map((l, i) => (
              <tr key={i}>
                <td className="c">{i + 1}</td>
                <td className="mono">{l.code}</td>
                <td>{l.description}</td>
                <td className="r">{Number(l.qty) || 0}</td>
                <td className="r nw">{mny(l.unit_price)}</td>
                <td className="r nw">{mny((Number(l.qty) || 0) * (Number(l.unit_price) || 0))}</td>
                <td>
                  {l.show_stock !== false && l.stock_note && <div>{l.stock_note}</div>}
                  {l.remark && <div>{l.remark}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="qp-sum">
          <div>{q.notes && <><div className="qp-k">Remarks</div><p className="qp-note">{q.notes}</p></>}</div>
          <div className="qp-t">
            <div><span>Subtotal</span><span>{mny(t.gross)}</span></div>
            {q.discountPct > 0 && <>
              <div><span>Discount ({q.discountPct}%)</span><span>−{mny(t.disc)}</span></div>
              <div><span>After discount</span><span>{mny(t.after)}</span></div>
            </>}
            {q.vat && <div><span>{taxName} {q.taxRate}%</span><span>{mny(t.tax)}</span></div>}
            <div className="g"><span>Grand total</span><span>{mny(t.total)}</span></div>
          </div>
        </div>

        {q.terms?.length > 0 && (
          <div className="qp-box">
            <div className="qp-k">Terms and conditions</div>
            <ol>{q.terms.map((x, i) => <li key={i}>{x}</li>)}</ol>
          </div>
        )}

        <div className="qp-sign">
          <div>
            <b>{q.signerName || o.name || ''}</b>
            {q.signerRole && <span>{q.signerRole}</span>}
            <span>{o.name || ''}</span>
          </div>
          <div><b>&nbsp;</b>Customer acceptance (name, signature, date)</div>
        </div>
        <div className="qp-foot">{o.name} · Thank you for your business</div>
      </div>
    </div>
  );
}
