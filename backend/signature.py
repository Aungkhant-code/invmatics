"""How a team member's name appears on documents (quotations, invoices).

Each person can set a display name and optionally a role/title; it is saved on their user
record and used until they change it (users.sign_name / users.sign_title).
"""

from database import db_admin


def role_label(role) -> str:
    return (role or "").replace("_", " ").title()


def people(ids) -> dict:
    """{user id: {full, name, title, role, image}} — `name` is the display name (or their real name), `title` only if they chose one."""
    ids = [str(i) for i in set(ids) if i]
    if not ids:
        return {}
    rows = (
        db_admin.table("users").select("id, full_name, email, role, sign_name, sign_title, sign_image")
        .in_("id", ids).execute().data
    ) or []
    out = {}
    for r in rows:
        full = r.get("full_name") or r.get("email")
        out[r["id"]] = {
            "full":  full,
            "name":  (r.get("sign_name") or "").strip() or full,
            "title": (r.get("sign_title") or "").strip() or None,
            "role":  role_label(r.get("role")),
            "image": r.get("sign_image") or None,
        }
    return out
