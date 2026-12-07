// Coleta editais com proposta aberta no PNCP, por UF, e grava em public.oportunidades.
// Chamada de duas formas:
//  - pelo agendamento (pg_cron), com a service role, uma UF por chamada;
//  - pelo app ("Atualizar agora"), com o login do usuário, para as UFs escolhidas.
// Body: { "ufs": ["RR","AM"] }  (sem ufs: usa todas as UFs presentes nos filtros)
import { createClient } from "npm:@supabase/supabase-js@2";

const PNCP = "https://pncp.gov.br/api/consulta/v1/contratacoes/proposta";
// 4 Concorrência eletrônica, 5 Concorrência presencial, 6 Pregão eletrônico, 7 Pregão presencial, 8 Dispensa
const MODALIDADES = [4, 5, 6, 7, 8];
const UFS = ["AC","AL","AM","AP","BA","CE","DF","ES","GO","MA","MG","MS","MT","PA","PB","PE","PI","PR","RJ","RN","RO","RR","RS","SC","SE","SP","TO"];
const MAX_PAGINAS = 20;          // 50 por página => até 1.000 por modalidade/UF
const INTERVALO_MIN_USUARIO = 30; // minutos entre atualizações manuais da mesma UF

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ymd = (d: Date) => d.toISOString().slice(0, 10).replaceAll("-", "");

async function buscar(url: string, tentativas = 3): Promise<any> {
  for (let i = 0; i < tentativas; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
      if (r.status === 204) return { data: [], totalPaginas: 0 };
      if (r.ok) return await r.json();
      if (r.status < 500 && r.status !== 429) throw new Error(`PNCP HTTP ${r.status}`);
    } catch (e) {
      if (i === tentativas - 1) throw e;
    }
    await new Promise((s) => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Error("PNCP indisponível");
}

async function coletarUF(uf: string) {
  const dataFinal = ymd(new Date(Date.now() + 180 * 864e5));
  const linhas: Record<string, unknown>[] = [];
  for (const m of MODALIDADES) {
    for (let p = 1, tot = 1; p <= tot && p <= MAX_PAGINAS; p++) {
      const j = await buscar(`${PNCP}?dataFinal=${dataFinal}&codigoModalidadeContratacao=${m}&uf=${uf}&pagina=${p}&tamanhoPagina=50`);
      tot = j.totalPaginas ?? 0;
      for (const x of j.data ?? []) {
        linhas.push({
          id: x.numeroControlePNCP,
          uf: x.unidadeOrgao?.ufSigla ?? uf,
          municipio: x.unidadeOrgao?.municipioNome ?? null,
          orgao: x.orgaoEntidade?.razaoSocial ?? null,
          cnpj: x.orgaoEntidade?.cnpj ?? null,
          objeto: (x.objetoCompra ?? "").trim(),
          modalidade: x.modalidadeNome ?? null,
          modalidade_id: x.modalidadeId ?? m,
          valor: x.valorTotalEstimado ?? null,
          abertura: x.dataAberturaProposta ?? null,
          encerramento: x.dataEncerramentoProposta ?? null,
          link: x.linkSistemaOrigem ?? null,
          numero: `${x.numeroCompra}/${x.anoCompra}`,
          situacao: x.situacaoCompraNome ?? null,
          publicado_em: x.dataPublicacaoPncp ?? null,
          atualizado_em: new Date().toISOString(),
        });
      }
    }
  }
  return linhas;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service);
  const auth = req.headers.get("Authorization") ?? "";
  const porAgendamento = auth === `Bearer ${service}`;

  // Usuário comum precisa estar logado.
  if (!porAgendamento) {
    const { data, error } = await createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
    }).auth.getUser();
    if (error || !data.user) return Response.json({ erro: "login necessário" }, { status: 401, headers: cors });
  }

  const body = await req.json().catch(() => ({}));
  let ufs: string[] = Array.isArray(body.ufs) ? body.ufs : [];
  if (!ufs.length) {
    const { data } = await admin.from("filtros").select("ufs");
    ufs = [...new Set((data ?? []).flatMap((f: any) => f.ufs ?? []))];
  }
  ufs = ufs.map((u) => String(u).toUpperCase()).filter((u) => UFS.includes(u)).slice(0, porAgendamento ? 27 : 5);

  const resultado: Record<string, unknown> = {};
  for (const uf of ufs) {
    if (!porAgendamento) {
      const { data: c } = await admin.from("coletas").select("atualizado_em").eq("uf", uf).maybeSingle();
      if (c?.atualizado_em && Date.now() - new Date(c.atualizado_em).getTime() < INTERVALO_MIN_USUARIO * 60_000) {
        resultado[uf] = "atualizado há pouco";
        continue;
      }
    }
    try {
      const linhas = await coletarUF(uf);
      for (let i = 0; i < linhas.length; i += 500) {
        const { error } = await admin.from("oportunidades").upsert(linhas.slice(i, i + 500));
        if (error) throw error;
      }
      await admin.from("coletas").upsert({ uf, atualizado_em: new Date().toISOString(), total: linhas.length, erro: null });
      resultado[uf] = linhas.length;
    } catch (e) {
      await admin.from("coletas").upsert({ uf, erro: String(e).slice(0, 500) });
      resultado[uf] = "erro: " + String(e).slice(0, 200);
    }
  }

  // Limpeza: remove editais encerrados há mais de 60 dias.
  if (porAgendamento) {
    await admin.from("oportunidades").delete().lt("encerramento", new Date(Date.now() - 60 * 864e5).toISOString());
  }
  return Response.json({ ok: true, resultado }, { headers: cors });
});
