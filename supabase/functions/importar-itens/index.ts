// Importa do PNCP os itens de uma licitação acompanhada. Body: { "licitacao_id": "<uuid>" }
import { createClient } from "npm:@supabase/supabase-js@2";
import { cors, itensDaCompra, partesCompra } from "../_shared/pncp.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const resp = (b: unknown, status = 200) => Response.json(b, { status, headers: cors });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return resp({ erro: "login necessário" }, 401);

  const { licitacao_id } = await req.json().catch(() => ({}));
  const { data: lic } = await sb.from("licitacoes").select("id, empresa_id, pncp_id").eq("id", licitacao_id).maybeSingle();
  if (!lic) return resp({ erro: "licitação não encontrada" }, 404);
  const pc = partesCompra(lic.pncp_id);
  if (!pc) return resp({ erro: "Esta licitação não veio do PNCP. Cadastre os itens manualmente." }, 400);

  try {
    const itens = await itensDaCompra(pc.cnpj, pc.ano, pc.seq);
    if (!itens.length) return resp({ erro: "O PNCP não tem itens publicados para esta compra." }, 422);
    const linhas = itens.map((i: any) => ({
      empresa_id: lic.empresa_id, licitacao_id: lic.id, numero: i.numeroItem,
      descricao: (i.descricao ?? "").trim() + (i.informacaoComplementar ? ` — ${i.informacaoComplementar}` : ""),
      unidade: i.unidadeMedida, quantidade: i.quantidade ?? 1,
      valor_unit_estimado: i.orcamentoSigiloso ? null : i.valorUnitarioEstimado,
    }));
    const { error } = await sb.from("itens").upsert(linhas, { onConflict: "licitacao_id,numero" });
    if (error) throw error;
    return resp({ ok: true, itens: linhas.length });
  } catch (e) {
    return resp({ erro: "Falha ao importar os itens: " + String(e).slice(0, 200) }, 500);
  }
});
