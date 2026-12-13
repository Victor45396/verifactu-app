-- =============================================================================
-- 0007 · Integració amb l'AEAT (fase 7)
-- =============================================================================

-- Els certificats de segell electrònic s'envien als servidors www10/prewww10 (WSDL).
alter table public.company_certificates add column is_seal boolean not null default false;

-- El worker també desa els enviaments fallits per xarxa (sense resposta) per calcular els reintents.
comment on column public.verifactu_submissions.transport_error is 'Error de xarxa o HTTP: no hi ha resposta de l''AEAT. Els registres continuen pendents i es reintenta amb espera creixent.';

-- Pendents d'enviar: registres sense cap resposta de l'AEAT, en ordre de cadena.
create index verifactu_record_responses_record on public.verifactu_record_responses (record_id);
create index verifactu_submissions_nif_sent on public.verifactu_submissions (issuer_nif, sent_at desc);

-- Reenviament d'anul·lacions rebutjades: el document ja està anul·lat.
create or replace function app.verifactu_records_before_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  h public.verifactu_chain_heads%rowtype;
  v_company_nif text;
  v_doc public.documents%rowtype;
  v_expected_prefix text;
  v_expected_suffix text;
begin
  -- El NIF emissor ha de ser el de l'empresa
  select nif into v_company_nif from public.companies where id = new.company_id;
  if v_company_nif is distinct from new.issuer_nif then
    raise exception 'VF100: el NIF emissor % no correspon a l''empresa', new.issuer_nif;
  end if;

  -- El document ha d'existir, ser de la mateixa empresa i estar emès
  select * into v_doc from public.documents where id = new.document_id;
  if v_doc.company_id is distinct from new.company_id then
    raise exception 'VF101: el document no pertany a l''empresa';
  end if;
  if v_doc.kind not in ('invoice', 'simplified', 'rectifying') then
    raise exception 'VF102: només les factures generen registre de facturació';
  end if;
  -- Altes (i les seves esmenes): document emès. Anul·lacions: emès, o ja anul·lat si cal
  -- reenviar l'anul·lació perquè l'AEAT la va rebutjar.
  if not (v_doc.status = 'issued' or (new.record_type = 'anulacion' and v_doc.status = 'cancelled')) then
    raise exception 'VF103: el document ha d''estar emès (estat actual: %)', v_doc.status;
  end if;
  if new.invoice_number <> v_doc.number or new.invoice_date <> v_doc.issue_date then
    raise exception 'VF104: número o data del registre diferents dels del document';
  end if;

  -- Encadenament: bloqueja la capçalera de la cadena del NIF
  select * into h from public.verifactu_chain_heads where issuer_nif = new.issuer_nif for update;
  if not found then
    if new.chain_seq <> 1 or new.previous_hash is not null or new.previous_record_id is not null then
      raise exception 'VF110: el primer registre de la cadena ha de tenir chain_seq = 1 i sense registre anterior';
    end if;
  else
    if new.chain_seq <> h.last_seq + 1 then
      raise exception 'VF111: chain_seq % no segueix l''últim (%)', new.chain_seq, h.last_seq;
    end if;
    if new.previous_hash is distinct from h.last_hash or new.previous_record_id is distinct from h.last_record_id then
      raise exception 'VF112: el registre no encadena amb l''últim registre de la cadena';
    end if;
  end if;

  -- Data i hora exactes amb zona horària, marge d'1 minut (OM art. 7)
  if new.generated_at <> new.generated_at_text::timestamptz then
    raise exception 'VF120: generated_at i generated_at_text no coincideixen';
  end if;
  if abs(extract(epoch from (clock_timestamp() - new.generated_at))) > 60 then
    raise exception 'VF121: la data i hora de generació difereix més d''1 minut de l''hora del servidor';
  end if;

  -- Cadena de l'empremta: comença i acaba amb els camps esperats
  if new.record_type = 'alta' then
    v_expected_prefix := 'IDEmisorFactura=' || new.issuer_nif || '&NumSerieFactura=' || new.invoice_number
      || '&FechaExpedicionFactura=' || to_char(new.invoice_date, 'DD-MM-YYYY')
      || '&TipoFactura=' || new.invoice_type || '&CuotaTotal=';
  else
    v_expected_prefix := 'IDEmisorFacturaAnulada=' || new.issuer_nif || '&NumSerieFacturaAnulada=' || new.invoice_number
      || '&FechaExpedicionFacturaAnulada=' || to_char(new.invoice_date, 'DD-MM-YYYY') || '&Huella=';
  end if;
  v_expected_suffix := '&Huella=' || coalesce(new.previous_hash, '') || '&FechaHoraHusoGenRegistro=' || new.generated_at_text;
  if left(new.hash_input, length(v_expected_prefix)) <> v_expected_prefix then
    raise exception 'VF130: la cadena d''entrada de l''empremta no comença amb els camps del registre';
  end if;
  if right(new.hash_input, length(v_expected_suffix)) <> v_expected_suffix then
    raise exception 'VF131: la cadena d''entrada de l''empremta no acaba amb l''empremta anterior i la data de generació';
  end if;
  if app.sha256_hex(new.hash_input) <> new.hash then
    raise exception 'VF132: l''empremta no correspon a la cadena d''entrada';
  end if;

  -- Actualitza la capçalera
  if h.issuer_nif is null then
    insert into public.verifactu_chain_heads (issuer_nif, company_id, last_record_id, last_hash, last_seq)
    values (new.issuer_nif, new.company_id, new.id, new.hash, new.chain_seq);
  else
    update public.verifactu_chain_heads
       set last_record_id = new.id, last_hash = new.hash, last_seq = new.chain_seq, updated_at = now()
     where issuer_nif = new.issuer_nif;
  end if;
  return new;
end $$;
