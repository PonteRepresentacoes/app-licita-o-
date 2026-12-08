# Gestão de Licitações (Supabase)

App para acompanhar licitações públicas: oportunidades coletadas do PNCP por estado, cadastro de licitações com prazos e status, propostas e cofre de certidões com aviso de vencimento. Cliente piloto: Concreto Forte.

## Estrutura

```
supabase/
  migrations/20261207000000_inicial.sql      tabelas, RLS e função criar_empresa
  migrations/20261207000100_agendamento.sql  coleta automática às 6h e 18h (pg_cron)
  migrations/20261207000200_checklist.sql    checklist de habilitação por edital
  functions/coletar-pncp/index.ts            Edge Function que busca o PNCP por UF
  functions/analisar-edital/index.ts         lê o PDF do edital e lista os documentos exigidos
  migrations/20261207000300_precos_cotacao.sql   histórico de preços, fornecedores, itens e cotações
  migrations/20261207000400_storage_orcamentos.sql  bucket privado para os orçamentos
  functions/coletar-resultados/index.ts      preços vencedores por item (PNCP)
  functions/importar-itens/index.ts          itens do edital (PNCP)
  functions/ler-orcamento/index.ts           lê orçamento em PDF com a API do Claude
  migrations/20261207000500_proposta.sql     margem por item, dados da empresa e da proposta
  migrations/20261207000600_contratos.sql    contratos, aditivos, empenhos/ordens e faturas
  migrations/20261207000700_concorrentes_placar_agenda.sql
  functions/agenda/index.ts                  calendário iCal da empresa (Google Agenda)
  functions/_shared/catalogo.ts              catálogo de documentos de habilitação
  functions/_shared/pncp.ts                  utilitários do PNCP
web/
  index.html   app (HTML único, supabase-js via CDN)
  config.js    URL e chave pública do projeto
```

## Como funciona

- Cada empresa (cliente do SaaS) tem seus usuários, licitações, certidões e filtro (estados, palavras-chave, valor mínimo). As regras RLS isolam os dados de cada empresa.
- A tabela `oportunidades` é comum a todos: guarda os editais com proposta aberta no PNCP. Só a Edge Function escreve nela.
- O usuário escolhe os estados na aba Oportunidades. Ao salvar um estado novo, o app chama a coleta na hora. Depois, o agendamento atualiza todos os estados usados por alguma empresa duas vezes por dia.
- **Checklist de habilitação:** em cada licitação vinda do PNCP, o botão "Ler edital do PNCP" baixa o PDF do edital, procura a seção de habilitação e lista os documentos exigidos (CNDs, FGTS, CNDT, balanço, CREA/CAU, atestados, garantia, visita técnica etc.). Cada item é cruzado com o cofre de certidões: OK, vence antes da sessão, vencida ou faltando. Itens que não são certidão (garantia, visita, declarações) são marcados à mão. Editais digitalizados (só imagem) não têm texto: nesse caso as exigências são adicionadas manualmente.
- **Preço campeão (aba Preços PNCP):** guarda o preço unitário que venceu cada item das licitações homologadas, com o vencedor. A busca por descrição mostra a mediana, o menor preço e o desconto típico sobre o estimado, por estado e nos últimos 12 meses. A coleta diária pega os últimos 3 dias; o botão "Carregar histórico de 12 meses" faz a carga inicial de um estado, e a fila segue sendo processada a cada 10 minutos.
- **Cotação:** cadastro de fornecedores; itens do edital importados do PNCP (ou digitados); pedido de preço pronto para copiar no e-mail ou WhatsApp; orçamento carregado em **Excel/CSV** (lido no navegador) ou **PDF** (lido pela função `ler-orcamento`), sempre com uma tela de conferência antes de salvar. A grade destaca o **campeão** de cada item (menor preço entre os fornecedores) e mostra ao lado o preço campeão do PNCP. A proposta usa o campeão de cada item mais a margem (geral da licitação ou própria de cada item), avisa itens acima do estimado do edital, grava o total na licitação e sai pronta para envio em **PDF** (com cabeçalho da empresa, valor por extenso, validade, prazo e assinatura) ou **Excel**.
- **Contratos:** criados a partir da licitação ganha (ou à mão). Cada contrato tem vigência, valor com aditivos, garantia, data-base de reajuste, empenhos e ordens de fornecimento, notas fiscais e recebimentos. Mostra empenhado, faturado, recebido, a receber e saldo a executar, e alerta fim de vigência (90 dias), garantia vencendo, aniversário de reajuste, entregas próximas e NF em atraso, também no painel.
- **Concorrentes:** quem mais vence itens parecidos no estado (vitórias, órgãos, valor ganho, participação e desconto mediano), a partir do histórico de resultados do PNCP.
- **Impugnação, esclarecimento, recurso e contrarrazões:** modelos preenchidos com os dados da licitação e da empresa (e com as exigências pendentes do checklist), prazo calculado em dias úteis pela Lei 14.133 (arts. 164 e 165), edição livre e PDF pronto para protocolar. São modelos: revisar antes de usar.
- **Placar:** disputadas, ganhas, perdidas, taxa de sucesso, valor ganho, quanto nosso preço ficou acima do vencedor, resultados por mês e por órgão e os motivos das perdas.
- **Agenda:** endereço secreto de calendário por empresa para assinar no Google Agenda (sessões, prazos de impugnação e recurso, certidões, contratos, entregas e NFs), além do botão "adicionar ao Google Agenda" em cada compromisso.
- Fonte: API pública de consulta do PNCP (`/api/consulta/v1/contratacoes/proposta`), modalidades concorrência, pregão (eletrônico e presencial) e dispensa.

