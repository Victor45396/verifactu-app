import { asAdmin, asService, createUser, madridTimestamp, sha256Hex, testNif, type Tx } from './db.js';

export interface Company {
  id: string;
  nif: string;
  admin: string;
  billing: string;
  viewer: string;
  seriesId: string;
  customerId: string;
}

/** Crea una empresa de prova amb tres usuaris (admin, billing, viewer), una sèrie i un client. */
export async function createCompany(): Promise<Company> {
  const [admin, billing, viewer] = [await createUser(), await createUser(), await createUser()];
  const nif = testNif();
  return asAdmin(async (tx) => {
    const c = await tx.query<{ id: string }>(
      `insert into public.companies (nif, legal_name, address_line, postal_code, city)
       values ($1, 'Empresa de Prova SL', 'Carrer Major 1', '08001', 'Barcelona') returning id`,
      [nif],
    );
    const id = c.rows[0]!.id;
    await tx.query(
      `insert into public.company_members (company_id, user_id, role) values ($1,$2,'admin'),($1,$3,'billing'),($1,$4,'viewer')`,
      [id, admin, billing, viewer],
    );
    const s = await tx.query<{ id: string }>(
      `insert into public.invoice_series (company_id, code, kind, is_default) values ($1, 'F', 'invoice', true) returning id`,
      [id],
    );
    const cu = await tx.query<{ id: string }>(
      `insert into public.customers (company_id, nif, legal_name, address_line, postal_code, city)
       values ($1, 'A00000001', 'Client de Prova SA', 'Avinguda 2', '17001', 'Girona') returning id`,
      [id],
    );
    return { id, nif, admin, billing, viewer, seriesId: s.rows[0]!.id, customerId: cu.rows[0]!.id };
  });
}

/** Crea un esborrany de factura amb una línia de 100 € + 21 % IVA. */
export async function createDraft(tx: Tx, co: Company): Promise<string> {
  const d = await tx.query<{ id: string }>(
    `insert into public.documents (company_id, kind, series_id, customer_id, description, base_total, tax_total, grand_total)
     values ($1, 'invoice', $2, $3, 'Serveis de consultoria', 100, 21, 121) returning id`,
    [co.id, co.seriesId, co.customerId],
  );
  const id = d.rows[0]!.id;
  await tx.query(
    `insert into public.document_lines (document_id, company_id, position, description, quantity, unit_price, tax_rate, line_base, line_tax)
     values ($1, $2, 1, 'Hora de consultoria', 1, 100, 21, 100, 21)`,
    [id, co.id],
  );
  return id;
}

interface ChainHead { last_record_id: string; last_hash: string; last_seq: string }

async function head(tx: Tx, nif: string): Promise<ChainHead | undefined> {
  const { rows } = await tx.query<ChainHead>(
    'select last_record_id, last_hash, last_seq from public.verifactu_chain_heads where issuer_nif = $1 for update',
    [nif],
  );
  return rows[0];
}

export interface RecordInput {
  hashOverride?: string;
  previousHashOverride?: string | null;
  generatedAt?: string;
}

/** Inserta un registre d'alta per a un document emès, encadenat correctament. */
export async function insertAltaRecord(tx: Tx, co: Company, documentId: string, opts: RecordInput = {}): Promise<string> {
  const doc = (await tx.query<{ number: string; issue_date: string; tax_total: string; grand_total: string; invoice_type: string }>(
    `select number, to_char(issue_date, 'YYYY-MM-DD') as issue_date, tax_total, grand_total, invoice_type from public.documents where id = $1`,
    [documentId],
  )).rows[0]!;
  const h = await head(tx, co.nif);
  const prevHash = opts.previousHashOverride !== undefined ? opts.previousHashOverride : (h?.last_hash ?? null);
  const seq = h ? Number(h.last_seq) + 1 : 1;
  const gen = opts.generatedAt ?? madridTimestamp();
  const [y, m, d] = doc.issue_date.split('-');
  const input =
    `IDEmisorFactura=${co.nif}&NumSerieFactura=${doc.number}&FechaExpedicionFactura=${d}-${m}-${y}` +
    `&TipoFactura=${doc.invoice_type}&CuotaTotal=${Number(doc.tax_total).toFixed(2)}&ImporteTotal=${Number(doc.grand_total).toFixed(2)}` +
    `&Huella=${prevHash ?? ''}&FechaHoraHusoGenRegistro=${gen}`;
  const hash = opts.hashOverride ?? sha256Hex(input);
  const { rows } = await tx.query<{ id: string }>(
    `insert into public.verifactu_records
       (company_id, issuer_nif, chain_seq, record_type, document_id, invoice_number, invoice_date, invoice_type,
        tax_total, grand_total, previous_record_id, previous_hash, generated_at, generated_at_text,
        hash_input, hash, xml, system_info, environment)
     values ($1,$2,$3,'alta',$4,$5,$6,$7,$8,$9,$10,$11,$12::timestamptz,$13,$14,$15,'<RegistroAlta/>','{}'::jsonb,'test')
     returning id`,
    [co.id, co.nif, seq, documentId, doc.number, doc.issue_date, doc.invoice_type, doc.tax_total, doc.grand_total,
     h?.last_record_id ?? null, prevHash, gen, gen, input, hash],
  );
  return rows[0]!.id;
}

/** Emet un esborrany com ho farà l'API: número, estat emès i registre d'alta en una transacció. */
export async function issueDraft(tx: Tx, co: Company, documentId: string): Promise<void> {
  await tx.query(
    `update public.documents
        set number = app.next_document_number(series_id), issue_date = current_date, status = 'issued',
            invoice_type = 'F1', issued_at = now(),
            customer_snapshot = jsonb_build_object('nif', 'A00000001', 'legal_name', 'Client de Prova SA')
      where id = $1`,
    [documentId],
  );
  await insertAltaRecord(tx, co, documentId);
}

/** Crea i emet una factura completa. Retorna l'id del document. */
export async function issueInvoice(co: Company): Promise<string> {
  return asService(async (tx) => {
    const id = await createDraft(tx, co);
    await issueDraft(tx, co, id);
    return id;
  });
}
