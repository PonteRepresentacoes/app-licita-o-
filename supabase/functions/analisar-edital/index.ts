// Lê o edital de uma licitação acompanhada (via PNCP), encontra os documentos de habilitação exigidos
// e grava em public.exigencias. Body: { "licitacao_id": "<uuid>" }
import { createClient } from "npm:@supabase/supabase-js@2";
import { extractText, getDocumentProxy } from "npm:unpdf@0.12.1";
import { detectar } from "../_shared/catalogo.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const MAX_BYTES = 30 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const resp = (b: unknown, status = 200) => Response.json(b, { status, headers: cors });

  // Cliente com o login do usuário: as regras RLS garantem que a licitação é da empresa dele.
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return resp({ erro: "login necessário" }, 401);

  const { licitacao_id } = await req.json().catch(() => ({}));
  const { data: lic } = await sb.from("licitacoes").select("id, empresa_id, pncp_id").eq("id", licitacao_id).maybeSingle();
  if (!lic) return resp({ erro: "licitação não encontrada" }, 404);

  const m = /^(\d{14})-\d+-(\d+)\/(\d{4})$/.exec(lic.pncp_id ?? "");
  if (!m) return resp({ erro: "Esta licitação não veio do PNCP. Marque as exigências manualmente." }, 400);
  const [, cnpj, seq, ano] = m;

  const falhar = async (msg: string) => {
    await sb.from("licitacoes").update({ edital_erro: msg }).eq("id", lic.id);
    return resp({ erro: msg }, 422);
  };

  try {
    const base = `https://pncp.gov.br/api/pncp/v1/orgaos/${cnpj}/compras/${ano}/${+seq}/arquivos`;
    const lista = await fetch(base, { signal: AbortSignal.timeout(30_000) });
    if (!lista.ok) return await falhar(`PNCP respondeu ${lista.status} ao listar os arquivos`);
    const arquivos = (await lista.json()) as any[];
    const ativos = arquivos.filter((a) => a.statusAtivo !== false);
    const pdfs = ativos.filter((a) => /\.pdf$/i.test(a.titulo ?? ""));
    const edital = pdfs.find((a) => /edital/i.test(a.tipoDocumentoNome ?? "")) ?? pdfs[0];
    if (!edital) return await falhar("Nenhum edital em PDF publicado no PNCP para esta compra.");

    const r = await fetch(edital.url, { signal: AbortSignal.timeout(90_000) });
    if (!r.ok) return await falhar(`PNCP respondeu ${r.status} ao baixar o edital`);
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) return await falhar("Edital grande demais para leitura automática.");

    const pdf = await getDocumentProxy(buf);
    const { text } = await extractText(pdf, { mergePages: true });
    const texto = Array.isArray(text) ? text.join("\n") : text;
    if (texto.replace(/\s/g, "").length < 500) {
      return await falhar("O edital parece ser digitalizado (imagem), sem texto para ler. Marque as exigências manualmente.");
    }

    const achados = detectar(texto);
    // Troca só as exigências automáticas; as manuais ficam.
    await sb.from("exigencias").delete().eq("licitacao_id", lic.id).eq("origem", "auto");
    const { data: manuais } = await sb.from("exigencias").select("chave").eq("licitacao_id", lic.id);
    const jaTem = new Set((manuais ?? []).map((x) => x.chave));
    const novas = achados.filter((a) => !jaTem.has(a.chave)).map((a) => ({
      empresa_id: lic.empresa_id, licitacao_id: lic.id, chave: a.chave, trecho: a.trecho, origem: "auto",
    }));
    if (novas.length) {
      const { error } = await sb.from("exigencias").insert(novas);
      if (error) throw error;
    }
    await sb.from("licitacoes").update({
      edital_lido_em: new Date().toISOString(), edital_arquivo: edital.titulo ?? null, edital_erro: null,
    }).eq("id", lic.id);
    return resp({ ok: true, arquivo: edital.titulo, encontradas: achados.map((a) => a.chave) });
  } catch (e) {
    return await falhar("Falha ao ler o edital: " + String(e).slice(0, 200));
  }
});
