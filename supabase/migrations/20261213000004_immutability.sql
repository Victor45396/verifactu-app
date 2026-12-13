-- =============================================================================
-- 0004 · Inalterabilitat i traçabilitat (RD 1007/2023 art. 8; OM art. 6-8)
-- Cap registre de facturació, resposta, enviament ni entrada d'auditoria es pot
-- modificar ni esborrar, ni tan sols amb la clau de servei.
-- =============================================================================

create or replace function app.forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception 'VF001: la taula % només admet insercions (% prohibit)', tg_table_name, tg_op
    using errcode = 'P0001';
end $$;

do $$
declare t text;
begin
  foreach t in array array['verifactu_records', 'verifactu_record_responses', 'verifactu_submissions', 'audit_log'] loop
    execute format('create trigger %I before update or delete on public.%I for each row execute function app.forbid_change()',
                   t || '_append_only', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function app.forbid_change()',
                   t || '_no_truncate', t);
  end loop;
end $$;

-- La capçalera de cadena només la toca el trigger d'inserció de registres
create or replace function app.forbid_head_change() returns trigger
language plpgsql as $$
begin
  if pg_trigger_depth() < 2 then
    raise exception 'VF002: la capçalera de cadena només es pot modificar en inserir un registre';
  end if;
  return coalesce(new, old);
end $$;
create trigger verifactu_chain_heads_guard before insert or update or delete on public.verifactu_chain_heads
  for each row execute function app.forbid_head_change();
create trigger verifactu_chain_heads_no_truncate before truncate on public.verifactu_chain_heads
  for each statement execute function app.forbid_change();

-- -----------------------------------------------------------------------------
-- Documents: un document emès no canvia en cap camp fiscal
-- -----------------------------------------------------------------------------
create or replace function app.documents_guard() returns trigger
language plpgsql as $$
declare
  -- Camps que es poden canviar després de l'emissió (no fiscals)
  mutable_after_issue constant text[] := array[
    'status', 'payment_status', 'paid_amount', 'pdf_path', 'emailed_at',
    'cancelled_at', 'recurring_template_id', 'notes', 'due_date', 'updated_at'
  ];
  is_invoice boolean;
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'VF200: un document emès no es pot esborrar (%)', old.number;
    end if;
    return old;
  end if;

  is_invoice := new.kind in ('invoice', 'simplified', 'rectifying');

  if old.status = 'draft' then
    if new.status <> 'draft' then
      -- L'emissió (draft -> issued) només la fa l'API amb la clau de servei,
      -- perquè ha de generar el registre de facturació en la mateixa transacció.
      if current_user in ('authenticated', 'anon') then
        raise exception 'VF201: l''emissió de documents només es pot fer a través de l''API';
      end if;
      if new.status <> 'issued' then
        raise exception 'VF202: un esborrany només pot passar a emès';
      end if;
    end if;
    return new;
  end if;

  -- A partir d'aquí el document ja estava emès
  if (to_jsonb(new) - mutable_after_issue) is distinct from (to_jsonb(old) - mutable_after_issue) then
    raise exception 'VF203: el document % ja està emès i els camps fiscals no es poden modificar', old.number;
  end if;

  if new.status is distinct from old.status then
    if current_user in ('authenticated', 'anon') then
      raise exception 'VF204: el canvi d''estat d''un document emès només es pot fer a través de l''API';
    end if;
    if old.status = 'issued' and new.status = 'cancelled' and is_invoice then
      null; -- requereix registre d'anul·lació (comprovat en acabar la transacció)
    elsif old.status = 'issued' and new.status = 'converted' and not is_invoice then
      null;
    elsif old.status = 'issued' and new.status = 'cancelled' and not is_invoice then
      null;
    else
      raise exception 'VF205: transició d''estat no permesa (% -> %)', old.status, new.status;
    end if;
  end if;
  return new;
end $$;
create trigger documents_guard before update or delete on public.documents
  for each row execute function app.documents_guard();

-- Les línies d'un document emès no es poden tocar
create or replace function app.document_lines_guard() returns trigger
language plpgsql as $$
declare v_status public.document_status;
begin
  select status into v_status from public.documents where id = coalesce(new.document_id, old.document_id);
  if v_status is not null and v_status <> 'draft' then
    raise exception 'VF210: les línies d''un document emès no es poden modificar';
  end if;
  return coalesce(new, old);
end $$;
create trigger document_lines_guard before insert or update or delete on public.document_lines
  for each row execute function app.document_lines_guard();

-- En acabar la transacció: tota factura emesa té registre d'alta, i tota factura
-- anul·lada té registre d'anul·lació (RD 1007/2023 art. 9 i 10).
create or replace function app.documents_require_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.kind not in ('invoice', 'simplified', 'rectifying') then
    return null;
  end if;
  if new.status in ('issued', 'cancelled') and not exists (
    select 1 from public.verifactu_records r where r.document_id = new.id and r.record_type = 'alta'
  ) then
    raise exception 'VF220: la factura % s''ha emès sense registre de facturació d''alta', new.number;
  end if;
  if new.status = 'cancelled' and not exists (
    select 1 from public.verifactu_records r where r.document_id = new.id and r.record_type = 'anulacion'
  ) then
    raise exception 'VF221: la factura % s''ha anul·lat sense registre d''anul·lació', new.number;
  end if;
  return null;
end $$;
create constraint trigger documents_require_record
  after insert or update on public.documents
  deferrable initially deferred
  for each row execute function app.documents_require_record();

-- Un document no es pot inserir directament ja emès per l'usuari final
create or replace function app.documents_insert_guard() returns trigger
language plpgsql as $$
begin
  if new.status <> 'draft' and current_user in ('authenticated', 'anon') then
    raise exception 'VF206: els documents es creen com a esborrany';
  end if;
  return new;
end $$;
create trigger documents_insert_guard before insert on public.documents
  for each row execute function app.documents_insert_guard();
