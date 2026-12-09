// Dossiê de um concorrente: cadastro público do CNPJ (Receita Federal, via BrasilAPI),
// licitações que venceu (base de resultados do PNCP) e documentos publicados no PNCP dessas compras
// (atas, termos de homologação, contratos). Body: { "cnpj": "00000000000000" }
import { createClient } from "npm:@supabase/supabase-js@2";
import { buscarJSON, cors, partesCompra, PNCP } from "../_shared/pncp.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const resp = (b: unknown, status = 200) => Response.json(b, { status, headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return resp({ erro: "login necessário" }, 401);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { cnpj: bruto } = await req.json().catch(() => ({}));
  const cnpj = String(bruto ?? "").replace(/\D/g, "");
  if (cnpj.length !== 14) return resp({ erro: "Este concorrente não tem CNPJ (pode ser pessoa física ou empresa estrangeira)." }, 400);

  // 1) Cadastro (cache de 30 dias)
  let cadastro: any = null;
  const { data: cache } = await admin.from("cadastro_cnpj").select("*").eq("cnpj", cnpj).maybeSingle();
  if (cache && Date.now() - new Date(cache.atualizado_em).getTime() < 30 * 864e5) cadastro = cache.dados;
  else {
    try {
      const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { signal: AbortSignal.timeout(20_000) });
      if (r.ok) {
        const d = await r.json();
        cadastro = {
          razao_social: d.razao_social, nome_fantasia: d.nome_fantasia, situacao: d.descricao_situacao_cadastral,
          abertura: d.data_inicio_atividade, porte: d.porte ?? d.descricao_porte, natureza: d.natureza_juridica,
          capital_social: d.capital_social, municipio: d.municipio, uf: d.uf,
          cnae: d.cnae_fiscal ? `${d.cnae_fiscal} ${d.cnae_fiscal_descricao ?? ""}`.trim() : null,
          cnaes_secundarios: (d.cnaes_secundarios ?? []).map((c: any) => `${c.codigo} ${c.descricao}`).slice(0, 30),
          socios: (d.qsa ?? []).map((s: any) => ({ nome: s.nome_socio, qualificacao: s.qualificacao_socio })),
          opcao_simples: d.opcao_pelo_simples, mei: d.opcao_pelo_mei,
        };
        await admin.from("cadastro_cnpj").upsert({ cnpj, dados: cadastro, atualizado_em: new Date().toISOString() });
      } else if (cache) cadastro = cache.dados;
    } catch { if (cache) cadastro = cache.dados; }
  }

  // 2) Vitórias na base
  const { data: vit } = await admin.from("resultados_itens")
    .select("compra_id, orgao, municipio, uf, objeto, modalidade, data_resultado, descricao, valor_unit_homologado, valor_unit_estimado, quantidade")
    .eq("fornecedor_cnpj", cnpj).order("data_resultado", { ascending: false }).limit(500);
  const compras = new Map<string, any>();
  for (const v of vit ?? []) {
    const c = compras.get(v.compra_id) ?? { compra_id: v.compra_id, orgao: v.orgao, municipio: v.municipio, uf: v.uf, objeto: v.objeto, modalidade: v.modalidade, data: v.data_resultado, itens: 0, valor: 0 };
    c.itens++; c.valor += (+v.valor_unit_homologado || 0) * (+v.quantidade || 1);
    compras.set(v.compra_id, c);
  }
  const lista = [...compras.values()];

  // 3) Documentos publicados no PNCP das 8 vitórias mais recentes
  for (const c of lista.slice(0, 8)) {
    const pc = partesCompra(c.compra_id);
    if (!pc) continue;
    try {
      const arqs = await buscarJSON(`${PNCP}/pncp/v1/orgaos/${pc.cnpj}/compras/${pc.ano}/${pc.seq}/arquivos`);
      c.arquivos = (arqs ?? []).filter((a: any) => a.statusAtivo !== false).map((a: any) => ({ titulo: a.titulo, tipo: a.tipoDocumentoNome, url: a.url }));
    } catch { c.arquivos = []; }
    c.link = `https://pncp.gov.br/app/editais/${pc.cnpj}/${pc.ano}/${pc.seq}`;
  }
  return resp({ ok: true, cnpj, cadastro, compras: lista });
});
