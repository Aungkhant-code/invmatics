"""The organisation's tax name (VAT, GST, Commercial tax…) and default rate, from org_settings."""

from database import db_admin


def org_tax(org_id: str) -> dict:
    """{label, rate}. Falls back to VAT / 7% if nothing is set (or the column isn't there yet)."""
    row = None
    try:
        rows = db_admin.table("org_settings").select("default_tax_rate, tax_label").eq("org_id", str(org_id)).limit(1).execute().data
        row = rows[0] if rows else None
    except Exception:
        try:   # tax_label column not added yet
            rows = db_admin.table("org_settings").select("default_tax_rate").eq("org_id", str(org_id)).limit(1).execute().data
            row = rows[0] if rows else None
        except Exception:
            row = None
    row = row or {}
    rate = row.get("default_tax_rate")
    return {
        "label": (row.get("tax_label") or "VAT").strip() or "VAT",
        "rate":  float(rate) if rate is not None else 7.0,
    }
