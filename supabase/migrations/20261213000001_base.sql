-- =============================================================================
-- 0001 · Base: empreses, membres, dades mestres
-- Fase 3 · Disseny de la base de dades
-- Requisits: veure docs/requisits/fase1.md (L-01..L-12)
-- =============================================================================

create extension if not exists pgcrypto;

-- Esquema privat per a funcions auxiliars (PostgREST no l'exposa).
create schema if not exists app;
grant usage on schema app to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Tipus enumerats
-- -----------------------------------------------------------------------------
create type public.member_role as enum ('admin', 'billing', 'viewer');

-- invoice: factura completa · simplified: simplificada · rectifying: rectificativa
-- quote: pressupost · delivery_note: albarà (aquests dos no generen registre VERI*FACTU)
create type public.document_kind as enum ('invoice', 'simplified', 'rectifying', 'quote', 'delivery_note');

-- draft: esborrany editable · issued: emès (irreversible) · cancelled: anul·lat amb registre
-- converted: pressupost o albarà convertit en factura
create type public.document_status as enum ('draft', 'issued', 'cancelled', 'converted');

create type public.payment_status as enum ('pending', 'partial', 'paid');

create type public.aeat_env as enum ('test', 'prod');

-- -----------------------------------------------------------------------------
-- Funció genèrica updated_at
-- -----------------------------------------------------------------------------
create or replace function app.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- -----------------------------------------------------------------------------
-- Empreses (obligats tributaris)
-- -----------------------------------------------------------------------------
create table public.companies (
  id               uuid primary key default gen_random_uuid(),
  nif              text not null unique check (nif ~ '^[A-Z0-9]{9}$'),
  legal_name       text not null check (length(legal_name) between 1 and 120),
  trade_name       text,
  address_line     text not null,
  postal_code      text not null,
  city             text not null,
  province         text,
  country_code     char(2) not null default 'ES',
  email            text,
  phone            text,
  website          text,
  logo_path        text,
  -- ClaveRegimen per defecte (L1 de l'XSD): 01 = règim general
  vat_regime_key   text not null default '01' check (vat_regime_key ~ '^[0-9]{2}$'),
  -- Fora d'abast de VERI*FACTU: s'avisa a la configuració (fase 1, calendari i abast)
  is_sii           boolean not null default false,
  is_foral         boolean not null default false,
  verifactu_enabled boolean not null default true,
  verifactu_since  date,
  aeat_env         public.aeat_env not null default 'test',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create trigger companies_touch before update on public.companies
  for each row execute function app.touch_updated_at();

comment on table public.companies is 'Obligats tributaris. Una cadena de registres VERI*FACTU per NIF (Orden HAC/1177/2024 art. 7).';
comment on column public.companies.aeat_env is 'Entorn AEAT. Només test fins a la fase 9.';

-- -----------------------------------------------------------------------------
-- Membres i rols
-- -----------------------------------------------------------------------------
create table public.company_members (
  company_id  uuid not null references public.companies(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        public.member_role not null default 'viewer',
  created_at  timestamptz not null default now(),
  primary key (company_id, user_id)
);
create index on public.company_members (user_id);

-- Funcions d'autorització (security definer per evitar recursió de RLS)
create or replace function app.is_member(p_company uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.company_members m
    where m.company_id = p_company and m.user_id = auth.uid()
  );
$$;

create or replace function app.has_role(p_company uuid, variadic p_roles public.member_role[])
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.company_members m
    where m.company_id = p_company and m.user_id = auth.uid() and m.role = any (p_roles)
  );
$$;

grant execute on function app.is_member(uuid) to authenticated;
grant execute on function app.has_role(uuid, public.member_role[]) to authenticated;

-- Qui crea una empresa en passa a ser administrador.
create or replace function app.add_creator_as_admin() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null then
    insert into public.company_members (company_id, user_id, role)
    values (new.id, auth.uid(), 'admin');
  end if;
  return new;
end $$;
create trigger companies_add_creator after insert on public.companies
  for each row execute function app.add_creator_as_admin();

-- -----------------------------------------------------------------------------
-- Comptes bancaris
-- -----------------------------------------------------------------------------
create table public.bank_accounts (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  label       text not null,
  iban        text not null check (iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$'),
  bic         text,
  is_default  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index on public.bank_accounts (company_id);
create unique index bank_accounts_one_default on public.bank_accounts (company_id) where is_default;

-- -----------------------------------------------------------------------------
-- Tipus impositius
-- -----------------------------------------------------------------------------
create table public.tax_rates (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id) on delete cascade,
  name           text not null,
  -- Impuesto (L1 XSD): 01 IVA, 02 IPSI, 03 IGIC, 05 altres
  tax_type       text not null default '01' check (tax_type in ('01', '02', '03', '05')),
  rate           numeric(5, 2) not null check (rate >= 0 and rate < 100),
  -- Recàrrec d'equivalència
  surcharge_rate numeric(5, 2) not null default 0 check (surcharge_rate >= 0 and surcharge_rate < 100),
  -- CalificacionOperacion per defecte i causa d'exempció
  operation_qualification text not null default 'S1' check (operation_qualification in ('S1', 'S2', 'N1', 'N2')),
  exemption_cause text check (exemption_cause in ('E1', 'E2', 'E3', 'E4', 'E5', 'E6')),
  is_default     boolean not null default false,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  check (exemption_cause is null or rate = 0)
);
create index on public.tax_rates (company_id);

-- -----------------------------------------------------------------------------
-- Sèries de numeració (RD 1619/2012 art. 6.1.a: numeració correlativa per sèrie)
-- -----------------------------------------------------------------------------
create table public.invoice_series (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  code          text not null check (code ~ '^[A-Z0-9]{1,10}$'),
  kind          public.document_kind not null,
  description   text,
  next_number   integer not null default 1 check (next_number >= 1),
  padding       smallint not null default 5 check (padding between 1 and 10),
  reset_yearly  boolean not null default true,
  current_year  integer,
  is_default    boolean not null default false,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (company_id, code)
);
create unique index invoice_series_one_default on public.invoice_series (company_id, kind) where is_default;

-- Reserva el número següent d'una sèrie amb bloqueig de fila.
-- Format: CODI-AAAA-00001 (NumSerieFactura: màxim 60 caràcters).
create or replace function app.next_document_number(p_series uuid, p_date date default current_date)
returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.invoice_series%rowtype;
  y integer := extract(year from p_date)::integer;
  n integer;
begin
  -- FOR NO KEY UPDATE: no entra en conflicte amb els KEY SHARE de les claus foranes dels esborranys
  select * into s from public.invoice_series where id = p_series for no key update;
  if not found then
    raise exception 'VF010: sèrie % inexistent', p_series;
  end if;
  if not s.active then
    raise exception 'VF011: la sèrie % està inactiva', s.code;
  end if;
  if s.reset_yearly and coalesce(s.current_year, y) <> y then
    n := 1;
  else
    n := s.next_number;
  end if;
  update public.invoice_series
     set next_number = n + 1, current_year = y
   where id = p_series;
  if s.reset_yearly then
    return s.code || '-' || y || '-' || lpad(n::text, s.padding, '0');
  end if;
  return s.code || '-' || lpad(n::text, s.padding, '0');
end $$;
revoke all on function app.next_document_number(uuid, date) from public;
grant execute on function app.next_document_number(uuid, date) to service_role;

-- -----------------------------------------------------------------------------
-- Clients
-- -----------------------------------------------------------------------------
create table public.customers (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  -- Identificació: NIF espanyol o IDOtro (país + tipus + número)
  nif           text check (nif ~ '^[A-Z0-9]{9}$'),
  id_country    char(2),
  -- IDType (L7 XSD): 02 NIF-IVA, 03 passaport, 04 document oficial, 05 certificat de residència, 06 altres, 07 no censat
  id_type       text check (id_type in ('02', '03', '04', '05', '06', '07')),
  id_number     text,
  legal_name    text not null check (length(legal_name) between 1 and 120),
  trade_name    text,
  address_line  text,
  postal_code   text,
  city          text,
  province      text,
  country_code  char(2) not null default 'ES',
  email         text,
  phone         text,
  notes         text,
  archived      boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (nif is not null or (id_country is not null and id_type is not null and id_number is not null))
);
create index on public.customers (company_id);
create unique index customers_company_nif on public.customers (company_id, nif) where nif is not null;
create trigger customers_touch before update on public.customers
  for each row execute function app.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Productes i serveis
-- -----------------------------------------------------------------------------
create table public.products (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  reference     text,
  name          text not null,
  description   text,
  unit_price    numeric(14, 6) not null default 0 check (unit_price >= 0),
  tax_rate_id   uuid references public.tax_rates(id),
  discount_pct  numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  is_service    boolean not null default false,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on public.products (company_id);
create unique index products_company_reference on public.products (company_id, reference) where reference is not null;
create trigger products_touch before update on public.products
  for each row execute function app.touch_updated_at();
