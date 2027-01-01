"""
Invmatics Systems — Quotations router

Draft → Finalized (locked, terms frozen, a version snapshot saved) → Invoiced.
A finalized quotation can be revised (new version, back to draft) until it is invoiced.
Terms & conditions are kept per organisation and copied onto a quotation when it is finalized.
"""

from uuid import UUID
from datetime import date, timedelta
from typing import Optional, List

from fastapi import APIRouter, HTTPException, Depends
from fastapi.responses import Response
from pydantic import BaseModel, Field

from database import db_admin
from org_sync import ensure_org_name
from auth import require_auth, get_client, db_user_id
from pdf_service import generate_quotation_pdf
from tax import org_tax
from currency import prefix as currency_prefix
from docstyle import for_pdf as doc_style_for
from rates import resolve_rate, org_currency, normalise_code
from signature import people as _sig_people, role_label as _role_label

router = APIRouter()

MAX_CLAUSES = 30

DEFAULT_TERMS = [
    "Prices exclude shipping unless stated on this quotation.",
    "This quotation is valid until the date shown above. Prices and stock are not held after it expires.",
    "Payment is due within the payment terms agreed with the customer, counted from the invoice date.",
    "Items shown as in stock are delivered within 7 to 10 working days of order confirmation. Lead times for other items are confirmed separately.",
    "Goods remain the property of the seller until payment has been received in full.",
]


# ================================================================
# HELPERS
# ================================================================

def _first(builder):
    """First row of a query or None (never raises on 0 rows)."""
    rows = builder.limit(1).execute().data
    return rows[0] if rows else None


def _next_number(org_id: str) -> str:
    return db_admin.rpc(
        "next_order_number",
        {"p_org_id": org_id, "p_type": "QUO"}
    ).execute().data


def _fetch_org(client, org_id: str) -> dict:
    org = _first(client.table("organisations").select("*").eq("id", org_id))
    if not org:
        raise HTTPException(status_code=404, detail="Organisation not found")
    return ensure_org_name(org)


def _terms_row(org_id: str) -> dict:
    row = _first(db_admin.table("quotation_terms").select("*").eq("org_id", org_id))
    if row:
        return row   # saved by the organisation, even if they removed every clause
    return {"org_id": org_id, "version": 1, "clauses": DEFAULT_TERMS, "updated_at": None}


def _available(product: dict) -> int:
    sl = product.get("stock_levels") or {}
    if isinstance(sl, list):
        sl = sl[0] if sl else {}
    return max(0, int(sl.get("qty_on_hand") or 0) - int(sl.get("qty_reserved") or 0))


def _stock_note(available: int, qty: int) -> str:
    """No quantity unless the order is bigger than what can be sold."""
    if available <= 0:
        return "Out of stock"
    if qty > available:
        return f"{available} available"
    return "In stock"


def _products_by_id(org_id: str, ids: list) -> dict:
    cols = "id, sku, name, selling_price, stock_levels(qty_on_hand, qty_reserved)"
    try:
        rows = db_admin.table("products").select(cols.replace("name,", "name, brand,")).eq("org_id", org_id).in_("id", ids).execute().data
    except Exception:       # products.brand not added yet (run quotations.sql)
        rows = db_admin.table("products").select(cols).eq("org_id", org_id).in_("id", ids).execute().data
    return {p["id"]: p for p in (rows or [])}


class QLine(BaseModel):
    product_id:  UUID
    description: Optional[str] = None
    qty:         int = Field(gt=0)
    unit_price:  Optional[float] = Field(default=None, ge=0)
    remark:      Optional[str] = Field(default=None, max_length=500)
    show_stock:  bool = True


class QBody(BaseModel):
    customer_id:   UUID
    signer_id:     Optional[UUID] = None   # who signs; defaults to the author
    valid_days:    int   = Field(30, ge=1, le=365)
    discount_pct:  float = Field(0, ge=0, le=50)
    vat:           bool  = True
    notes:         Optional[str] = Field(default=None, max_length=2000)
    revision_note: Optional[str] = Field(default=None, max_length=500)
    project_name:  Optional[str] = Field(default=None, max_length=200)   # same customer can have several projects
    currency:      Optional[str] = Field(default=None, max_length=10)     # quotation currency; blank = the organisation's
    exchange_rate: Optional[float] = Field(default=None, gt=0)            # base currency per 1 unit of `currency` (blank = today's live rate)
    terms_excluded: List[str] = Field(default_factory=list, max_length=MAX_CLAUSES)   # clauses NOT to print on this quotation
    items:         List[QLine]


