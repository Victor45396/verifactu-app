-- =============================================================================
-- 0005 · Seguretat a nivell de fila (RLS) i permisos
-- Rols per empresa: admin (tot), billing (facturació i dades mestres), viewer (lectura)
-- Les escriptures amb efecte legal (emissió, registres, enviaments) només les fa
-- l'API o el worker amb service_role, que no està subjecte a RLS.
-- =============================================================================

-- L'aplicació sempre requereix sessió: anon no hi té accés
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema app from anon;

-- Taules de registre i auditoria: authenticated només llegeix
revoke insert, update, delete, truncate on
  public.verifactu_records, public.verifactu_record_responses, public.verifactu_submissions,
  public.verifactu_chain_heads, public.audit_log, public.company_certificates
from authenticated;

-- El certificat xifrat no surt mai cap al navegador: només columnes de metadades
revoke select on public.company_certificates from authenticated;
grant select (id, company_id, label, subject_cn, holder_nif, serial_number, valid_from, valid_to, created_at, revoked_at)
  on public.company_certificates to authenticated;

-- next_document_number només per al servidor
revoke execute on function app.next_document_number(uuid, date) from authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'companies', 'company_members', 'bank_accounts', 'tax_rates', 'invoice_series', 'customers', 'products',
    'documents', 'document_lines', 'payments', 'expenses', 'recurring_templates',
    'company_certificates', 'verifactu_chain_heads', 'verifactu_records', 'verifactu_submissions',
    'verifactu_record_responses', 'audit_log'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

-- service_role (API i worker) té BYPASSRLS a Supabase; els triggers d'immutabilitat
-- s'apliquen igualment perquè no depenen de RLS.

-- -----------------------------------------------------------------------------
-- Empreses
-- -----------------------------------------------------------------------------
create policy companies_select on public.companies for select to authenticated
  using (app.is_member(id));
create policy companies_insert on public.companies for insert to authenticated
  with check (auth.uid() is not null);
create policy companies_update on public.companies for update to authenticated
  using (app.has_role(id, 'admin')) with check (app.has_role(id, 'admin'));

-- -----------------------------------------------------------------------------
-- Membres
-- -----------------------------------------------------------------------------
create policy members_select on public.company_members for select to authenticated
  using (app.is_member(company_id));
create policy members_admin_write on public.company_members for all to authenticated
  using (app.has_role(company_id, 'admin')) with check (app.has_role(company_id, 'admin'));

-- -----------------------------------------------------------------------------
-- Configuració (només administradors escriuen)
-- -----------------------------------------------------------------------------
create policy bank_accounts_select on public.bank_accounts for select to authenticated
  using (app.is_member(company_id));
create policy bank_accounts_write on public.bank_accounts for all to authenticated
  using (app.has_role(company_id, 'admin')) with check (app.has_role(company_id, 'admin'));

create policy tax_rates_select on public.tax_rates for select to authenticated
  using (app.is_member(company_id));
create policy tax_rates_write on public.tax_rates for all to authenticated
  using (app.has_role(company_id, 'admin')) with check (app.has_role(company_id, 'admin'));

create policy series_select on public.invoice_series for select to authenticated
  using (app.is_member(company_id));
create policy series_write on public.invoice_series for all to authenticated
  using (app.has_role(company_id, 'admin')) with check (app.has_role(company_id, 'admin'));

-- -----------------------------------------------------------------------------
-- Dades mestres i documents (admin + billing escriuen; viewer llegeix)
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['customers', 'products', 'documents', 'document_lines', 'payments', 'expenses', 'recurring_templates'] loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (app.is_member(company_id))',
      t || '_select', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (app.has_role(company_id, ''admin'', ''billing''))',
      t || '_insert', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (app.has_role(company_id, ''admin'', ''billing'')) with check (app.has_role(company_id, ''admin'', ''billing''))',
      t || '_update', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated using (app.has_role(company_id, ''admin'', ''billing''))',
      t || '_delete', t);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- VERI*FACTU i auditoria: lectura per a membres (auditoria només admin)
-- -----------------------------------------------------------------------------
create policy certificates_select on public.company_certificates for select to authenticated
  using (app.has_role(company_id, 'admin'));
create policy chain_heads_select on public.verifactu_chain_heads for select to authenticated
  using (app.is_member(company_id));
create policy records_select on public.verifactu_records for select to authenticated
  using (app.is_member(company_id));
create policy submissions_select on public.verifactu_submissions for select to authenticated
  using (app.is_member(company_id));
create policy responses_select on public.verifactu_record_responses for select to authenticated
  using (exists (select 1 from public.verifactu_records r where r.id = record_id and app.is_member(r.company_id)));
create policy audit_select on public.audit_log for select to authenticated
  using (app.has_role(company_id, 'admin'));