## Implantação

1. Criar um projeto no Supabase (região São Paulo).
2. Rodar as migrations (`supabase db push`, ou colar os SQL no SQL Editor, na ordem).
3. Guardar no Vault a URL do projeto e a service role key (ver comentário no início de `20261207000100_agendamento.sql`).
4. Publicar as funções: `supabase functions deploy` (coletar-pncp, analisar-edital, coletar-resultados, importar-itens, ler-orcamento).
   A função `agenda` precisa ser publicada sem verificação de login: `supabase functions deploy agenda --no-verify-jwt`.
   Para ler orçamentos em PDF: `supabase secrets set ANTHROPIC_API_KEY=...` (opcional; sem ela, use Excel ou digite os preços).
5. Em Authentication > URL Configuration, colocar a URL onde o app vai ficar.
6. Preencher `web/config.js` e publicar a pasta `web/` em qualquer hospedagem estática (Vercel, Netlify, Cloudflare Pages ou GitHub Pages).

## Escopo por etapas

**Etapa 1 (definida em 08/12/2026 como a primeira entrega para a Concreto Forte):** tudo o que está descrito em "Como funciona": oportunidades do PNCP por estado, licitações com prazos e status, certidões, checklist de habilitação, preço campeão, cotação com fornecedores e upload de orçamentos, proposta em PDF/Excel, contratos, concorrentes, peças (impugnação/recurso), placar e agenda.

### Pendências para concluir a Etapa 1
- Criar o projeto no Supabase, rodar as migrations e publicar as funções.
- Configurar o Vault (URL do projeto e service role key) para os agendamentos.
- Publicar o app (pasta `web/`) numa hospedagem estática e preencher `config.js`.
- Opcional: segredo `ANTHROPIC_API_KEY` para ler orçamentos em PDF.
- Testar com dados reais: leitura de editais do PNCP, histórico de preços, leitura de orçamentos em PDF e a agenda no Google Agenda.
- Cadastrar a Concreto Forte (empresa, usuários, estados, certidões e fornecedores).
- Decidir se o repositório fica privado.

**Próximas etapas (a definir com o cliente):** alertas por e-mail ou WhatsApp, resumo do edital com IA, convite de outros usuários para a mesma empresa, planos e cobrança recorrente.
