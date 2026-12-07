-- Bucket privado para os orçamentos (PDF/Excel) enviados pelos fornecedores.
-- Caminho dos arquivos: <empresa_id>/<cotacao_id>/<nome do arquivo>
insert into storage.buckets (id, name, public, file_size_limit)
values ('orcamentos', 'orcamentos', false, 31457280)
on conflict (id) do nothing;

create policy "orcamentos da empresa: ler" on storage.objects for select to authenticated
  using (bucket_id = 'orcamentos' and (storage.foldername(name))[1]::uuid in (select public.minhas_empresas()));
create policy "orcamentos da empresa: enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'orcamentos' and (storage.foldername(name))[1]::uuid in (select public.minhas_empresas()));
create policy "orcamentos da empresa: apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'orcamentos' and (storage.foldername(name))[1]::uuid in (select public.minhas_empresas()));

alter table public.cotacoes add column arquivo text;  -- caminho do último orçamento enviado
