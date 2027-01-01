-- Quotations v2: versions, discount, terms, remarks, create-invoice.
-- Run once in the Supabase SQL editor. Safe to re-run.

alter table quotations
  add column if not exists version        int         not null default 1,
  add column if not exists discount_pct   numeric     not null default 0,
  add column if not exists terms          jsonb,
  add column if not exists revision_note  text,
  add column if not exists finalized_at   timestamptz,
  add column if not exists discount_amount numeric    not null default 0,
  add column if not exists invoice_id     uuid;

alter table quotations
  add column if not exists author_id uuid,
  add column if not exists signer_id uuid,
  add column if not exists signed_name  text,   -- signer's name and role as they were when finalized
  add column if not exists signed_title text,
  add column if not exists terms_excluded jsonb not null default '[]'::jsonb;   -- clauses left off this quotation

-- How each person's name appears on quotations and invoices (they set it; saved until changed)
alter table users
  add column if not exists sign_name  text,
  add column if not exists sign_title text;

-- Name of the tax on documents: VAT, GST, Commercial tax… (blank = VAT)
alter table org_settings add column if not exists tax_label text;
-- How currency shows in document price tables: 'code' (USD 1,250.00) or 'symbol' ($1,250.00)
alter table org_settings add column if not exists currency_display text;

alter table quotation_items
  add column if not exists sku        text,
  add column if not exists remark     text,
  add column if not exists show_stock boolean not null default true,
  add column if not exists stock_note text;

-- Allow the new statuses (draft, finalized, invoiced) next to the old ones.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.quotations'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table quotations drop constraint %I', c.conname);
  end loop;
end $$;
alter table quotations add constraint quotations_status_check
  check (status in ('draft','finalized','sent','accepted','rejected','expired','invoiced'));

-- One row per finalized version (a frozen copy of the quotation as it was sent).
create table if not exists quotation_versions (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organisations(id) on delete cascade,
  quotation_id uuid not null references quotations(id) on delete cascade,
  version      int  not null,
  note         text,
  snapshot     jsonb not null,
  created_by   uuid,
  created_at   timestamptz not null default now(),
  unique (quotation_id, version)
);
create index if not exists quotation_versions_q_idx on quotation_versions(quotation_id);

-- The organisation's terms and conditions (copied onto each quotation when it is finalized).
create table if not exists quotation_terms (
  org_id     uuid primary key references organisations(id) on delete cascade,
  version    int  not null default 1,
  clauses    jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- The API reads and writes these with the service role and filters by organisation itself.
alter table quotation_versions enable row level security;
alter table quotation_terms    enable row level security;

-- Saved signature image (PNG data URL) printed above a person's name on finalized quotations and sent invoices
alter table users add column if not exists sign_image text;

-- Brand shown in its own column on quotations; extra company addresses printed in the document header
alter table products add column if not exists brand text;
alter table quotation_items add column if not exists brand text;
alter table organisations add column if not exists extra_addresses text;
-- Optional project name per quotation (one customer, several projects)
alter table quotations add column if not exists project_name text;
-- Document design: layout, visibility, colours and font of quotations and invoices (JSON)
alter table org_settings add column if not exists doc_style jsonb;

-- Per-quotation currency and the exchange rate used (base currency per 1 unit of the quotation currency)
alter table quotations add column if not exists currency text;
alter table quotations add column if not exists exchange_rate numeric;

-- Invoices made from a quotation keep its project name and the products' brands
alter table invoices add column if not exists project_name text;
alter table invoice_items add column if not exists brand text;
