-- =============================================================================
-- 0002 · Documents comercials: factures, pressupostos, albarans, cobraments,
--        despeses i factures recurrents
-- Contingut mínim de factura: RD 1619/2012 art. 6 (completa), 7 (simplificada), 15 (rectificativa)
-- =============================================================================

create table public.documents (
  id                    uuid primary key default gen_random_uuid(),
  company_id            uuid not null references public.companies(id) on delete restrict,
  kind                  public.document_kind not null,
  status                public.document_status not null default 'draft',
  series_id             uuid references public.invoice_series(id),
  number                text check (length(number) <= 60),
  issue_date            date,
  operation_date        date,
  due_date              date,
  customer_id           uuid references public.customers(id) on delete restrict,
  -- Còpia de les dades del moment de l'emissió (no canvien si es modifica el client)
  customer_snapshot     jsonb,
  issuer_snapshot       jsonb,
  -- TipoFactura (L2 XSD)
  invoice_type          text check (invoice_type in ('F1', 'F2', 'F3', 'R1', 'R2', 'R3', 'R4', 'R5')),
  -- TipoRectificativa (L3 XSD): S substitució · I diferències
  rectification_type    char(1) check (rectification_type in ('S', 'I')),
  rectified_document_id uuid references public.documents(id),
  rectification_reason  text,
  -- DescripcionOperacion (obligatori al registre, màxim 500)
  description           text check (length(description) <= 500),
  notes                 text,
  currency              char(3) not null default 'EUR',
  base_total            numeric(14, 2) not null default 0,
  tax_total             numeric(14, 2) not null default 0,
  surcharge_total       numeric(14, 2) not null default 0,
  withholding_pct       numeric(5, 2) not null default 0 check (withholding_pct between 0 and 100),
  withholding_total     numeric(14, 2) not null default 0,
  grand_total           numeric(14, 2) not null default 0,
  payment_status        public.payment_status not null default 'pending',
  paid_amount           numeric(14, 2) not null default 0,
  source_document_id    uuid references public.documents(id),
  recurring_template_id uuid,
  pdf_path              text,
  emailed_at            timestamptz,
  issued_at             timestamptz,
  issued_by             uuid references auth.users(id),
  cancelled_at          timestamptz,
  created_by            uuid references auth.users(id) default auth.uid(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  -- Un document que no és esborrany ha de tenir número, data i sèrie
  constraint documents_issued_complete check (
    status = 'draft' or (number is not null and issue_date is not null and series_id is not null)
  ),
  -- Les factures emeses han de tenir TipoFactura coherent amb el tipus de document
  constraint documents_invoice_type_matches_kind check (
    status = 'draft' or kind in ('quote', 'delivery_note') or (
      (kind = 'invoice' and invoice_type in ('F1', 'F3')) or
      (kind = 'simplified' and invoice_type = 'F2') or
      (kind = 'rectifying' and invoice_type in ('R1', 'R2', 'R3', 'R4', 'R5'))
    )
  ),
  -- Una rectificativa emesa indica el tipus i la causa (RD 1619/2012 art. 15)
  constraint documents_rectifying_complete check (
    kind <> 'rectifying' or status = 'draft' or
    (rectification_type is not null and rectification_reason is not null)
  ),
  -- Una factura completa emesa té destinatari (RD 1619/2012 art. 6.1.d)
  constraint documents_invoice_has_customer check (
    kind <> 'invoice' or status = 'draft' or customer_snapshot is not null
  ),
  constraint documents_number_unique unique (company_id, series_id, number)
);
create index on public.documents (company_id, kind, status);
create index on public.documents (company_id, issue_date);
create index on public.documents (customer_id);
create trigger documents_touch before update on public.documents
  for each row execute function app.touch_updated_at();

comment on table public.documents is 'Factures, simplificades, rectificatives, pressupostos i albarans. Un document emès és immutable en els camps fiscals.';

-- -----------------------------------------------------------------------------
-- Línies
-- -----------------------------------------------------------------------------
create table public.document_lines (
  id                      uuid primary key default gen_random_uuid(),
  document_id             uuid not null references public.documents(id) on delete cascade,
  company_id              uuid not null references public.companies(id),
  position                smallint not null,
  product_id              uuid references public.products(id) on delete restrict,
  description             text not null,
  quantity                numeric(14, 4) not null default 1,
  unit_price              numeric(14, 6) not null default 0,
  discount_pct            numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  tax_type                text not null default '01' check (tax_type in ('01', '02', '03', '05')),
  tax_rate                numeric(5, 2) not null default 0,
  surcharge_rate          numeric(5, 2) not null default 0,
  operation_qualification text not null default 'S1' check (operation_qualification in ('S1', 'S2', 'N1', 'N2')),
  exemption_cause         text check (exemption_cause in ('E1', 'E2', 'E3', 'E4', 'E5', 'E6')),
  regime_key              text not null default '01' check (regime_key ~ '^[0-9]{2}$'),
  line_base               numeric(14, 2) not null default 0,
  line_tax                numeric(14, 2) not null default 0,
  line_surcharge          numeric(14, 2) not null default 0,
  unique (document_id, position)
);
create index on public.document_lines (company_id);

-- La línia ha de pertànyer a la mateixa empresa que el document
create or replace function app.lines_same_company() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from public.documents d where d.id = new.document_id and d.company_id = new.company_id) then
    raise exception 'VF020: la línia no pertany a l''empresa del document';
  end if;
  return new;
