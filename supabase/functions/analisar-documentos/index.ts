// Analisa a documentação de um concorrente numa licitação, com foco em TODA a qualificação técnica
// (Lei 14.133/2021, art. 67): registro no conselho, responsável técnico, CATs, atestados e quantitativos
// mínimos das parcelas de maior relevância, vínculo do profissional, visita técnica, equipe, equipamentos
// e certificações. Opcionalmente cobre também a habilitação jurídica, fiscal/trabalhista e econômica.
// Usa a API do Claude (segredo ANTHROPIC_API_KEY).
// Body: { licitacao_id, concorrente, cnpj?, escopo?: "tecnica" | "completa", caminhos: [...], edital?: "<caminho do edital/TR no Storage>" }
import { createClient } from "npm:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { extractText, getDocumentProxy } from "npm:unpdf@0.12.1";
import { cors } from "../_shared/pncp.ts";
import { CATALOGO } from "../_shared/catalogo.ts";

const MODELO = Deno.env.get("MODELO_ANALISE") ?? "claude-sonnet-5-5";
const MAX_TOTAL = 28 * 1024 * 1024;
const TECNICAS = new Set(["crea", "atestado", "visita"]);

function trechoSimples(texto: string) {
  const i = texto.search(/qualifica[çc][ãa]o t[ée]cnica/i);
  return i < 0 ? "" : texto.slice(Math.max(0, i - 300), i + 15_000);
}

