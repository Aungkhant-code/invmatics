// Shared quotation maths and wording (the API computes the same things; this is for the live form).

export const DISCOUNTS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
export const VAT_RATE = 7;

export function availableOf(product) {
  const sl = Array.isArray(product?.stock_levels) ? product.stock_levels[0] : product?.stock_levels;
  return Math.max(0, (sl?.qty_on_hand || 0) - (sl?.qty_reserved || 0));
}

/** "In stock" / "N available" / "Out of stock". The number only shows when the order is bigger than stock. */
export function stockNote(product, qty) {
  if (!product) return '';
  const a = availableOf(product);
  if (a <= 0) return 'Out of stock';
  return Number(qty) > a ? `${a} available` : 'In stock';
}

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export function calcTotals(lines, discountPct, vat, rate = VAT_RATE) {
  const gross = r2(lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_price) || 0), 0));
  const disc  = r2(gross * (Number(discountPct) || 0) / 100);
  const after = r2(gross - disc);
  const tax   = vat ? r2(after * (Number(rate) || 0) / 100) : 0;
  return { gross, disc, after, tax, total: r2(after + tax) };
}

export const addDaysISO = (iso, n) => {
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const EDIT_KEY = 'im_quote_edit';   // set by the list page to open a quotation in the editor

/** Turn an API quotation (or a version snapshot) into what <QuotePaper> draws. */
export function paperFrom(rec, terms, taxLabel = 'VAT', currencyDisplay = 'code') {
  if (!rec) return null;
  const items = rec.quotation_items || rec.items || [];
  const status = rec.status;
  return {
    number:      rec.quote_number,
    version:     rec.version,
    date:        rec.quote_date,
    validUntil:  rec.valid_until,
    customer:    rec.customers || rec.customer || null,
    lines: items.map(i => ({
      code: i.sku, description: i.description, qty: i.qty, unit_price: i.unit_price,
      brand: i.brand || '', stock_note: (i.stock_note || '').replace(/^Low stock: /, ''), remark: i.remark, show_stock: i.show_stock !== false,
    })),
    discountPct: Number(rec.discount_pct) || 0,
    vat:         Number(rec.tax_rate) > 0,
    taxRate:     Number(rec.tax_rate) || 0,
    taxLabel,
    currencyDisplay,
    signerName:  rec.signer_name || '',
    signerRole:  rec.signer_role || '',
    signerImage: status === 'draft' ? '' : (rec.signer_image || ''),
    authorName:  rec.author_name || '',
    projectName: rec.project_name || '',
    currency:    rec.currency || '',
    history:     historyFrom(rec.versions, rec.version),
    notes:       rec.notes,
    terms:       rec.terms || (terms || []).filter(c => !(rec.terms_excluded || []).includes(c)),
    stamp:       status === 'draft' ? 'DRAFT' : status === 'invoiced' ? 'INVOICED' : status === 'finalized' ? 'FINALIZED' : '',
  };
}

/** Revision history rows for the paper: versions up to `version`, oldest first (empty if never revised). */
export function historyFrom(versions, version) {
  const rows = (versions || [])
    .filter(v => v.version <= (version || 1))
    .sort((a, b) => a.version - b.version)
    .map(v => ({ version: v.version, date: v.created_at, author: v.snapshot?.author_name || '', note: v.note || (v.version === 1 ? 'First version' : '') }));
  return rows.length > 1 ? rows : [];
}