end $$;
create trigger document_lines_same_company before insert or update on public.document_lines
  for each row execute function app.lines_same_company();

-- -----------------------------------------------------------------------------
-- Cobraments (no són registres fiscals: es poden corregir)
-- -----------------------------------------------------------------------------
create table public.payments (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  document_id  uuid not null references public.documents(id) on delete restrict,
  paid_on      date not null,
  amount       numeric(14, 2) not null check (amount <> 0),
  method       text not null default 'transfer' check (method in ('transfer', 'card', 'cash', 'direct_debit', 'other')),
  reference    text,
  created_by   uuid references auth.users(id) default auth.uid(),
  created_at   timestamptz not null default now()
);
create index on public.payments (document_id);

-- Recalcula paid_amount i payment_status del document
create or replace function app.refresh_payment_status() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_doc uuid := coalesce(new.document_id, old.document_id);
  v_paid numeric(14, 2);
  v_total numeric(14, 2);
begin
  select coalesce(sum(amount), 0) into v_paid from public.payments where document_id = v_doc;
  select grand_total into v_total from public.documents where id = v_doc;
  update public.documents
     set paid_amount = v_paid,
         payment_status = case
           when v_paid <= 0 then 'pending'::public.payment_status
           when v_paid < v_total then 'partial'::public.payment_status
           else 'paid'::public.payment_status end
   where id = v_doc;
  return null;
end $$;
create trigger payments_refresh after insert or update or delete on public.payments
  for each row execute function app.refresh_payment_status();

-- -----------------------------------------------------------------------------
-- Despeses (factures rebudes)
-- -----------------------------------------------------------------------------
create table public.expenses (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id) on delete cascade,
  supplier_name   text not null,
  supplier_nif    text,
  invoice_number  text,
  issue_date      date not null,
  category        text,
  base_total      numeric(14, 2) not null default 0,
  tax_total       numeric(14, 2) not null default 0,
  grand_total     numeric(14, 2) not null default 0,
  deductible      boolean not null default true,
  attachment_path text,
  notes           text,
  created_by      uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index on public.expenses (company_id, issue_date);
create trigger expenses_touch before update on public.expenses
  for each row execute function app.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Plantilles de factures recurrents (no generen registre fins que s'emet la factura)
-- -----------------------------------------------------------------------------
create table public.recurring_templates (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  name          text not null,
  customer_id   uuid not null references public.customers(id) on delete restrict,
  series_id     uuid not null references public.invoice_series(id),
  frequency     text not null check (frequency in ('weekly', 'monthly', 'quarterly', 'yearly')),
  interval_count smallint not null default 1 check (interval_count >= 1),
  next_run_on   date not null,
  end_on        date,
  template      jsonb not null,
  auto_issue    boolean not null default false,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on public.recurring_templates (company_id, next_run_on) where active;
create trigger recurring_touch before update on public.recurring_templates
  for each row execute function app.touch_updated_at();

alter table public.documents
  add constraint documents_recurring_fk foreign key (recurring_template_id)
  references public.recurring_templates(id) on delete set null;
