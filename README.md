# Gestão de Licitações (Supabase)

App para acompanhar licitações públicas: oportunidades coletadas do PNCP por estado, cadastro de licitações com prazos e status, propostas e cofre de certidões com aviso de vencimento. Cliente piloto: Concreto Forte.

## Estrutura

```
supabase/
  migrations/20261207000000_inicial.sql      tabelas, RLS e função criar_empresa
  migrations/20261207000100_agendamento.sql  coleta automática às 6h e 18h (pg_cron)
  functions/coletar-pncp/index.ts            Edge Function que busca o PNCP por UF
web/
  index.html   app (HTML único, supabase-js via CDN)
  config.js    URL e chave pública do projeto
```

## Como funciona

- Cada empresa (cliente do SaaS) tem seus usuários, licitações, certidões e filtro (estados, palavras-chave, valor mínimo). As regras RLS isolam os dados de cada empresa.
- A tabela `oportunidades` é comum a todos: guarda os editais com proposta aberta no PNCP. Só a Edge Function escreve nela.
- O usuário escolhe os estados na aba Oportunidades. Ao salvar um estado novo, o app chama a coleta na hora. Depois, o agendamento atualiza todos os estados usados por alguma empresa duas vezes por dia.
- Fonte: API pública de consulta do PNCP (`/api/consulta/v1/contratacoes/proposta`), modalidades concorrência, pregão (eletrônico e presencial) e dispensa.

## Implantação

1. Criar um projeto no Supabase (região São Paulo).
2. Rodar as migrations (`supabase db push`, ou colar os SQL no SQL Editor, na ordem).
3. Guardar no Vault a URL do projeto e a service role key (ver comentário no início de `20261207000100_agendamento.sql`).
4. Publicar a função: `supabase functions deploy coletar-pncp`.
5. Em Authentication > URL Configuration, colocar a URL onde o app vai ficar.
6. Preencher `web/config.js` e publicar a pasta `web/` em qualquer hospedagem estática (Vercel, Netlify, Cloudflare Pages ou GitHub Pages).

## Próximos passos do MVP

- Alerta por e-mail ou WhatsApp quando entrar edital novo no filtro.
- Convidar outros usuários para a mesma empresa.
- Planos e cobrança recorrente.