class TermsBody(BaseModel):
    clauses: List[str]


def _resolve(org_id: str, body: QBody) -> tuple[list, dict]:
    """Turn the request into item rows plus the money figures."""
    if not body.items:
        raise HTTPException(status_code=400, detail="Add at least one item")
    prods = _products_by_id(org_id, list({str(i.product_id) for i in body.items}))
    rows = []
    for it in body.items:
        p = prods.get(str(it.product_id))
        if not p:
            raise HTTPException(status_code=404, detail=f"Product {it.product_id} not found")
        unit = it.unit_price if it.unit_price is not None else float(p["selling_price"] or 0)
        rows.append({
            "product_id":  str(it.product_id),
            "sku":         p.get("sku"),
            "brand":       (p.get("brand") or "").strip() or None,
            "description": (it.description or "").strip() or p["name"],
            "notes":       None,
            "qty":         it.qty,
            "unit_price":  unit,
            "line_total":  round(it.qty * unit, 2),
            "remark":      (it.remark or "").strip() or None,
            "show_stock":  it.show_stock,
            "stock_note":  _stock_note(_available(p), it.qty),
        })
    gross    = round(sum(r["line_total"] for r in rows), 2)
    disc     = round(gross * body.discount_pct / 100, 2)
    after    = round(gross - disc, 2)
    tax_rate = org_tax(org_id)["rate"] if body.vat else 0.0
    tax      = round(after * tax_rate / 100, 2)
    return rows, {
        "subtotal": gross, "discount_amount": disc, "tax_rate": tax_rate,
        "tax_amount": tax, "total_amount": round(after + tax, 2),
    }


def _doc_money(client, org_id: str, body) -> tuple:
    """(currency code, exchange rate) to freeze on the quotation. The rate is base currency per 1 unit."""
    base = org_currency(client, org_id)
    code = normalise_code(body.currency) or base
    return code, resolve_rate(code, base, body.exchange_rate)


def _people(ids: list) -> dict:
    """{user id: {full, name, role}} — `name` is how they sign, `role` only if they chose to show one."""
    return {k: {"full": v["full"], "name": v["name"], "role": v["title"], "image": v["image"]} for k, v in _sig_people(ids).items()}


def _check_signer(org_id: str, signer_id) -> str:
    row = _first(db_admin.table("users").select("id").eq("id", str(signer_id)).eq("org_id", org_id).eq("is_active", True))
    if not row:
        raise HTTPException(status_code=400, detail="Choose a signer from your team")
    return str(signer_id)


def _load(client, quotation_id) -> dict:
    q = _first(
        client.table("quotations")
        .select("*, customers(*), quotation_items(*)")
        .eq("id", str(quotation_id))
    )
    if not q:
        raise HTTPException(status_code=404, detail="Quotation not found")
    q["quotation_items"] = sorted(q.get("quotation_items") or [], key=lambda i: i.get("created_at") or "")
    people = _people([q.get("author_id"), q.get("signer_id")])
    a, s = people.get(q.get("author_id"), {}), people.get(q.get("signer_id"), {})
    q["author_name"], q["signer_name"], q["signer_role"] = a.get("full"), s.get("name"), s.get("role")
    q["signer_image"] = s.get("image")      # drawn/uploaded signature; only printed once the quotation is finalized
    if q["status"] != "draft" and q.get("signed_name"):   # frozen when it was finalized
        q["signer_name"], q["signer_role"] = q["signed_name"], q.get("signed_title")
    return q


def _snapshot(q: dict) -> dict:
    return {
        "quote_number":    q["quote_number"],
        "version":         q["version"],
        "quote_date":      q["quote_date"],
        "valid_until":     q["valid_until"],
        "project_name":    q.get("project_name"),
        "currency":        q.get("currency"),
        "exchange_rate":   q.get("exchange_rate"),
        "customer":        q.get("customers") or {},
        "discount_pct":    q.get("discount_pct") or 0,
        "subtotal":        q["subtotal"],
        "discount_amount": q.get("discount_amount") or 0,
        "tax_rate":        q["tax_rate"],
        "tax_amount":      q["tax_amount"],
        "total_amount":    q["total_amount"],
        "notes":           q.get("notes"),
        "revision_note":   q.get("revision_note"),
        "author_name":     q.get("author_name"),
        "signer_name":     q.get("signer_name"),
        "signer_role":     q.get("signer_role"),
        "terms":           q.get("terms") or [],
        "items": [{
            k: i.get(k) for k in
            ("product_id", "sku", "brand", "description", "qty", "unit_price", "line_total",
             "remark", "show_stock", "stock_note")
        } for i in q["quotation_items"]],
    }


