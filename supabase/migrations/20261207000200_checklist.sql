-- Checklist de habilitação: documentos exigidos por edital, cruzados com as certidões da empresa.

create table public.exigencias (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas on delete cascade,
  licitacao_id uuid not null references public.licitacoes on delete cascade,
  chave text not null,              -- chave do catálogo (ex.: cnd_federal, fgts, atestado)
  trecho text,                      -- trecho do edital onde a exigência foi encontrada
  origem text not null default 'auto' check (origem in ('auto','manual')),
  atendido boolean not null default false,  -- marcação manual para itens que não são certidão
  criado_em timestamptz not null default now(),
  unique (licitacao_id, chave)
);
create index on public.exigencias (empresa_id);

alter table public.licitacoes
  add column edital_lido_em timestamptz,
  add column edital_arquivo text,
  add column edital_erro text;

alter table public.exigencias enable row level security;
create policy "empresa" on public.exigencias for all to authenticated
  using (empresa_id in (select public.minhas_empresas()))
  with check (empresa_id in (select public.minhas_empresas()));
