-- =============================================================================
-- 0003 · VERI*FACTU: certificats, registres encadenats, enviaments i respostes
-- Fonts: RD 1007/2023 art. 8-10; Orden HAC/1177/2024 art. 6-8, 10, 11, 13, 16
--        Veri-Factu_Descripcion_SWeb v1.0.3; especificació de l'empremta (hash)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Certificats electrònics (xifrats a l'aplicació; aquí només el text xifrat)
-- -----------------------------------------------------------------------------
create table public.company_certificates (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references public.companies(id) on delete cascade,
  label               text not null,
  subject_cn          text,
  holder_nif          text,
  serial_number       text,
  valid_from          timestamptz,
  valid_to            timestamptz,
  -- PKCS#12 i contrasenya xifrats amb AES-256-GCM (xifratge d'embolcall); key_id identifica la clau mestra
  pkcs12_ciphertext   bytea not null,
  password_ciphertext bytea not null,
  key_id              text not null,
  created_by          uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  revoked_at          timestamptz
);
create index on public.company_certificates (company_id);
create unique index company_certificates_one_active on public.company_certificates (company_id) where revoked_at is null;

-- -----------------------------------------------------------------------------
-- Funció d'empremta: SHA-256 en hexadecimal majúscules sobre UTF-8
-- Vector oficial (especificació de l'empremta, apartat 6.1) verificat als tests.
-- -----------------------------------------------------------------------------
create or replace function app.sha256_hex(p_input text) returns text
language sql immutable strict as $$
  select upper(encode(sha256(convert_to(p_input, 'UTF8')), 'hex'));
$$;

-- -----------------------------------------------------------------------------
-- Capçalera de cada cadena (una per NIF emissor, OM art. 7)
-- -----------------------------------------------------------------------------
create table public.verifactu_chain_heads (
  issuer_nif      text primary key,
  company_id      uuid not null references public.companies(id),
  last_record_id  uuid not null,
  last_hash       char(64) not null,
  last_seq        bigint not null,
  updated_at      timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Registres de facturació (alta i anul·lació). Només s'hi pot afegir.
-- -----------------------------------------------------------------------------
create table public.verifactu_records (
  id                       uuid primary key default gen_random_uuid(),
  company_id               uuid not null references public.companies(id) on delete restrict,
  issuer_nif               text not null,
  chain_seq                bigint not null check (chain_seq >= 1),
  record_type              text not null check (record_type in ('alta', 'anulacion')),
  document_id              uuid not null references public.documents(id) on delete restrict,
  -- Identificació de la factura (IDFactura)
  invoice_number           text not null check (length(invoice_number) <= 60),
  invoice_date             date not null,
  invoice_type             text check (invoice_type in ('F1', 'F2', 'F3', 'R1', 'R2', 'R3', 'R4', 'R5')),
  tax_total                numeric(14, 2),
  grand_total              numeric(14, 2),
  -- Encadenament (RegistroAnterior)
  previous_record_id       uuid references public.verifactu_records(id),
  previous_invoice_number  text,
  previous_invoice_date    date,
  previous_hash            char(64),
  -- FechaHoraHusoGenRegistro: instant i text exacte (amb zona) usat a l'empremta
  generated_at             timestamptz not null,
  generated_at_text        text not null check (generated_at_text ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$'),
  -- Cadena d'entrada exacta i empremta resultant
  hash_input               text not null,
  hash                     char(64) not null check (hash ~ '^[0-9A-F]{64}$'),
  -- Esmenes i casos especials (Descripcion_SWeb, apartat de subsanació)
  subsanacion              boolean not null default false,
  rechazo_previo           char(1) check (rechazo_previo in ('N', 'S', 'X')),
  sin_registro_previo      boolean not null default false,
  qr_url                   text,
  xml                      text not null,
  system_info              jsonb not null,
  environment              public.aeat_env not null,
  created_at               timestamptz not null default now(),
  unique (issuer_nif, chain_seq),
  unique (hash),
  check ((chain_seq = 1) = (previous_hash is null)),
  check (record_type = 'anulacion' or (invoice_type is not null and tax_total is not null and grand_total is not null))
);
create index on public.verifactu_records (company_id, created_at);
create index on public.verifactu_records (document_id);
-- Un sol registre d'alta original per document (les esmenes porten subsanacion = true)
create unique index verifactu_records_one_alta on public.verifactu_records (document_id)
  where record_type = 'alta' and not subsanacion;

comment on table public.verifactu_records is 'Registres de facturació VERI*FACTU. Append-only: cap UPDATE ni DELETE (RD 1007/2023 art. 8).';

-- Validació i encadenament en inserir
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
  if v_doc.status <> 'issued' then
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
create trigger verifactu_records_validate before insert on public.verifactu_records
  for each row execute function app.verifactu_records_before_insert();

-- -----------------------------------------------------------------------------
-- Enviaments a l'AEAT (un per lot) i respostes per registre
-- -----------------------------------------------------------------------------
create table public.verifactu_submissions (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id) on delete restrict,
  issuer_nif      text not null,
  environment     public.aeat_env not null,
  record_count    integer not null check (record_count between 1 and 1000),
  sent_at         timestamptz not null,
  finished_at     timestamptz not null default now(),
  request_xml     text not null,
  response_xml    text,
  http_status     integer,
  -- EstadoEnvio: Correcto · ParcialmenteCorrecto · Incorrecto. Null si no hi ha resposta (xarxa, timeout)
  global_state    text check (global_state in ('Correcto', 'ParcialmenteCorrecto', 'Incorrecto')),
  csv             text,
  wait_seconds    integer,
  fault_code      text,
  fault_message   text,
  transport_error text
);
create index on public.verifactu_submissions (company_id, sent_at desc);

create table public.verifactu_record_responses (
  id                uuid primary key default gen_random_uuid(),
  record_id         uuid not null references public.verifactu_records(id) on delete restrict,
  submission_id     uuid not null references public.verifactu_submissions(id) on delete restrict,
  -- EstadoRegistro: Correcto · AceptadoConErrores · Incorrecto
  state             text not null check (state in ('Correcto', 'AceptadoConErrores', 'Incorrecto')),
  error_code        text,
  error_description text,
  received_at       timestamptz not null default now()
);
create index on public.verifactu_record_responses (record_id, received_at desc);

-- Estat actual de cada registre (última resposta rebuda; null = pendent d'enviar)
create or replace view public.verifactu_record_status with (security_invoker = true) as
select r.id as record_id,
       r.company_id,
       r.document_id,
       r.record_type,
       r.invoice_number,
       r.chain_seq,
       r.created_at,
       lr.state,
       lr.error_code,
       lr.error_description,
       lr.received_at
  from public.verifactu_records r
  left join lateral (
    select x.state, x.error_code, x.error_description, x.received_at
      from public.verifactu_record_responses x
     where x.record_id = r.id
     order by x.received_at desc
     limit 1
  ) lr on true;

-- -----------------------------------------------------------------------------
-- Registre d'activitat (auditoria). Només s'hi pot afegir.
-- -----------------------------------------------------------------------------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  company_id  uuid references public.companies(id) on delete restrict,
  user_id     uuid,
  action      text not null,
  entity      text not null,
  entity_id   uuid,
  details     jsonb,
  ip          inet,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index on public.audit_log (company_id, created_at desc);
