import { useState, useEffect } from 'react';
import { useApi } from './api';

// The organisation's name for its sales tax (VAT, GST, Commercial tax…). Cached for the session.
let cached = null;
export const rememberTaxLabel = (label) => { cached = (label || '').trim() || 'VAT'; };

export function useTaxLabel() {
  const api = useApi();
  const [label, setLabel] = useState(cached || 'VAT');
  useEffect(() => {
    let cancelled = false;
    api.get('/settings').then(d => {
      rememberTaxLabel(d.invoicing?.tax_label);
      if (!cancelled) setLabel(cached);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [api]);
  return label;
}
