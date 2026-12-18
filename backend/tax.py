"""Document preferences from org_settings: the name of the sales tax (VAT, GST, Commercial tax…),
its default rate, and whether currency is shown as a code or a symbol."""

from database import db_admin

_COLUMNS = ["default_tax_rate", "tax_label", "currency_display"]


def org_tax(org_id: str) -> dict:
    """{label, rate, currency_display}. Falls back to VAT / 7% / code if unset (or a column isn't there yet)."""
    row = {}
    cols = list(_COLUMNS)
    while cols:
        try:
            rows = db_admin.table("org_settings").select(", ".join(cols)).eq("org_id", str(org_id)).limit(1).execute().data
            row = rows[0] if rows else {}
            break
        except Exception:
            cols.pop()          # drop the newest column and retry (migration not run yet)
    rate = row.get("default_tax_rate")
    mode = row.get("currency_display")
    return {
        "label": (row.get("tax_label") or "VAT").strip() or "VAT",
        "rate":  float(rate) if rate is not None else 7.0,
        "currency_display": mode if mode in ("code", "symbol") else "code",
    }