// Recorta do edital o trecho de qualificação técnica (e das parcelas de maior relevância).
function trechoTecnico(texto: string): string {
  // mesmo comprimento do texto original (só tira acentos), para recortar pelos mesmos índices
  const n = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (n.length !== texto.length) return trechoSimples(texto);
  const pedacos: string[] = [];
  const re = /qualificacao tecnica|capacidade tecnic|parcelas? de maior relevancia|acervo tecnico|atestados? de capacidade/g;
  let m: RegExpExecArray | null, ate = -1;
  while ((m = re.exec(n)) && pedacos.join("").length < 18_000) {
    if (m.index < ate) continue;
    const ini = Math.max(0, m.index - 300); ate = Math.min(n.length, m.index + 4_000);
    pedacos.push(texto.slice(ini, ate));
  }
  return pedacos.join("\n[...]\n");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const resp = (b: unknown, status = 200) => Response.json(b, { status, headers: cors });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return resp({ erro: "login necessário" }, 401);
  const chave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chave) return resp({ erro: "Análise de documentos não configurada (falta o segredo ANTHROPIC_API_KEY no Supabase)." }, 501);

  const { licitacao_id, concorrente, cnpj: cnpjBruto, escopo: esc, caminhos, edital } = await req.json().catch(() => ({}));
  const escopo = esc === "completa" ? "completa" : "tecnica";
  const { data: lic } = await sb.from("licitacoes").select("*").eq("id", licitacao_id).maybeSingle();
  if (!lic) return resp({ erro: "licitação não encontrada" }, 404);
  const meu = (c: unknown) => String(c).startsWith(lic.empresa_id + "/");
  const arquivos = (Array.isArray(caminhos) ? caminhos : []).filter(meu).slice(0, 10);
  if (!arquivos.length) return resp({ erro: "Envie pelo menos um PDF do concorrente." }, 400);

  // Exigências já identificadas no checklist da licitação
  const { data: ex } = await sb.from("exigencias").select("chave, trecho").eq("licitacao_id", lic.id);
  const lista = (ex ?? []).filter((e) => escopo === "completa" || TECNICAS.has(e.chave)).map((e) => {
    const c = CATALOGO.find((x) => x.chave === e.chave);
    return `- ${c?.nome ?? e.chave}${e.trecho ? ` (edital: ${e.trecho.slice(0, 400)})` : ""}`;
  }).join("\n");

  const conteudo: any[] = [];
  let total = 0;
  const anexar = async (c: string, titulo: string) => {
    const { data: arq } = await sb.storage.from("orcamentos").download(c);
    if (!arq) return null;
    const b = new Uint8Array(await arq.arrayBuffer());
    total += b.byteLength;
    if (total > MAX_TOTAL) throw new Error("Os arquivos somam mais de 28 MB. Envie menos documentos por vez.");
    conteudo.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: encodeBase64(b) }, title: titulo });
    return b;
  };

  // Regras do edital: o trecho técnico do edital/TR (enviado pelo usuário ou baixado do PNCP)
  let regrasEdital = "", fonteEdital = "";
  try {
    let buf: Uint8Array | null = null;
    if (edital && meu(edital)) {
      const { data: arq } = await sb.storage.from("orcamentos").download(edital);
      if (arq) { buf = new Uint8Array(await arq.arrayBuffer()); fonteEdital = "edital enviado pelo usuário"; }
    } else {
      const m = /^(\d{14})-\d+-(\d+)\/(\d{4})$/.exec(lic.pncp_id ?? "");
      if (m) {
        const r = await fetch(`https://pncp.gov.br/api/pncp/v1/orgaos/${m[1]}/compras/${m[3]}/${+m[2]}/arquivos`, { signal: AbortSignal.timeout(20_000) });
        if (r.ok) {
          const pdfs = ((await r.json()) as any[]).filter((a) => a.statusAtivo !== false && /\.pdf$/i.test(a.titulo ?? ""));
          const ed = pdfs.find((a) => /edital/i.test(a.tipoDocumentoNome ?? "")) ?? pdfs[0];
          if (ed) {
            const p = await fetch(ed.url, { signal: AbortSignal.timeout(40_000) });
            if (p.ok) { buf = new Uint8Array(await p.arrayBuffer()); fonteEdital = "edital publicado no PNCP"; }
          }
        }
      }
    }
    if (buf && buf.byteLength < 30 * 1024 * 1024) {
      const { text } = await extractText(await getDocumentProxy(buf), { mergePages: true });
      const texto = Array.isArray(text) ? text.join("\n") : text;
      regrasEdital = trechoTecnico(texto);
      // Edital digitalizado (sem texto): manda o próprio PDF, se couber
      if (!regrasEdital && texto.replace(/\s/g, "").length < 500 && buf.byteLength < 8 * 1024 * 1024) {
        total += buf.byteLength;
        conteudo.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: encodeBase64(buf) }, title: "EDITAL (regras da licitação)" });
        regrasEdital = "(edital anexado como 'EDITAL (regras da licitação)': leia nele a seção de qualificação técnica)";
      }
    }
  } catch { /* segue sem o edital */ }

  // Cadastro público do concorrente (cache do dossiê), útil para cruzar datas e atividades
  const cnpj = String(cnpjBruto ?? "").replace(/\D/g, "");
  let cadastro = "";
  if (cnpj.length === 14) {
    const { data: cad } = await sb.from("cadastro_cnpj").select("dados").eq("cnpj", cnpj).maybeSingle();
    const d: any = cad?.dados;
    if (d) cadastro = `Cadastro na Receita: ${d.razao_social}, aberta em ${d.abertura}, capital social ${d.capital_social}, CNAE principal ${d.cnae}; secundários: ${(d.cnaes_secundarios ?? []).slice(0, 12).join("; ")}; sócios: ${(d.socios ?? []).map((s: any) => s.nome).join("; ")}.`;
  }

  try { for (const c of arquivos) await anexar(c, c.split("/").pop()!.replace(/^\d+-/, "")); }
  catch (e) { return resp({ erro: (e as Error).message }, 413); }

  const sessao = lic.sessao ? String(lic.sessao).slice(0, 10) : "não informada";
  conteudo.push({ type: "text", text: `Você é um analista de licitações de obras e serviços de engenharia ajudando uma empresa a verificar a documentação de um concorrente numa licitação pública brasileira (Lei 14.133/2021).
Licitação: ${lic.modalidade ?? ""} ${lic.edital ?? ""} — ${lic.orgao ?? ""}. Objeto: ${lic.objeto ?? ""}.
Data da sessão: ${sessao}. Concorrente analisado: ${concorrente || "não informado"}${cnpj ? ` (CNPJ ${cnpj})` : ""}.
${cadastro}

REGRAS DO EDITAL PARA QUALIFICAÇÃO TÉCNICA${fonteEdital ? ` (${fonteEdital})` : ""}:
${regrasEdital || "(trecho do edital indisponível: use os itens do checklist abaixo e, na falta deles, o art. 67 da Lei 14.133/2021, e diga em 'resumo' que as quantidades mínimas não puderam ser conferidas contra o edital)"}

Exigências marcadas no checklist da licitação:
${lista || "(nenhuma)"}

Os demais PDFs anexados são os documentos apresentados pelo concorrente. Faça a análise COMPLETA da qualificação técnica, item por item:
1. Registro da empresa no conselho (CREA/CAU ou outro exigido): certidão válida na data da sessão, situação regular, atividades e objeto compatíveis.
2. Responsável(is) técnico(s): nome, título profissional e atribuições compatíveis com o objeto, registro ativo, se consta na certidão da empresa.
3. Capacidade técnico-profissional: CATs (Certidões de Acervo Técnico) em nome do profissional, com atestado registrado, cobrindo cada parcela de maior relevância.
4. Capacidade técnico-operacional: atestados em nome da EMPRESA, quantidades atingidas versus quantidades mínimas exigidas para cada parcela de maior relevância (some atestados só se o edital permitir), características e prazos compatíveis.
5. Qualidade dos atestados: emitente identificado (órgão ou empresa, CNPJ, signatário e cargo), contrato/período/local, assinatura, registro no conselho quando exigido.
6. Vínculo do profissional com a licitante (sócio, CTPS, contrato de prestação de serviço ou declaração de contratação futura, conforme o edital).
7. Visita técnica ou declaração de conhecimento das condições do local.
8. Equipe técnica, instalações, máquinas e equipamentos, e declarações de disponibilidade, quando exigidos.
9. Certificações, licenças ou registros específicos exigidos (ex.: PBQP-H, ISO, licença ambiental), se houver.
10. Indícios a conferir: atestado com data anterior à abertura do CNPJ, serviço fora das atividades (CNAE) da empresa, atestado emitido por empresa ligada aos sócios, quantidades incoerentes com o porte, profissional que é RT de muitas empresas, documentos que se contradizem.
${escopo === "completa" ? "Depois, analise também a habilitação jurídica, fiscal, social e trabalhista e a econômico-financeira (validade das certidões na data da sessão, índices contábeis, patrimônio/capital mínimo, coerência de CNPJ e razão social entre os documentos).\n" : ""}
Seja factual: só aponte falha que você consegue mostrar (cite arquivo e página). Exigência que o edital não faz não é falha. Se não der para concluir, use "duvida".
Responda apenas com JSON, sem texto em volta:
{"resumo":"3 a 5 frases com a conclusão sobre a qualificação técnica",
"parcelas":[{"parcela":"serviço de maior relevância","exigido":"quantidade mínima e unidade, ou '-'","apresentado":"quantidade somada e unidade","documentos":"quais atestados/CATs","situacao":"ok|falha|duvida|ausente"}],
"profissionais":[{"nome":"","titulo":"","registro":"nº e conselho","vinculo":"forma de vínculo ou 'não comprovado'","cats":"CATs apresentadas"}],
"achados":[{"grupo":"Técnica|Jurídica|Fiscal e trabalhista|Econômico-financeira","exigencia":"nome","situacao":"ok|falha|duvida|ausente","detalhe":"o que foi visto","onde":"arquivo e página"}],
"indicios":["ponto a conferir, com o documento"],
"pontos_para_recurso":["argumento objetivo, com a base no edital ou na lei"]}` });

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": chave, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODELO, max_tokens: 12000, messages: [{ role: "user", content: conteudo }] }),
    signal: AbortSignal.timeout(140_000),
  });
  if (!r.ok) return resp({ erro: `Falha na análise (${r.status}): ${(await r.text()).slice(0, 200)}` }, 502);
  const j = await r.json();
  const texto = (j.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  let resultado: any;
  try { resultado = JSON.parse(texto.slice(texto.indexOf("{"), texto.lastIndexOf("}") + 1)); }
  catch { return resp({ erro: "Não consegui interpretar a análise. Tente de novo com menos arquivos." }, 422); }
  resultado.edital = fonteEdital || null;

  const { data: salvo, error } = await sb.from("analises_concorrente").insert({
    empresa_id: lic.empresa_id, licitacao_id: lic.id, concorrente: concorrente || null, cnpj: cnpj || null,
    escopo, arquivos, resultado,
  }).select().single();
  if (error) return resp({ erro: error.message }, 500);
  return resp({ ok: true, analise: salvo });
});
