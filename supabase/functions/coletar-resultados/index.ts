// Histórico de preços vencedores.
// 1) Descoberta: com { uf, dias } procura no PNCP as compras da UF atualizadas nos últimos "dias"
//    que já têm valor homologado e coloca na fila.
// 2) Processamento: sempre, depois da descoberta, detalha compras da fila (itens e vencedores)
//    até acabar o tempo, gravando em public.resultados_itens.
// O app chama com { uf, dias: 365 } para carregar o histórico de 12 meses de um estado.
import { createClient } from "npm:@supabase/supabase-js@2";
import { buscarJSON, cors, itensDaCompra, partesCompra, PNCP } from "../_shared/pncp.ts";

const MODALIDADES = [4, 5, 6, 7, 8];
const UFS = ["AC","AL","AM","AP","BA","CE","DF","ES","GO","MA","MG","MS","MT","PA","PB","PE","PI","PR","RJ","RN","RO","RR","RS","SC","SE","SP","TO"];
const ORCAMENTO_MS = 110_000; // tempo de trabalho por chamada
const ymd = (d: Date) => d.toISOString().slice(0, 10).replaceAll("-", "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const inicio = Date.now();
  const url = Deno.env.get("SUPABASE_URL")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service);
  const auth = req.headers.get("Authorization") ?? "";
  if (auth !== `Bearer ${service}`) {
    const { data } = await createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } }).auth.getUser();
    if (!data?.user) return Response.json({ erro: "login necessário" }, { status: 401, headers: cors });
  }
  const body = await req.json().catch(() => ({}));
  const uf = String(body.uf ?? "").toUpperCase();
  const dias = Math.min(Math.max(+body.dias || 3, 1), 365);
  const relatorio: Record<string, unknown> = {};

  // ---------- descoberta ----------
  if (UFS.includes(uf)) {
    const { data: c } = await admin.from("coletas_resultados").select("*").eq("uf", uf).maybeSingle();
    const hoje = new Date();
    const longo = dias > 3;
    let ini = new Date(hoje.getTime() - dias * 864e5);
    // No histórico longo, continua de onde a chamada anterior parou.
    if (longo && c?.historico_desde && c?.historico_ate && new Date(c.historico_desde) <= new Date(ini.getTime() + 2 * 864e5)) {
      ini = new Date(Math.max(ini.getTime(), new Date(c.historico_ate).getTime()));
    }
    let descobertas = 0, cursor = new Date(ini);
    while (cursor < hoje && Date.now() - inicio < ORCAMENTO_MS * 0.6) {
      const fim = new Date(Math.min(cursor.getTime() + 15 * 864e5, hoje.getTime()));
      for (const m of MODALIDADES) {
        for (let p = 1, tot = 1; p <= tot && p <= 20; p++) {
          const j = await buscarJSON(`${PNCP}/consulta/v1/contratacoes/atualizacao?dataInicial=${ymd(cursor)}&dataFinal=${ymd(fim)}&codigoModalidadeContratacao=${m}&uf=${uf}&pagina=${p}&tamanhoPagina=50`);
          tot = j?.totalPaginas ?? 0;
          const linhas = (j?.data ?? []).filter((x: any) => x.valorTotalHomologado > 0).map((x: any) => ({
            compra_id: x.numeroControlePNCP, uf,
            dados: { orgao: x.orgaoEntidade?.razaoSocial, municipio: x.unidadeOrgao?.municipioNome, objeto: x.objetoCompra, modalidade: x.modalidadeNome },
          }));
          if (linhas.length) {
            await admin.from("fila_resultados").upsert(linhas, { onConflict: "compra_id", ignoreDuplicates: true });
            descobertas += linhas.length;
          }
        }
      }
      cursor = fim;
    }
    if (longo) {
      await admin.from("coletas_resultados").upsert({
        uf, historico_desde: c?.historico_desde && new Date(c.historico_desde) <= ini ? c.historico_desde : ini.toISOString().slice(0, 10),
        historico_ate: cursor.toISOString().slice(0, 10), atualizado_em: new Date().toISOString(),
      });
    } else {
      await admin.from("coletas_resultados").upsert({ uf, atualizado_em: new Date().toISOString() });
    }
    relatorio.descobertas = descobertas;
    relatorio.completo = cursor >= hoje;
  }

  // ---------- processamento da fila ----------
  let processadas = 0, itensGravados = 0;
  while (Date.now() - inicio < ORCAMENTO_MS) {
    const { data: fila } = await admin.from("fila_resultados").select("*").is("processado_em", null)
      .order(uf ? "uf" : "criado_em").limit(5);
    if (!fila?.length) break;
    for (const f of fila) {
      try {
        const pc = partesCompra(f.compra_id);
        if (!pc) throw new Error("id inválido");
        const itens = (await itensDaCompra(pc.cnpj, pc.ano, pc.seq)).filter((i: any) => i.temResultado);
        const linhas: any[] = [];
        for (const it of itens.slice(0, 200)) {
          const res = await buscarJSON(`${PNCP}/pncp/v1/orgaos/${pc.cnpj}/compras/${pc.ano}/${pc.seq}/itens/${it.numeroItem}/resultados`);
          for (const r of res ?? []) {
            if (r.dataCancelamento) continue;
            linhas.push({
              id: `${f.compra_id}#${it.numeroItem}#${r.niFornecedor}`, compra_id: f.compra_id, uf: f.uf,
              municipio: f.dados?.municipio, orgao: f.dados?.orgao, objeto: f.dados?.objeto, modalidade: f.dados?.modalidade,
              numero_item: it.numeroItem, descricao: it.descricao, unidade: it.unidadeMedida, quantidade: r.quantidadeHomologada ?? it.quantidade,
              valor_unit_estimado: it.valorUnitarioEstimado, valor_unit_homologado: r.valorUnitarioHomologado,
              fornecedor: r.nomeRazaoSocialFornecedor, fornecedor_cnpj: r.niFornecedor, data_resultado: r.dataResultado,
            });
          }
          if (Date.now() - inicio > ORCAMENTO_MS + 20_000) break;
        }
        if (linhas.length) {
          const { error } = await admin.from("resultados_itens").upsert(linhas);
          if (error) throw error;
        }
        itensGravados += linhas.length;
        await admin.from("fila_resultados").update({ processado_em: new Date().toISOString(), erro: null }).eq("compra_id", f.compra_id);
      } catch (e) {
        await admin.from("fila_resultados").update({ processado_em: new Date().toISOString(), erro: String(e).slice(0, 300) }).eq("compra_id", f.compra_id);
      }
      processadas++;
      if (Date.now() - inicio > ORCAMENTO_MS) break;
    }
  }
  const { count } = await admin.from("fila_resultados").select("compra_id", { count: "exact", head: true }).is("processado_em", null);
  return Response.json({ ok: true, ...relatorio, processadas, itens: itensGravados, na_fila: count ?? 0 }, { headers: cors });
});
