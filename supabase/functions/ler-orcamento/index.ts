// Lê o orçamento de um fornecedor (PDF enviado ao Storage) e devolve o preço unitário de cada item da licitação.
// Body: { "cotacao_id": "<uuid>", "caminho": "<empresa>/<cotacao>/<arquivo>.pdf" }
// Usa a API do Claude (segredo ANTHROPIC_API_KEY), que lê PDFs com texto e também digitalizados.
// Não grava nada: o app mostra o resultado para conferência antes de salvar.
import { createClient } from "npm:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { cors } from "../_shared/pncp.ts";

const MODELO = Deno.env.get("MODELO_ORCAMENTO") ?? "claude-sonnet-5-5";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const resp = (b: unknown, status = 200) => Response.json(b, { status, headers: cors });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return resp({ erro: "login necessário" }, 401);
  const chave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chave) return resp({ erro: "Leitura de PDF não configurada (falta o segredo ANTHROPIC_API_KEY no Supabase). Use Excel ou digite os preços." }, 501);

  const { cotacao_id, caminho } = await req.json().catch(() => ({}));
  const { data: cot } = await sb.from("cotacoes").select("id, empresa_id, licitacao_id").eq("id", cotacao_id).maybeSingle();
  if (!cot || !String(caminho ?? "").startsWith(cot.empresa_id + "/")) return resp({ erro: "cotação não encontrada" }, 404);
  const { data: itens } = await sb.from("itens").select("id, numero, descricao, unidade, quantidade").eq("licitacao_id", cot.licitacao_id).order("numero");
  if (!itens?.length) return resp({ erro: "Cadastre ou importe os itens da licitação antes de ler o orçamento." }, 400);

  const { data: arq, error: e1 } = await sb.storage.from("orcamentos").download(caminho);
  if (e1 || !arq) return resp({ erro: "Arquivo não encontrado no armazenamento." }, 404);
  const pdf = encodeBase64(new Uint8Array(await arq.arrayBuffer()));

  const lista = itens.map((i) => `${i.numero ?? "-"} | ${i.descricao} | ${i.unidade ?? ""} | qtd ${i.quantidade}`).join("\n");
  const pedido = `Este PDF é o orçamento de um fornecedor para uma licitação. Os itens da licitação são (número | descrição | unidade | quantidade):
${lista}

Para cada item da licitação que o orçamento cotar, encontre o PREÇO UNITÁRIO em reais. Se o orçamento só trouxer o valor total da linha, divida pela quantidade cotada. Não invente preço para item que o fornecedor não cotou.
Responda apenas com JSON, sem texto em volta, no formato:
{"fornecedor":"nome que aparece no orçamento ou null","validade":"validade da proposta ou null","itens":[{"numero":1,"preco_unit":123.45,"texto_fornecedor":"descrição como está no orçamento","certeza":"alta|media|baixa"}]}`;

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": chave, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODELO, max_tokens: 8000,
      messages: [{ role: "user", content: [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } },
        { type: "text", text: pedido },
      ] }],
    }),
    signal: AbortSignal.timeout(140_000),
  });
  if (!r.ok) return resp({ erro: `Falha na leitura do PDF (${r.status}): ${(await r.text()).slice(0, 200)}` }, 502);
  const j = await r.json();
  const texto = (j.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  let dados: any;
  try { dados = JSON.parse(texto.slice(texto.indexOf("{"), texto.lastIndexOf("}") + 1)); }
  catch { return resp({ erro: "Não consegui entender o orçamento. Confira se o PDF é legível." }, 422); }

  const porNumero = new Map(itens.map((i) => [i.numero, i.id]));
  const precos = (dados.itens ?? [])
    .filter((x: any) => porNumero.has(+x.numero) && +x.preco_unit > 0)
    .map((x: any) => ({ item_id: porNumero.get(+x.numero), preco_unit: +x.preco_unit, texto_fornecedor: x.texto_fornecedor ?? "", certeza: x.certeza ?? "media" }));
  return resp({ ok: true, fornecedor: dados.fornecedor ?? null, validade: dados.validade ?? null, precos });
});
