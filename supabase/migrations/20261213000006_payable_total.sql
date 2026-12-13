-- =============================================================================
-- 0006 · Import a cobrar = total de la factura − retenció
-- grand_total és l'import total de la factura (base + quotes + recàrrec), el que
-- correspon a ImporteTotal del registre VERI*FACTU. La retenció d'IRPF no en forma
-- part: només redueix el que paga el client. L'estat de cobrament s'ha de comparar,
-- doncs, amb grand_total − withholding_total.
-- =============================================================================
create or replace function app.refresh_payment_status() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_doc uuid := coalesce(new.document_id, old.document_id);
  v_paid numeric(14, 2);
  v_payable numeric(14, 2);
begin
  select coalesce(sum(amount), 0) into v_paid from public.payments where document_id = v_doc;
  select grand_total - withholding_total into v_payable from public.documents where id = v_doc;
  update public.documents
     set paid_amount = v_paid,
         payment_status = case
           when v_paid <= 0 then 'pending'::public.payment_status
           when v_paid < v_payable then 'partial'::public.payment_status
           else 'paid'::public.payment_status end
   where id = v_doc;
  return null;
end $$;

comment on column public.documents.grand_total is 'Import total de la factura (base + quotes + recàrrec), sense descomptar la retenció. És l''ImporteTotal del registre de facturació.';
comment on column public.documents.withholding_total is 'Retenció d''IRPF. Import a cobrar = grand_total − withholding_total.';
