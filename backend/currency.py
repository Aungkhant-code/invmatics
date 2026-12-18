"""Currency text for documents: the code ("USD 1,250.00") or the symbol ("$1,250.00")."""

SYMBOLS = {
    "USD": "$", "EUR": "€", "GBP": "£", "JPY": "¥", "CNY": "¥", "INR": "₹", "KRW": "₩",
    "THB": "฿", "VND": "₫", "PHP": "₱", "IDR": "Rp", "MYR": "RM", "SGD": "S$", "MMK": "K",
    "KHR": "៛", "LAK": "₭", "NZD": "NZ$", "AUD": "A$", "CAD": "C$", "HKD": "HK$", "TWD": "NT$",
    "CHF": "CHF", "AED": "AED", "BDT": "৳", "LKR": "Rs", "NPR": "Rs", "PKR": "Rs",
}


def prefix(code, mode: str = "code") -> str:
    """Text to put before an amount. Symbol mode falls back to the code if there is no known symbol."""
    code = (code or "").strip().upper()
    if not code:
        return ""
    if mode == "symbol" and code in SYMBOLS:
        sym = SYMBOLS[code]
        return sym if not sym.isalpha() else sym + " "     # "$1,250.00" but "RM 1,250.00"
    return code + " "
