// Utilitários comuns para a API do PNCP.
export const PNCP = "https://pncp.gov.br/api";

export async function buscarJSON(url: string, tentativas = 3): Promise<any> {
  for (let i = 0; i < tentativas; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
      if (r.status === 204 || r.status === 404) return null;
      if (r.ok) return await r.json();
      if (r.status < 500 && r.status !== 429) throw new Error(`PNCP HTTP ${r.status}`);
    } catch (e) {
      if (i === tentativas - 1) throw e;
    }
    await new Promise((s) => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Error("PNCP indisponível");
}

// "04685236000160-1-000007/2026" -> { cnpj, seq: 7, ano: 2026 }
export function partesCompra(id: string) {
  const m = /^(\d{14})-\d+-(\d+)\/(\d{4})$/.exec(id ?? "");
  return m ? { cnpj: m[1], seq: +m[2], ano: +m[3] } : null;
}

export async function itensDaCompra(cnpj: string, ano: number, seq: number) {
  const todos: any[] = [];
  for (let p = 1; p <= 20; p++) {
    const j = await buscarJSON(`${PNCP}/pncp/v1/orgaos/${cnpj}/compras/${ano}/${seq}/itens?pagina=${p}&tamanhoPagina=500`);
    const a = Array.isArray(j) ? j : j?.data ?? [];
    todos.push(...a);
    if (a.length < 500) break;
  }
  return todos;
}

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
