-- =============================================================================
-- Fase 8: seguretat i RGPD
--  1. Una empresa no es pot quedar mai sense cap administrador.
--  2. Anonimització de clients (RGPD art. 17). Les dades del client que consten
--     a les factures emeses (customer_snapshot) i als registres de facturació NO
--     es toquen: s'han de conservar per obligació legal (RGPD art. 17.3.b;
--     Llei 58/2003 General Tributària, art. 66 i 70; RD 1619/2012, art. 19).
--     Només s'esborren de la fitxa de client.
-- =============================================================================

-- 1. Últim administrador ----------------------------------------------------------
create or replace function app.keep_one_admin() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.role <> 'admin' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.role = 'admin' and new.company_id = old.company_id then
    return new;
  end if;
  -- Si l'empresa s'està esborrant (cascada), no cal mantenir-hi cap administrador
  if not exists (select 1 from public.companies c where c.id = old.company_id) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if not exists (
    select 1 from public.company_members m
     where m.company_id = old.company_id and m.role = 'admin' and m.user_id <> old.user_id
  ) then
    raise exception 'VF300: l''empresa ha de tenir com a mínim un administrador';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger company_members_keep_admin before update or delete on public.company_members
  for each row execute function app.keep_one_admin();

-- 2. Anonimització de clients ------------------------------------------------------
alter table public.customers add column anonymized_at timestamptz;
alter table public.customers drop constraint customers_check;
alter table public.customers add constraint customers_identification_check check (
  anonymized_at is not null or nif is not null
  or (id_country is not null and id_type is not null and id_number is not null)
);

comment on column public.customers.anonymized_at is
  'Data d''anonimització (RGPD art. 17). Les dades de les factures emeses es conserven a documents.customer_snapshot.';

create or replace function app.customers_guard_anonymized() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if old.anonymized_at is not null then
    raise exception 'VF301: el client està anonimitzat i no es pot modificar';
  end if;
  if new.anonymized_at is not null and current_user = 'authenticated'
     and not app.has_role(new.company_id, 'admin') then
    raise exception 'VF302: només un administrador pot anonimitzar un client';
  end if;
  return new;
end $$;

create trigger customers_guard_anonymized before update on public.customers
  for each row execute function app.customers_guard_anonymized();

-- Índex per consultar el registre d'activitat per entitat
create index if not exists audit_log_company_entity on public.audit_log (company_id, entity, entity_id);

-- Cerca d'usuaris per correu i llistat de membres amb correu (només l'API, rol service_role).
-- Funcions security definer per no dependre dels permisos de l'esquema auth.
create or replace function app.user_id_by_email(p_email text) returns uuid
language sql stable security definer set search_path = auth, pg_temp as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1;
$$;
create or replace function app.member_emails(p_company uuid)
returns table (user_id uuid, email text, role public.member_role, created_at timestamptz)
language sql stable security definer set search_path = public, auth, pg_temp as $$
  select m.user_id, u.email::text, m.role, m.created_at
    from public.company_members m join auth.users u on u.id = m.user_id
   where m.company_id = p_company order by m.created_at;
$$;
revoke all on function app.user_id_by_email(text) from public;
revoke all on function app.member_emails(uuid) from public;
grant execute on function app.user_id_by_email(text) to service_role;
grant execute on function app.member_emails(uuid) to service_role;

-- 3. Aïllament entre empreses també a les referències ------------------------------
-- Les claus foranes no apliquen RLS: sense aquesta comprovació, un usuari podria referenciar
-- (i copiar a la factura) un client, sèrie o producte d'una altra empresa si en coneix l'id.
create or replace function app.check_same_company(p_table regclass, p_id uuid, p_company uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_company uuid;
begin
  if p_id is null then return; end if;
  execute format('select company_id from %s where id = $1', p_table) into v_company using p_id;
  if v_company is distinct from p_company then
    raise exception 'VF303: la referència a % no pertany a aquesta empresa', p_table;
  end if;
end $$;

create or replace function app.same_company_refs() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  case tg_table_name
    when 'documents' then
      perform app.check_same_company('public.customers', new.customer_id, new.company_id);
      perform app.check_same_company('public.invoice_series', new.series_id, new.company_id);
      perform app.check_same_company('public.documents', new.rectified_document_id, new.company_id);
      perform app.check_same_company('public.documents', new.source_document_id, new.company_id);
    when 'document_lines' then
      perform app.check_same_company('public.documents', new.document_id, new.company_id);
      perform app.check_same_company('public.products', new.product_id, new.company_id);
    when 'payments' then
      perform app.check_same_company('public.documents', new.document_id, new.company_id);
    when 'recurring_templates' then
      perform app.check_same_company('public.customers', new.customer_id, new.company_id);
      perform app.check_same_company('public.invoice_series', new.series_id, new.company_id);
    when 'products' then
      perform app.check_same_company('public.tax_rates', new.tax_rate_id, new.company_id);
  end case;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['documents', 'document_lines', 'payments', 'recurring_templates', 'products'] loop
    execute format('create trigger %I before insert or update on public.%I for each row execute function app.same_company_refs()',
                   t || '_refs_same_company', t);
  end loop;
end $$;
