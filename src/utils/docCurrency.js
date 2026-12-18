// Currency text for documents: the code ("USD 1,250.00") or the symbol ("$1,250.00").
// Keep in step with backend/currency.py.
const SYMBOLS = {
  USD: '$', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', INR: '₹', KRW: '₩',
  THB: '฿', VND: '₫', PHP: '₱', IDR: 'Rp', MYR: 'RM', SGD: 'S$', MMK: 'K',
  KHR: '៛', LAK: '₭', NZD: 'NZ$', AUD: 'A$', CAD: 'C$', HKD: 'HK$', TWD: 'NT$',
  CHF: 'CHF', AED: 'AED', BDT: '৳', LKR: 'Rs', NPR: 'Rs', PKR: 'Rs',
};

/** Text to put before an amount. Symbol mode falls back to the code when there is no known symbol. */
export function currencyPrefix(code, mode = 'code') {
  const c = (code || '').trim().toUpperCase();
  if (!c) return '';
  if (mode === 'symbol' && SYMBOLS[c]) {
    const s = SYMBOLS[c];
    return /^[A-Za-z]+$/.test(s) ? `${s} ` : s;   // "$1,250.00" but "RM 1,250.00"
  }
  return `${c} `;
}
