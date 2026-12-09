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
  migrations/20261209000000_tipos_concorrente.sql  filtro por tipo de serviço, dossiê e análise de concorrentes
  functions/dossie-concorrente/index.ts      cadastro do CNPJ e licitações vencidas pelo concorrente
  functions/analisar-documentos/index.ts     análise da qualificação técnica do concorrente (API do Claude)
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
- **Tipo de serviço e descrição:** Oportunidades, Preços PNCP e Concorrentes filtram por tipo de serviço (concreto, pavimentação, obras, drenagem, pré-moldados, terraplenagem, materiais, locação de máquinas, manutenção predial) e por texto livre na descrição. Os tipos ficam na constante `TIPOS` do app e podem ser ajustados.
- **Concorrentes:** quem mais vence itens parecidos no estado (vitórias, órgãos, valor ganho, participação e desconto mediano), a partir do histórico de resultados do PNCP. Clicando num concorrente abre o **dossiê**: dados públicos do CNPJ (situação, capital social, porte, idade, CNAEs, sócios), licitações que venceu e os documentos que o PNCP publica dessas compras.
- **Qualificação técnica dos concorrentes:** dentro da licitação, o usuário envia os PDFs que o concorrente apresentou (baixados do portal da licitação) e, se quiser, o edital. A função `analisar-documentos` lê a seção de qualificação técnica do edital (do PNCP ou do PDF enviado) e confere tudo o que o art. 67 da Lei 14.133 permite exigir: registro no CREA/CAU, responsáveis técnicos, CATs, atestados contra as quantidades mínimas das parcelas de maior relevância, vínculo do profissional, visita técnica, equipe, equipamentos e certificações, além de indícios a conferir (atestado anterior à abertura do CNPJ, serviço fora do CNAE etc.). Opcionalmente cobre também a habilitação jurídica, fiscal e econômica. O resultado vira um quadro por parcela e por exigência, e o botão "Usar no recurso" preenche as razões do recurso. Precisa do segredo `ANTHROPIC_API_KEY`.
- **Impugnação, esclarecimento, recurso e contrarrazões:** modelos preenchidos com os dados da licitação e da empresa (e com as exigências pendentes do checklist), prazo calculado em dias úteis pela Lei 14.133 (arts. 164 e 165), edição livre e PDF pronto para protocolar. São modelos: revisar antes de usar.
- **Placar:** disputadas, ganhas, perdidas, taxa de sucesso, valor ganho, quanto nosso preço ficou acima do vencedor, resultados por mês e por órgão e os motivos das perdas.
- **Agenda:** endereço secreto de calendário por empresa para assinar no Google Agenda (sessões, prazos de impugnação e recurso, certidões, contratos, entregas e NFs), além do botão "adicionar ao Google Agenda" em cada compromisso.
- Fonte: API pública de consulta do PNCP (`/api/consulta/v1/contratacoes/proposta`), modalidades concorrência, pregão (eletrônico e presencial) e dispensa.

## Implantação

1. Criar um projeto no Supabase (região São Paulo).
2. Rodar as migrations (`supabase db push`, ou colar os SQL no SQL Editor, na ordem).
3. Guardar no Vault a URL do projeto e a service role key (ver comentário no início de `20261207000100_agendamento.sql`).
4. Publicar as funções: `supabase functions deploy` (coletar-pncp, analisar-edital, coletar-resultados, importar-itens, ler-orcamento, dossie-concorrente, analisar-documentos).
   A função `agenda` precisa ser publicada sem verificação de login: `supabase functions deploy agenda --no-verify-jwt`.
   Para ler orçamentos em PDF e analisar a documentação dos concorrentes: `supabase secrets set ANTHROPIC_API_KEY=...` (sem ela, use Excel ou digite os preços; a análise de concorrentes fica indisponível).
5. Em Authentication > URL Configuration, colocar a URL onde o app vai ficar.
6. Preencher `web/config.js` e publicar a pasta `web/` em qualquer hospedagem estática (Vercel, Netlify, Cloudflare Pages ou GitHub Pages).

## Escopo por etapas

**Etapa 1 (definida em 08/12/2026 como a primeira entrega para a Concreto Forte):** tudo o que está descrito em "Como funciona": oportunidades do PNCP por estado, licitações com prazos e status, certidões, checklist de habilitação, preço campeão, cotação com fornecedores e upload de orçamentos, proposta em PDF/Excel, contratos, concorrentes com dossiê e análise da qualificação técnica, filtro por tipo de serviço, peças (impugnação/recurso), placar e agenda.

### Pendências para concluir a Etapa 1
- Criar o projeto no Supabase, rodar as migrations e publicar as funções.
- Configurar o Vault (URL do projeto e service role key) para os agendamentos.
- Publicar o app (pasta `web/`) numa hospedagem estática e preencher `config.js`.
- Segredo `ANTHROPIC_API_KEY` para ler orçamentos em PDF e analisar a qualificação técnica dos concorrentes.
- Testar com dados reais: leitura de editais do PNCP, histórico de preços, leitura de orçamentos em PDF, a agenda no Google Agenda e a análise de qualificação técnica com documentos reais de um concorrente.
- Cadastrar a Concreto Forte (empresa, usuários, estados, certidões e fornecedores).
- Decidir se o repositório fica privado.

**Próximas etapas (a definir com o cliente):** alertas por e-mail ou WhatsApp, resumo do edital com IA, convite de outros usuários para a mesma empresa, planos e cobrança recorrente.
