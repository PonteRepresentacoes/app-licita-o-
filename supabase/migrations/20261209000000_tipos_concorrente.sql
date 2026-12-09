-- Filtro por tipo de serviço (lista de termos) nas buscas de preço e de concorrentes,
-- dossiê do concorrente e análise dos documentos de habilitação do vencedor.

-- termos: padrões ILIKE do tipo de serviço (ex.: {'%concreto%','%usinado%'})
drop function if exists public.preco_referencia(text, text, int);
create or replace function public.preco_referencia(texto text default null, uf_ text default null, limite int default 30, termos text[] default null)
returns table (descricao text, unidade text, valor_unit_homologado numeric, valor_unit_estimado numeric,
               fornecedor text, orgao text, municipio text, uf text, data_resultado date, compra_id text, similaridade real)
language sql stable security invoker set search_path = public as $$
  select r.descricao, r.unidade, r.valor_unit_homologado, r.valor_unit_estimado, r.fornecedor, r.orgao, r.municipio, r.uf,
         r.data_resultado, r.compra_id, case when coalesce(texto,'') = '' then 1 else similarity(r.descricao, texto) end
  from public.resultados_itens r
  where (coalesce(texto,'') = '' or r.descricao % texto or r.descricao ilike '%' || texto || '%')
    and (termos is null or cardinality(termos) = 0 or r.descricao ilike any (termos) or r.objeto ilike any (termos))
    and (uf_ is null or r.uf = uf_)
    and r.data_resultado >= current_date - 365
    and r.valor_unit_homologado > 0
  order by 11 desc, r.data_resultado desc
  limit limite
$$;

drop function if exists public.concorrentes(text, text, int);
create or replace function public.concorrentes(uf_ text default null, texto text default null, meses int default 12, termos text[] default null)
returns table (fornecedor text, fornecedor_cnpj text, vitorias bigint, compras bigint, orgaos bigint,
               valor_total numeric, desconto_mediano numeric, ultima date, principais_orgaos text[])
language sql stable security invoker set search_path = public as $$
  with base as (
    select * from public.resultados_itens r
    where (uf_ is null or r.uf = uf_)
      and r.data_resultado >= current_date - (meses * 30)
      and r.valor_unit_homologado > 0
      and (coalesce(texto,'') = '' or r.descricao % texto or r.descricao ilike '%' || texto || '%' or r.objeto ilike '%' || texto || '%')
      and (termos is null or cardinality(termos) = 0 or r.descricao ilike any (termos) or r.objeto ilike any (termos))
  )
  select b.fornecedor, b.fornecedor_cnpj, count(*), count(distinct b.compra_id), count(distinct b.orgao),
         sum(b.valor_unit_homologado * coalesce(b.quantidade, 1)),
         percentile_cont(0.5) within group (order by case when b.valor_unit_estimado > 0 then 1 - b.valor_unit_homologado / b.valor_unit_estimado end)::numeric,
         max(b.data_resultado), (array_agg(distinct b.orgao))[1:3]
  from base b
  group by b.fornecedor, b.fornecedor_cnpj
  order by sum(b.valor_unit_homologado * coalesce(b.quantidade, 1)) desc
  limit 50
$$;

-- Cadastro público dos concorrentes (Receita Federal via BrasilAPI), em cache.
create table public.cadastro_cnpj (
  cnpj text primary key,
  dados jsonb not null,
  atualizado_em timestamptz not null default now()
);
alter table public.cadastro_cnpj enable row level security;
create policy "leitura" on public.cadastro_cnpj for select to authenticated using (true);

-- Análises da documentação de um concorrente numa licitação (foco na qualificação técnica).
create table public.analises_concorrente (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  licitacao_id uuid not null references public.licitacoes on delete cascade,
  concorrente text,
  cnpj text,
  escopo text not null default 'tecnica' check (escopo in ('tecnica','completa')),
  arquivos text[],
  resultado jsonb,              -- { resumo, parcelas[], profissionais[], achados[], indicios[], pontos_para_recurso[] }
  criado_em timestamptz not null default now()
);
alter table public.analises_concorrente enable row level security;
create policy "empresa" on public.analises_concorrente for all to authenticated
  using (empresa_id in (select public.minhas_empresas())) with check (empresa_id in (select public.minhas_empresas()));