def _save_items(org_id: str, quotation_id: str, rows: list):
    db_admin.table("quotation_items").delete().eq("quotation_id", quotation_id).eq("org_id", org_id).execute()
    payload = [{**r, "org_id": org_id, "quotation_id": quotation_id} for r in rows]
    try:
        db_admin.table("quotation_items").insert(payload).execute()
    except Exception as e:
        if "brand" not in str(e):
            raise
        db_admin.table("quotation_items").insert([{k: v for k, v in r.items() if k != "brand"} for r in payload]).execute()


# ================================================================
# LIST / READ
# ================================================================

@router.get("/quotations")
async def list_quotations(
    status:      Optional[str]  = None,
    customer_id: Optional[UUID] = None,
    search:      Optional[str]  = None,
    user:   dict = Depends(require_auth),
    client       = Depends(get_client),
):
    query = (
        client.table("quotations")
        .select("*, customers(name), quotation_items(qty, unit_price, line_total)")
        .order("quote_date", desc=True)
    )
    if status:
        query = query.eq("status", status)
    if customer_id:
        query = query.eq("customer_id", str(customer_id))

    rows = query.execute().data or []
    if search and search.strip():
        s = search.strip().lower()
        rows = [r for r in rows
                if s in (r.get("quote_number") or "").lower()
                or s in ((r.get("customers") or {}).get("name") or "").lower()
                or s in (r.get("project_name") or "").lower()]
    return {"quotations": rows, "count": len(rows)}


def _member_row(r: dict) -> dict:
    return {
        "id": r["id"], "name": r.get("full_name") or r.get("email"), "role": _role_label(r.get("role")),
        "sign_name": r.get("sign_name"), "sign_title": r.get("sign_title"),
        "signature": r.get("sign_image"),
    }


@router.get("/quotations/signers")
async def list_signers(user: dict = Depends(require_auth)):
    """Active team members who can sign a quotation, plus the current user (the default signer)."""
    rows = (
        db_admin.table("users").select("id, full_name, email, role, sign_name, sign_title, sign_image")
        .eq("org_id", user["org_id"]).eq("is_active", True).order("full_name").execute().data
    ) or []
    return {"members": [_member_row(r) for r in rows], "me": db_user_id(user["clerk_user_id"])}


class SignerProfile(BaseModel):
    sign_name:  Optional[str] = Field(default=None, max_length=80)
    sign_title: Optional[str] = Field(default=None, max_length=60)


