// How quotations and invoices look (layout, what is shown, colours, font).
// Keep the defaults in step with backend/docstyle.py.
export const DOC_STYLE_DEFAULTS = {
  header_align: 'center', logo_position: 'left', title_align: 'center',
  show_logo: true, show_name: true, show_address: true, show_contact: true, show_tax_id: true,
  show_brand: true, show_closing: true, show_footer: true, show_history: false,
  accent: '#0F172A', text_color: '#000000', font: 'serif', table_header: 'filled',
};

export const withDefaults = (s) => ({ ...DOC_STYLE_DEFAULTS, ...(s || {}) });

/** White or near-black text, whichever reads better on this background colour. */
export function contrastText(hex) {
  const h = String(hex || '#000000').replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) || 0);
  return (0.299 * r + 0.587 * g + 0.114 * b) < 150 ? '#FFFFFF' : '#111111';
}

export const FONT_STACK = {
  serif: "'Times New Roman', 'Liberation Serif', Georgia, serif",
  sans: "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
};
