-- Proposta comercial: margem por item, dados da empresa e condições da proposta.

alter table public.itens add column margem numeric;   -- null = usa a margem geral da licitação

alter table public.empresas
  add column cnpj text,
  add column endereco text,
  add column telefone text,
  add column email text,
  add column responsavel text,
  add column cargo text;

alter table public.licitacoes
  add column proposta_validade_dias int not null default 60,
  add column proposta_prazo_entrega text,
  add column proposta_condicoes text;
