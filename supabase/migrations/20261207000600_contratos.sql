-- Gestão de contratos: vigência, aditivos, empenhos/ordens, faturas e recebimentos, garantia.

create table public.contratos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  licitacao_id uuid references public.licitacoes on delete set null,
  numero text, orgao text, objeto text,
  valor_inicial numeric,
  inicio date, fim date,
  status text not null default 'vigente' check (status in ('vigente','suspenso','encerrado','rescindido')),
  fiscal text,                       -- gestor/fiscal do contrato no órgão
  contato text,
  garantia_tipo text, garantia_valor numeric, garantia_validade date,
  reajuste_indice text, reajuste_data date,   -- data-base do reajuste anual
  obs text,
  criado_em timestamptz not null default now()
);

create table public.contrato_aditivos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  contrato_id uuid not null references public.contratos on delete cascade,
  tipo text not null default 'prazo' check (tipo in ('prazo','valor','prazo_valor','apostilamento','reajuste')),
  numero text, data date,
  novo_fim date,                     -- nova data de término (aditivo de prazo)
  valor numeric,                     -- acréscimo (+) ou supressão (-) no valor do contrato
  descricao text
);

create table public.contrato_ordens (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  contrato_id uuid not null references public.contratos on delete cascade,
  tipo text not null default 'empenho' check (tipo in ('empenho','ordem')),
  numero text, data date, valor numeric,
  prazo_entrega date,
  status text not null default 'aberta' check (status in ('aberta','parcial','entregue','cancelada')),
  obs text
);

create table public.contrato_faturas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  contrato_id uuid not null references public.contratos on delete cascade,
  ordem_id uuid references public.contrato_ordens on delete set null,
  numero_nf text, emissao date, valor numeric,
  vencimento date,
  pago_em date, valor_pago numeric,
  obs text
);

alter table public.contratos enable row level security;
alter table public.contrato_aditivos enable row level security;
alter table public.contrato_ordens enable row level security;
alter table public.contrato_faturas enable row level security;
create policy "empresa" on public.contratos for all to authenticated
  using (empresa_id in (select public.minhas_empresas())) with check (empresa_id in (select public.minhas_empresas()));
create policy "empresa" on public.contrato_aditivos for all to authenticated
  using (empresa_id in (select public.minhas_empresas())) with check (empresa_id in (select public.minhas_empresas()));
create policy "empresa" on public.contrato_ordens for all to authenticated
  using (empresa_id in (select public.minhas_empresas())) with check (empresa_id in (select public.minhas_empresas()));
create policy "empresa" on public.contrato_faturas for all to authenticated
  using (empresa_id in (select public.minhas_empresas())) with check (empresa_id in (select public.minhas_empresas()));
