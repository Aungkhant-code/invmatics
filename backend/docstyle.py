"""How an organisation's quotations and invoices look: layout, what to show, colours, font.

Stored as one JSON object in org_settings.doc_style. Anything missing falls back to DEFAULTS,
so old organisations (and a database that hasn't had the column added yet) keep the standard look.
"""

import re
from typing import Literal, Optional

from pydantic import BaseModel, field_validator

from database import db_admin

DEFAULTS = {
    "header_align":   "center",     # company details: left | center | right
    "logo_position":  "left",       # left | right | top
    "title_align":    "center",     # "Quotation" / "Invoice": left | center | right
    "show_logo":      True,
    "show_name":      True,
    "show_address":   True,
    "show_contact":   True,         # phone and email
    "show_tax_id":    True,
    "show_brand":     True,         # brand after the product description
    "show_closing":   True,         # the "if you require any clarification…" lines
    "show_footer":    True,         # "Company · Thank you for your business"
    "show_history":   False,        # revision history table (only when a quotation has been revised)
    "accent":         "#0F172A",    # table heading, header rule, total line
    "text_color":     "#000000",
    "font":           "serif",      # serif | sans
    "table_header":   "filled",     # filled | light
}

_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
Align = Literal["left", "center", "right"]


class DocStyleBody(BaseModel):
    header_align:  Optional[Align] = None
    logo_position: Optional[Literal["left", "right", "top"]] = None
    title_align:   Optional[Align] = None
    show_logo:     Optional[bool] = None
    show_name:     Optional[bool] = None
    show_address:  Optional[bool] = None
    show_contact:  Optional[bool] = None
    show_tax_id:   Optional[bool] = None
    show_brand:    Optional[bool] = None
    show_closing:  Optional[bool] = None
    show_footer:   Optional[bool] = None
    show_history:  Optional[bool] = None
    accent:        Optional[str] = None
    text_color:    Optional[str] = None
    font:          Optional[Literal["serif", "sans"]] = None
    table_header:  Optional[Literal["filled", "light"]] = None

    @field_validator("accent", "text_color")
    @classmethod
    def _colour(cls, v):
        if v is not None and not _HEX.match(v):
            raise ValueError("Colours must look like #1A2B3C")
        return v.upper() if v else v


def contrast(hex_colour: str) -> str:
    """White or black text, whichever reads better on this background."""
    h = hex_colour.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
    return "#FFFFFF" if (0.299 * r + 0.587 * g + 0.114 * b) < 150 else "#111111"


def clean(raw) -> dict:
    """Saved JSON merged over the defaults; invalid values are dropped."""
    out = dict(DEFAULTS)
    if isinstance(raw, dict):
        try:
            ok = DocStyleBody(**{k: v for k, v in raw.items() if k in DEFAULTS}).model_dump(exclude_none=True)
        except Exception:
            ok = {}
        out.update(ok)
    return out


def load_raw(org_id: str):
    """The saved object, or None (also None if the column isn't there yet)."""
    try:
        rows = db_admin.table("org_settings").select("doc_style").eq("org_id", str(org_id)).limit(1).execute().data
        return (rows[0] if rows else {}).get("doc_style")
    except Exception:
        return None


def for_pdf(org_id: str) -> dict:
    """Style for the PDF templates, including the text colour to use on the table heading."""
    s = clean(load_raw(org_id))
    s["head_text"] = contrast(s["accent"]) if s["table_header"] == "filled" else s["accent"]
    return s
