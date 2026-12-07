-- Histórico de preços vencedores (resultados por item do PNCP) e cotação com fornecedores.

create extension if not exists pg_trgm;

-- ---------- histórico de preços (base comum, escrita só pela função) ----------
create table public.resultados_itens (
  id text primary key,                 -- <compra>#<item>#<cnpj do vencedor>
  compra_id text not null,             -- numeroControlePNCP da compra
  uf text not null, municipio text, orgao text,
  objeto text, modalidade text,
  numero_item int, descricao text, unidade text,
  quantidade numeric,
  valor_unit_estimado numeric,
  valor_unit_homologado numeric,       -- o "preço campeão"
  fornecedor text, fornecedor_cnpj text,
  data_resultado date,
  atualizado_em timestamptz not null default now()
);
create index on public.resultados_itens (uf, data_resultado);
create index resultados_itens_descricao_trgm on public.resultados_itens using gin (descricao gin_trgm_ops);

-- fila de compras homologadas a detalhar (itens e vencedores)
create table public.fila_resultados (
  compra_id text primary key,
  uf text not null,
  dados jsonb not null,                -- cabeçalho da compra vindo do PNCP
  processado_em timestamptz,
  erro text,
  criado_em timestamptz not null default now()
);
create index on public.fila_resultados (processado_em) where processado_em is null;

create table public.coletas_resultados (
  uf text primary key,
  historico_desde date,                -- início do histórico longo (12 meses) pedido pelo app
  historico_ate date,                  -- até onde o histórico longo já foi percorrido
  atualizado_em timestamptz
);

alter table public.resultados_itens enable row level security;
alter table public.fila_resultados enable row level security;
alter table public.coletas_resultados enable row level security;
create policy "leitura" on public.resultados_itens for select to authenticated using (true);
create policy "leitura" on public.coletas_resultados for select to authenticated using (true);
create policy "leitura" on public.fila_resultados for select to authenticated using (true);

-- Preço de referência: vencedores de itens parecidos no PNCP (mesma UF, últimos 12 meses).
create or replace function public.preco_referencia(texto text, uf_ text default null, limite int default 30)
returns table (descricao text, unidade text, valor_unit_homologado numeric, valor_unit_estimado numeric,
               fornecedor text, orgao text, municipio text, uf text, data_resultado date, compra_id text, similaridade real)
language sql stable security invoker set search_path = public as $$
  select r.descricao, r.unidade, r.valor_unit_homologado, r.valor_unit_estimado, r.fornecedor, r.orgao, r.municipio, r.uf,
         r.data_resultado, r.compra_id, similarity(r.descricao, texto)
  from public.resultados_itens r
  where r.descricao % texto
    and (uf_ is null or r.uf = uf_)
    and r.data_resultado >= current_date - 365
    and r.valor_unit_homologado > 0
  order by similarity(r.descricao, texto) desc, r.data_resultado desc
  limit limite
$$;

-- ---------- cotação (por empresa) ----------
create table public.fornecedores (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  nome text not null, cnpj text, contato text, email text, telefone text,
  categorias text, obs text,
  criado_em timestamptz not null default now()
);

create table public.itens (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  licitacao_id uuid not null references public.licitacoes on delete cascade,
  numero int, descricao text not null, unidade text, quantidade numeric not null default 1,
  valor_unit_estimado numeric,
  unique (licitacao_id, numero)
);

create table public.cotacoes (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  licitacao_id uuid not null references public.licitacoes on delete cascade,
  fornecedor_id uuid not null references public.fornecedores on delete cascade,
  status text not null default 'pedido' check (status in ('pedido','respondida','recusou')),
  enviado_em timestamptz, prazo date, obs text,
  unique (licitacao_id, fornecedor_id)
);

create table public.cotacao_precos (
  empresa_id uuid not null references public.empresas on delete cascade,
  cotacao_id uuid not null references public.cotacoes on delete cascade,
  item_id uuid not null references public.itens on delete cascade,
  preco_unit numeric,
  primary key (cotacao_id, item_id)
);

alter table public.licitacoes add column margem numeric not null default 20;

alter table public.fornecedores enable row level security;
alter table public.itens enable row level security;
alter table public.cotacoes enable row level security;
alter table public.cotacao_precos enable row level security;
create policy "empresa" on public.fornecedores for all to authenticated
  using (empresa_id in (select public.minhas_empresas())) with check (empresa_id in (select public.minhas_empresas()));
create policy "empresa" on public.itens for all to authenticated
  using (empresa_id in (select public.minhas_empresas())) with check (empresa_id in (select public.minhas_empresas()));
create policy "empresa" on public.cotacoes for all to authenticated
  using (empresa_id in (select public.minhas_empresas())) with check (empresa_id in (select public.minhas_empresas()));
create policy "empresa" on public.cotacao_precos for all to authenticated
  using (empresa_id in (select public.minhas_empresas())) with check (empresa_id in (select public.minhas_empresas()));

-- ---------- agendamento dos resultados ----------
-- Descoberta diária (últimos 3 dias) às 7h de Brasília, e processamento da fila a cada 10 minutos.
create or replace function public.chamar_funcao(nome text, corpo jsonb)
returns void language sql security definer set search_path = public as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/' || nome,
    headers := jsonb_build_object('Content-Type','application/json',
      'Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
    body := corpo, timeout_milliseconds := 300000)
$$;
revoke execute on function public.chamar_funcao(text, jsonb) from public, anon, authenticated;

select cron.schedule('descobrir-resultados', '0 10 * * *', $$
  select public.chamar_funcao('coletar-resultados', jsonb_build_object('uf', u, 'dias', 3))
  from (select distinct unnest(ufs) u from public.filtros) s
$$);
select cron.schedule('processar-resultados', '*/10 * * * *', $$
  select public.chamar_funcao('coletar-resultados', '{}'::jsonb)
  where exists (select 1 from public.fila_resultados where processado_em is null)
$$);