@router.put("/quotations/signers/{user_id}")
async def save_signer_profile(user_id: UUID, body: SignerProfile, user: dict = Depends(require_auth)):
    """Set how a person's name (and optionally role) appears on quotations and invoices. Saved until changed."""
    me = db_user_id(user["clerk_user_id"])
    if str(user_id) != str(me) and user["role"] not in ("admin", "manager"):
        raise HTTPException(status_code=403, detail="You can only change your own name on documents.")
    updated = (
        db_admin.table("users")
        .update({"sign_name": (body.sign_name or "").strip() or None, "sign_title": (body.sign_title or "").strip() or None})
        .eq("id", str(user_id)).eq("org_id", user["org_id"]).execute().data
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Team member not found")
    return _member_row(updated[0])


class SignatureBody(BaseModel):
    image: Optional[str] = None      # a PNG/JPEG/WebP data: URL, or null to remove


_SIG_PREFIXES = ("data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,")


@router.put("/quotations/signers/{user_id}/signature")
async def save_signature(user_id: UUID, body: SignatureBody, user: dict = Depends(require_auth)):
    """Save (or remove) the signature image printed above a person's name on finalized documents."""
    me = db_user_id(user["clerk_user_id"])
    if str(user_id) != str(me) and user["role"] not in ("admin", "manager"):
        raise HTTPException(status_code=403, detail="You can only change your own signature.")
    img = body.image
    if img is not None:
        if not img.startswith(_SIG_PREFIXES):
            raise HTTPException(status_code=400, detail="Signature must be a PNG, JPEG or WebP image.")
        if len(img) > 400_000:
            raise HTTPException(status_code=400, detail="That signature image is too large. Try a smaller scan.")
    try:
        updated = (
            db_admin.table("users").update({"sign_image": img})
            .eq("id", str(user_id)).eq("org_id", user["org_id"]).execute().data
        )
    except Exception as e:
        if "sign_image" in str(e):
            raise HTTPException(status_code=503, detail="Signatures need a one-time database update (run backend/quotations.sql).")
        raise
    if not updated:
        raise HTTPException(status_code=404, detail="Team member not found")
    return _member_row(updated[0])


@router.get("/quotations/{quotation_id}")
async def get_quotation(
    quotation_id: UUID,
    user:   dict = Depends(require_auth),
    client       = Depends(get_client),
):
    q = _load(client, quotation_id)
    versions = (
        db_admin.table("quotation_versions")
        .select("version, note, created_at, snapshot")
        .eq("quotation_id", str(quotation_id)).eq("org_id", user["org_id"])
        .order("version", desc=True).execute().data
    ) or []
    q["versions"] = versions
    if q.get("invoice_id"):
        inv = _first(client.table("invoices").select("invoice_number, status").eq("id", q["invoice_id"]))
        q["invoice"] = inv
    return q


# ================================================================
# CREATE / EDIT (drafts only)
# ================================================================

@router.post("/quotations", status_code=201)
async def create_quotation(
    body:  QBody,
    user:  dict = Depends(require_auth),
    client      = Depends(get_client),
):
    org_id = user["org_id"]
    if not _first(client.table("customers").select("id").eq("id", str(body.customer_id))):
        raise HTTPException(status_code=404, detail="Customer not found")

    rows, money = _resolve(org_id, body)
    cur_code, cur_rate = _doc_money(client, org_id, body)
    today = date.today()
    me = db_user_id(user["clerk_user_id"])
    signer = _check_signer(org_id, body.signer_id) if body.signer_id else me
    created = db_admin.table("quotations").insert({
        "org_id":        org_id,
        "author_id":     me,
        "signer_id":     signer,
        "customer_id":   str(body.customer_id),
        "quote_number":  _next_number(org_id),
        "status":        "draft",
        "version":       1,
        "quote_date":    str(today),
        "valid_until":   str(today + timedelta(days=body.valid_days)),
        "discount_pct":  body.discount_pct,
        "notes":         body.notes,
        "revision_note": body.revision_note,
        "terms_excluded": [t[:1000] for t in body.terms_excluded],
        **({"project_name": body.project_name.strip()} if (body.project_name or "").strip() else {}),
        **({"currency": cur_code, "exchange_rate": cur_rate} if cur_rate != 1 or cur_code != org_currency(client, org_id) else {}),
        **money,
    }).execute().data
    if not created:
        raise HTTPException(status_code=500, detail="Failed to create quotation")
    q = created[0]
    _save_items(org_id, q["id"], rows)
    return q


@router.put("/quotations/{quotation_id}")
async def update_quotation(
    quotation_id: UUID,
    body:  QBody,
    user:  dict = Depends(require_auth),
    client      = Depends(get_client),
):
    org_id = user["org_id"]
    q = _load(client, quotation_id)
    if q["status"] != "draft":
        raise HTTPException(status_code=409, detail="Only a draft can be edited. Revise it to start a new version.")
    if not _first(client.table("customers").select("id").eq("id", str(body.customer_id))):
        raise HTTPException(status_code=404, detail="Customer not found")

    rows, money = _resolve(org_id, body)
    cur_code, cur_rate = _doc_money(client, org_id, body)
    is_foreign = cur_rate != 1 or cur_code != org_currency(client, org_id)
    base = date.fromisoformat(str(q["quote_date"]))
    extra = {"signer_id": _check_signer(org_id, body.signer_id)} if body.signer_id else {}
    updated = (
        db_admin.table("quotations").update({
            **extra,
            "customer_id":   str(body.customer_id),
            "valid_until":   str(base + timedelta(days=body.valid_days)),
            "discount_pct":  body.discount_pct,
            "notes":         body.notes,
            "revision_note": body.revision_note,
            "terms_excluded": [t[:1000] for t in body.terms_excluded],
            **({"project_name": (body.project_name or "").strip() or None} if "project_name" in q else {}),
            **({"currency": cur_code, "exchange_rate": cur_rate} if ("currency" in q or is_foreign) else {}),
            **money,
        }).eq("id", str(quotation_id)).eq("org_id", org_id).eq("status", "draft").execute().data
    )
    if not updated:
        raise HTTPException(status_code=409, detail="This quotation was just finalized by someone else.")
    _save_items(org_id, str(quotation_id), rows)
    return updated[0]


# ================================================================
# FINALIZE / REVISE / INVOICE
# ================================================================

@router.post("/quotations/{quotation_id}/finalize")
async def finalize_quotation(
    quotation_id: UUID,
    user:  dict = Depends(require_auth),
    client      = Depends(get_client),
):
    org_id = user["org_id"]
    q = _load(client, quotation_id)
    if q["status"] != "draft":
        raise HTTPException(status_code=409, detail="This quotation is already finalized.")
    if not q["quotation_items"]:
        raise HTTPException(status_code=400, detail="Add at least one item before finalizing")

    # stock remarks are frozen as of now
    prods = _products_by_id(org_id, [i["product_id"] for i in q["quotation_items"] if i.get("product_id")])
    for i in q["quotation_items"]:
        p = prods.get(i.get("product_id"))
        if p:
            i["stock_note"] = _stock_note(_available(p), i["qty"])
            db_admin.table("quotation_items").update({"stock_note": i["stock_note"]}).eq("id", i["id"]).execute()

    left_off = set(q.get("terms_excluded") or [])
    terms = [c for c in _terms_row(org_id)["clauses"] if c not in left_off]
    now = date.today().isoformat()
    claimed = (
        db_admin.table("quotations")
        .update({"status": "finalized", "terms": terms, "finalized_at": now})
        .eq("id", str(quotation_id)).eq("org_id", org_id).eq("status", "draft").execute().data
    )
    if not claimed:
        raise HTTPException(status_code=409, detail="This quotation was just finalized by someone else.")
    # freeze how the signer's name appears, so later changes to their profile don't alter this version
    s = _people([q.get("signer_id")]).get(q.get("signer_id"), {})
    db_admin.table("quotations").update({"signed_name": s.get("name"), "signed_title": s.get("role")}).eq("id", str(quotation_id)).execute()
    q = _load(client, quotation_id)

    db_admin.table("quotation_versions").upsert({
        "org_id": org_id, "quotation_id": str(quotation_id), "version": q["version"],
        "note": q.get("revision_note") or ("First version" if q["version"] == 1 else None),
        "snapshot": _snapshot(q), "created_by": db_user_id(user["clerk_user_id"]),
    }, on_conflict="quotation_id,version").execute()
    return claimed[0]


@router.post("/quotations/{quotation_id}/revise")
async def revise_quotation(
    quotation_id: UUID,
    user:  dict = Depends(require_auth),
    client      = Depends(get_client),
):
    org_id = user["org_id"]
    q = _load(client, quotation_id)
    if q["status"] == "invoiced":
        raise HTTPException(status_code=409, detail="This quotation has been invoiced and can't be revised.")
    if q["status"] == "draft":
        return q
    days = (date.fromisoformat(str(q["valid_until"])) - date.fromisoformat(str(q["quote_date"]))).days or 30
    today = date.today()
    updated = (
        db_admin.table("quotations").update({
            "status": "draft", "version": q["version"] + 1, "terms": None,
            "author_id": db_user_id(user["clerk_user_id"]), "signed_name": None, "signed_title": None,
            "finalized_at": None, "revision_note": None,
            "quote_date": str(today), "valid_until": str(today + timedelta(days=days)),
        }).eq("id", str(quotation_id)).eq("org_id", org_id).neq("status", "draft").neq("status", "invoiced").execute().data
    )
    if not updated:
        raise HTTPException(status_code=409, detail="This quotation changed. Reload and try again.")
    return updated[0]


@router.post("/quotations/{quotation_id}/invoice", status_code=201)
async def create_invoice_from_quotation(
    quotation_id: UUID,
    user:  dict = Depends(require_auth),
    client      = Depends(get_client),
):
    """Turn a finalized quotation into a draft invoice (discount applied to each line)."""
    org_id = user["org_id"]
    q = _load(client, quotation_id)
    if q["status"] == "invoiced":
        raise HTTPException(status_code=409, detail="An invoice already exists for this quotation.")
    if q["status"] not in ("finalized", "accepted"):
        raise HTTPException(status_code=400, detail="Finalize the quotation before creating an invoice")
    if not q["quotation_items"]:
        raise HTTPException(status_code=400, detail="This quotation has no items")

    # claim it first so a double-click can't make two invoices
    claimed = (
        db_admin.table("quotations").update({"status": "invoiced"})
        .eq("id", str(quotation_id)).eq("org_id", org_id)
        .in_("status", ["finalized", "accepted"]).execute().data
    )
    if not claimed:
        raise HTTPException(status_code=409, detail="An invoice already exists for this quotation.")

    try:
        cust = q.get("customers") or {}
        settings = _first(client.table("org_settings").select("default_payment_terms")) or {}
        try:
            terms_days = int(cust.get("payment_terms") or settings.get("default_payment_terms") or 14)
        except (TypeError, ValueError):
            terms_days = 14

        factor   = 1 - float(q.get("discount_pct") or 0) / 100
        tax_rate = float(q["tax_rate"] or 0)
        items = [{
            "product_id":  i["product_id"],
            "description": i["description"],
            "qty":         i["qty"],
            "unit_price":  i["unit_price"],
            "tax_rate":    tax_rate,
            "line_total":  round(i["qty"] * i["unit_price"] * factor, 2),
        } for i in q["quotation_items"]]
        if any(i.get("brand") for i in q["quotation_items"]):     # carry the brand onto the invoice lines
            for row, src in zip(items, q["quotation_items"]):
                row["brand"] = src.get("brand")
        subtotal   = round(sum(i["line_total"] for i in items), 2)
        tax_amount = round(subtotal * tax_rate / 100, 2)
        today      = date.today()

        inv = db_admin.table("invoices").insert({
            "org_id":         org_id,
            "customer_id":    q["customer_id"],
            "created_by":     db_user_id(user["clerk_user_id"]),
            "invoice_number": db_admin.rpc("next_order_number", {"p_org_id": org_id, "p_type": "INV"}).execute().data,
            "status":         "draft",
            "invoice_date":   str(today),
            "due_date":       str(today + timedelta(days=terms_days)),
            "subtotal":       subtotal,
            "tax_rate":       tax_rate,
            "tax_amount":     tax_amount,
            "total_amount":   round(subtotal + tax_amount, 2),
            "amount_paid":    0,
            "notes":          f"From quotation {q['quote_number']}",
            **_doc_currency_cols(q),
            **({"project_name": q["project_name"]} if q.get("project_name") else {}),
        }).execute().data
        if not inv:
            raise HTTPException(status_code=500, detail="Failed to create invoice")
        invoice = inv[0]
        lines = [{**i, "org_id": org_id, "invoice_id": invoice["id"]} for i in items]
        try:
            db_admin.table("invoice_items").insert(lines).execute()
        except Exception as e:
            if "brand" not in str(e):
                raise
            db_admin.table("invoice_items").insert([{k: v for k, v in r.items() if k != "brand"} for r in lines]).execute()
        db_admin.table("quotations").update({"invoice_id": invoice["id"]}).eq("id", str(quotation_id)).execute()
        return invoice
    except Exception:
        # nothing was invoiced: give the quotation back
        db_admin.table("quotations").update({"status": q["status"], "invoice_id": None}).eq("id", str(quotation_id)).execute()
        raise


@router.post("/quotations/{quotation_id}/convert")
async def convert_to_order(
    quotation_id: UUID,
    user:  dict = Depends(require_auth),
    client      = Depends(get_client),
):
    """Convert an accepted quotation into a confirmed sales order."""
    q = _load(client, quotation_id)
    if q["status"] == "draft":
        raise HTTPException(status_code=400, detail="Finalize the quotation first")

    org_id       = user["org_id"]
    order_number = db_admin.rpc(
        "next_order_number", {"p_org_id": org_id, "p_type": "SO"}
    ).execute().data

    order_result = db_admin.table("sales_orders").insert({
        "org_id":          org_id,
        "customer_id":     q["customer_id"],
        "order_number":    order_number,
        "status":          "confirmed",
        "payment_status":  "unpaid",
        "order_date":      str(date.today()),
        "subtotal":        q["subtotal"],
        "tax_amount":      q["tax_amount"],
        "discount_amount": q.get("discount_amount") or 0,
        "total_amount":    q["total_amount"],
        "notes":           f"Converted from {q['quote_number']}",
        **_doc_currency_cols(q),
    }).execute()
    if not order_result.data:
        raise HTTPException(status_code=500, detail="Failed to create sales order")
    order = order_result.data[0]

    factor = 1 - float(q.get("discount_pct") or 0) / 100
    items = [{
        "org_id": org_id, "order_id": order["id"], "product_id": i["product_id"],
        "description": i["description"], "qty_ordered": i["qty"], "qty_dispatched": 0,
        "unit_price": i["unit_price"], "tax_rate": 0, "discount_pct": q.get("discount_pct") or 0,
        "line_total": round(i["qty"] * i["unit_price"] * factor, 2),
    } for i in q["quotation_items"] if i.get("product_id")]
    if items:
        db_admin.table("sales_order_items").insert(items).execute()

    if q["status"] != "invoiced":
        db_admin.table("quotations").update({"status": "accepted"}).eq("id", str(quotation_id)).execute()
    return {"message": "Converted to sales order", "order_number": order_number, "order": order}


# ================================================================
# TERMS & CONDITIONS
# ================================================================

@router.get("/quotation-terms")
async def get_terms(user: dict = Depends(require_auth)):
    row = _terms_row(user["org_id"])
    return {"version": row["version"], "clauses": row["clauses"],
            "updated_at": row.get("updated_at"), "defaults": DEFAULT_TERMS}


@router.put("/quotation-terms")
async def save_terms(body: TermsBody, user: dict = Depends(require_auth)):
    clauses = [c.strip() for c in body.clauses if c and c.strip()]
    if len(clauses) > MAX_CLAUSES:
        raise HTTPException(status_code=400, detail=f"Keep it to {MAX_CLAUSES} clauses or fewer")
    if any(len(c) > 1000 for c in clauses):
        raise HTTPException(status_code=400, detail="A clause can be at most 1000 characters")
    org_id = user["org_id"]
    current = _first(db_admin.table("quotation_terms").select("version").eq("org_id", org_id))
    version = (current["version"] + 1) if current else 1
    db_admin.table("quotation_terms").upsert(
        {"org_id": org_id, "version": version, "clauses": clauses, "updated_at": date.today().isoformat()},
        on_conflict="org_id",
    ).execute()
    return {"version": version, "clauses": clauses}


# ================================================================
# PDF
# ================================================================

STATUS_LABELS = {
    "draft": "Draft", "finalized": "Finalized", "sent": "Sent", "accepted": "Accepted",
    "rejected": "Rejected", "expired": "Expired", "invoiced": "Invoiced",
}


def _doc_currency_cols(q: dict) -> dict:
    """currency / exchange_rate for an invoice or order made from this quotation (nothing for the base currency)."""
    if q.get("currency") and float(q.get("exchange_rate") or 1) != 1:
        return {"currency": q["currency"], "exchange_rate": q["exchange_rate"]}
    return {}


def _history(q: dict, printed_version) -> list:
    """Revision history for the PDF: one row per version up to the one being printed (empty if never revised)."""
    upto = int(printed_version or q.get("version") or 1)
    rows = (
        db_admin.table("quotation_versions").select("version, note, created_at, snapshot")
        .eq("quotation_id", q["id"]).eq("org_id", q["org_id"]).order("version").execute().data
    ) or []
    out = [{
        "version": r["version"],
        "date":    _pretty_date(r.get("created_at")),
        "author":  (r.get("snapshot") or {}).get("author_name") or "",
        "note":    r.get("note") or ("First version" if r["version"] == 1 else ""),
    } for r in rows if r["version"] <= upto]
    return out if len(out) > 1 else []


def _pretty_date(v) -> str:
    """2026-12-21 -> 21 Dec 2026 (same as the on-screen preview)."""
    try:
        d = date.fromisoformat(str(v)[:10])
        return f"{d.day} {d:%b %Y}"
    except Exception:
        return str(v or "")


def _pdf_items(items: list) -> list:
    out = []
    for i in items:
        lines = []
        if i.get("show_stock", True) and i.get("stock_note"):
            lines.append(i["stock_note"].replace("Low stock: ", "", 1))   # older quotations saved the longer wording
        if i.get("remark"):
            lines.append(i["remark"])
        out.append({
            "sku": i.get("sku"), "brand": i.get("brand"), "description": i["description"], "qty": i["qty"],
            "unit_price": i["unit_price"], "remark_lines": lines,
        })
    return out


@router.get("/quotations/{quote_number}/pdf")
async def get_quotation_pdf(
    quote_number: str,
    version: Optional[int] = None,
    user:  dict = Depends(require_auth),
    client      = Depends(get_client),
):
    row = _first(client.table("quotations").select("id").eq("quote_number", quote_number))
    if not row:
        raise HTTPException(status_code=404, detail=f"Quotation {quote_number} not found")
    q = _load(client, row["id"])
    status = q["status"]

    # an earlier version: render the frozen copy
    if version and version != q["version"]:
        v = _first(
            db_admin.table("quotation_versions").select("snapshot")
            .eq("quotation_id", q["id"]).eq("org_id", user["org_id"]).eq("version", version)
        )
        if not v:
            raise HTTPException(status_code=404, detail=f"Version {version} not found")
        s = v["snapshot"]
        q = {**q, "version": s["version"], "quote_date": s["quote_date"], "valid_until": s["valid_until"],
             "customers": s.get("customer") or q.get("customers"), "discount_pct": s.get("discount_pct"),
             "subtotal": s["subtotal"], "discount_amount": s.get("discount_amount"), "tax_rate": s["tax_rate"],
             "tax_amount": s["tax_amount"], "total_amount": s["total_amount"], "notes": s.get("notes"), "project_name": s.get("project_name"),
             "currency": s.get("currency"), "exchange_rate": s.get("exchange_rate"),
             "author_name": s.get("author_name"), "signer_name": s.get("signer_name"), "signer_role": s.get("signer_role"),
             "terms": s.get("terms"), "quotation_items": s["items"]}
        status = "superseded"

    customer = q.get("customers") or {}
    org      = _fetch_org(client, q["org_id"])
    left_off = set(q.get("terms_excluded") or [])
    terms    = q.get("terms") or [c for c in _terms_row(q["org_id"])["clauses"] if c not in left_off]
    label    = "Superseded" if status == "superseded" else STATUS_LABELS.get(status, status.title())
    prefs    = org_tax(q["org_id"])
    doc_cur  = (q.get("currency") or org.get("currency") or "USD").upper()
    ds       = doc_style_for(q["org_id"])

    ctx = {
        "org": {
            "name": org.get("name", ""), "address": org.get("address", ""),
            "addresses": [a for a in [org.get("address")] + (org.get("extra_addresses") or "").splitlines() if a and a.strip() and a != "None"],
            "tax_id": org.get("tax_id"), "phone": org.get("phone"),
            "email": org.get("email"), "logo": org.get("logo_url"),
        },
        "customer": {
            "name": customer.get("name", ""), "contact_name": customer.get("contact_name"),
            "address": customer.get("address", ""), "tax_id": customer.get("tax_id"),
            "phone": customer.get("phone"), "email": customer.get("email"),
        },
        "currency":         currency_prefix(doc_cur, prefs["currency_display"]),
        "ds":               ds,
        "history":          _history(q, version) if ds.get("show_history") else [],
        "currency_code":    doc_cur,
        "doc_number":       q["quote_number"],
        "version":          q["version"],
        "quote_date":       _pretty_date(q["quote_date"]),
        "valid_until":      _pretty_date(q["valid_until"]),
        "project_name":     q.get("project_name"),
        "prepared_by":      q.get("author_name"),
        "signer":           {"name": q.get("signer_name"), "role": q.get("signer_role"),
                             "image": q.get("signer_image") if q["status"] != "draft" else None} if q.get("signer_name") else None,
        "tax_label":        prefs["label"],
        "items":            _pdf_items(q["quotation_items"]),
        "subtotal":         q["subtotal"],
        "discount_pct":     q.get("discount_pct") or 0,
        "discount_amount":  q.get("discount_amount") or 0,
        "after_discount":   round(float(q["subtotal"]) - float(q.get("discount_amount") or 0), 2),
        "tax_rate":         q["tax_rate"],
        "tax_amount":       q["tax_amount"],
        "total_amount":     q["total_amount"],
        "terms":            terms,
        "notes":            q.get("notes"),
        "doc_status":       label,
        "doc_status_class": "draft" if status in ("draft", "superseded") else status,
    }

    suffix = f"-v{q['version']}" if version else ""
    return Response(
        content=generate_quotation_pdf(ctx), media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{quote_number}{suffix}.pdf"'},
    )
