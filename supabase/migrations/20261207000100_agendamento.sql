-- Agendamento da coleta do PNCP: 6h e 18h (horário de Brasília = 9h e 21h UTC).
-- Antes de rodar, guarde no Vault a URL do projeto e a service role key:
--   select vault.create_secret('https://SEU-PROJETO.supabase.co', 'project_url');
--   select vault.create_secret('SUA_SERVICE_ROLE_KEY', 'service_role_key');
-- Faz uma chamada por UF, para cada chamada caber no tempo limite da Edge Function.

create or replace function public.agendar_coleta_pncp()
returns void language plpgsql security definer set search_path = public as $$
declare u text;
begin
  for u in select distinct unnest(ufs) from public.filtros loop
    perform net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/coletar-pncp',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
      ),
      body := jsonb_build_object('ufs', jsonb_build_array(u)),
      timeout_milliseconds := 300000
    );
  end loop;
end $$;

revoke execute on function public.agendar_coleta_pncp() from public, anon, authenticated;

select cron.schedule('coleta-pncp', '0 9,21 * * *', $$ select public.agendar_coleta_pncp() $$);
