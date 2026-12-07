-- Gestão de Licitações: esquema inicial
-- Empresas (clientes do SaaS), membros, licitações, certidões, filtros
-- e a base global de oportunidades coletadas do PNCP.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------- empresas e membros ----------
create table public.empresas (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  criado_em timestamptz not null default now()
);

create table public.membros (
  empresa_id uuid not null references public.empresas on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  papel text not null default 'admin' check (papel in ('admin','membro')),
  criado_em timestamptz not null default now(),
  primary key (empresa_id, user_id)
);

create or replace function public.minhas_empresas()
returns setof uuid language sql stable security definer set search_path = public as $$
  select empresa_id from public.membros where user_id = auth.uid()
$$;

-- ---------- dados de cada empresa ----------
create table public.licitacoes (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  pncp_id text,
  orgao text, edital text, objeto text, modalidade text, portal text, uf text, link text,
  status text not null default 'analise'
    check (status in ('analise','participar','enviada','disputa','ganha','perdida','desistencia')),
  responsavel text,
  valor_estimado numeric, valor_proposto numeric,
  sessao timestamp, esclarecimento timestamp, impugnacao timestamp, docs timestamp, recurso timestamp,
  vencedor text, valor_vencedor numeric,
  obs text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index on public.licitacoes (empresa_id, sessao);

create table public.certidoes (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  nome text not null, emissor text,
  emissao date, validade date,
  obs text,
  atualizado_em timestamptz not null default now()
);
create index on public.certidoes (empresa_id, validade);

create table public.filtros (
  empresa_id uuid primary key references public.empresas on delete cascade,
  palavras text not null default '',
  ufs text[] not null default '{}',
  valor_min numeric not null default 0,
  atualizado_em timestamptz not null default now()
);

-- ---------- base global do PNCP ----------
create table public.oportunidades (
  id text primary key,               -- numeroControlePNCP
  uf text not null,
  municipio text, orgao text, cnpj text,
  objeto text,
  modalidade text, modalidade_id int,
  valor numeric,
  abertura timestamp, encerramento timestamp,
  link text, numero text, situacao text,
  publicado_em timestamp,
  atualizado_em timestamptz not null default now()
);
create index on public.oportunidades (uf, encerramento);

create table public.oportunidades_descartadas (
  empresa_id uuid not null references public.empresas on delete cascade,
  oportunidade_id text not null references public.oportunidades on delete cascade,
  primary key (empresa_id, oportunidade_id)
);

create table public.coletas (
  uf text primary key,
  atualizado_em timestamptz,
  total int,
  erro text
);

-- ---------- criar empresa no primeiro acesso ----------
create or replace function public.criar_empresa(nome text, ufs text[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare novo uuid;
begin
  if auth.uid() is null then raise exception 'login necessário'; end if;
  insert into empresas (nome) values (nome) returning id into novo;
  insert into membros (empresa_id, user_id, papel) values (novo, auth.uid(), 'admin');
  insert into filtros (empresa_id, ufs, palavras) values (novo, ufs,
    'concreto, cimento, pavimenta, asfalt, calcada, meio-fio, drenagem, obras, obra de, construcao, engenharia, estacionamento, edificacao, estradas');
  return novo;
end $$;

-- ---------- segurança (RLS) ----------
alter table public.empresas enable row level security;
alter table public.membros enable row level security;
alter table public.licitacoes enable row level security;
alter table public.certidoes enable row level security;
alter table public.filtros enable row level security;
alter table public.oportunidades enable row level security;
alter table public.oportunidades_descartadas enable row level security;
alter table public.coletas enable row level security;

create policy "ver minha empresa" on public.empresas for select to authenticated
  using (id in (select public.minhas_empresas()));
create policy "editar minha empresa" on public.empresas for update to authenticated
  using (id in (select public.minhas_empresas()));
create policy "ver meus vínculos" on public.membros for select to authenticated
  using (user_id = auth.uid());

create policy "empresa" on public.licitacoes for all to authenticated
  using (empresa_id in (select public.minhas_empresas()))
  with check (empresa_id in (select public.minhas_empresas()));
create policy "empresa" on public.certidoes for all to authenticated
  using (empresa_id in (select public.minhas_empresas()))
  with check (empresa_id in (select public.minhas_empresas()));
create policy "empresa" on public.filtros for all to authenticated
  using (empresa_id in (select public.minhas_empresas()))
  with check (empresa_id in (select public.minhas_empresas()));
create policy "empresa" on public.oportunidades_descartadas for all to authenticated
  using (empresa_id in (select public.minhas_empresas()))
  with check (empresa_id in (select public.minhas_empresas()));

-- oportunidades e coletas: leitura para quem tem login; escrita só pela função (service role)
create policy "leitura" on public.oportunidades for select to authenticated using (true);
create policy "leitura" on public.coletas for select to authenticated using (true);
