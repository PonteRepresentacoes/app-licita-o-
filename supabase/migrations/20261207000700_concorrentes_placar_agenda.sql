-- Análise de concorrentes, motivo do resultado (placar) e agenda (feed iCal por empresa).

-- Concorrentes: quem vence itens parecidos, por estado, nos últimos N meses.
create or replace function public.concorrentes(uf_ text default null, texto text default null, meses int default 12)
returns table (fornecedor text, fornecedor_cnpj text, vitorias bigint, compras bigint, orgaos bigint,
               valor_total numeric, desconto_mediano numeric, ultima date, principais_orgaos text[])
language sql stable security invoker set search_path = public as $$
  with base as (
    select * from public.resultados_itens r
    where (uf_ is null or r.uf = uf_)
      and r.data_resultado >= current_date - (meses * 30)
      and r.valor_unit_homologado > 0
      and (texto is null or texto = '' or r.descricao % texto or r.descricao ilike '%' || texto || '%' or r.objeto ilike '%' || texto || '%')
  )
  select b.fornecedor, b.fornecedor_cnpj,
         count(*) as vitorias,
         count(distinct b.compra_id) as compras,
         count(distinct b.orgao) as orgaos,
         sum(b.valor_unit_homologado * coalesce(b.quantidade, 1)) as valor_total,
         percentile_cont(0.5) within group (order by case when b.valor_unit_estimado > 0 then 1 - b.valor_unit_homologado / b.valor_unit_estimado end)::numeric as desconto_mediano,
         max(b.data_resultado) as ultima,
         (array_agg(distinct b.orgao))[1:3] as principais_orgaos
  from base b
  group by b.fornecedor, b.fornecedor_cnpj
  order by sum(b.valor_unit_homologado * coalesce(b.quantidade, 1)) desc
  limit 50
$$;

-- Placar: por que ganhou ou perdeu.
alter table public.licitacoes add column motivo_resultado text;

-- Agenda: cada empresa tem um endereço secreto de calendário para assinar no Google Agenda.
alter table public.empresas add column agenda_token uuid not null default gen_random_uuid();
