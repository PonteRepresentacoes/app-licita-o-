// Calendário iCal da empresa, para assinar no Google Agenda ("Outras agendas > Do URL").
// GET /functions/v1/agenda?t=<agenda_token>
// Publicar com verify_jwt desligado (o Google não envia login): supabase functions deploy agenda --no-verify-jwt
// O token é secreto; quem tem o endereço vê os prazos da empresa. Para trocar, gere outro agenda_token.
import { createClient } from "npm:@supabase/supabase-js@2";

const PRAZOS: [string, string][] = [["sessao", "Sessão pública"], ["esclarecimento", "Prazo de esclarecimentos"], ["impugnacao", "Prazo de impugnação"], ["docs", "Entrega de documentos"], ["recurso", "Prazo de recurso"]];
const ATIVAS = ["analise", "participar", "enviada", "disputa"];

const esc = (t: string) => String(t ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const dobra = (l: string) => l.length <= 74 ? l : l.match(/.{1,74}/g)!.join("\r\n ");
const dt = (s: string) => s.replace(/[-:]/g, "").slice(0, 15);           // 2026-12-10T09:00:00 -> 20261210T090000
const dia = (s: string) => s.slice(0, 10).replaceAll("-", "");
const amanha = (s: string) => { const d = new Date(s.slice(0, 10) + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10).replaceAll("-", ""); };

Deno.serve(async (req) => {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(t)) return new Response("token inválido", { status: 400 });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: emp } = await admin.from("empresas").select("id, nome").eq("agenda_token", t).maybeSingle();
  if (!emp) return new Response("não encontrado", { status: 404 });

  const [l, c, k, a, o, f] = await Promise.all([
    admin.from("licitacoes").select("*").eq("empresa_id", emp.id).in("status", ATIVAS),
    admin.from("certidoes").select("id, nome, validade").eq("empresa_id", emp.id).not("validade", "is", null),
    admin.from("contratos").select("*").eq("empresa_id", emp.id).eq("status", "vigente"),
    admin.from("contrato_aditivos").select("contrato_id, novo_fim").eq("empresa_id", emp.id),
    admin.from("contrato_ordens").select("*").eq("empresa_id", emp.id).in("status", ["aberta", "parcial"]),
    admin.from("contrato_faturas").select("*").eq("empresa_id", emp.id).is("pago_em", null),
  ]);

  const ev: string[] = [];
  const agora = dt(new Date().toISOString());
  const add = (uid: string, inicio: string, titulo: string, desc: string, horario: boolean, alarmeDias = 1) => {
    ev.push("BEGIN:VEVENT", `UID:${uid}@licitacoes`, `DTSTAMP:${agora}Z`,
      horario ? `DTSTART;TZID=America/Sao_Paulo:${dt(inicio)}` : `DTSTART;VALUE=DATE:${dia(inicio)}`,
      horario ? `DURATION:PT1H` : `DTEND;VALUE=DATE:${amanha(inicio)}`,
      dobra(`SUMMARY:${esc(titulo)}`), dobra(`DESCRIPTION:${esc(desc)}`),
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(titulo)}`, `TRIGGER:-P${alarmeDias}D`, "END:VALARM", "END:VEVENT");
  };

  for (const x of l.data ?? []) for (const [campo, nome] of PRAZOS) if (x[campo]) {
    add(`${x.id}-${campo}`, x[campo], `${nome}: ${x.edital ?? ""} ${x.orgao ?? ""}`.trim(), `${x.objeto ?? ""}\n${x.link ?? ""}`, String(x[campo]).length > 10 && !String(x[campo]).endsWith("00:00:00"), campo === "sessao" ? 2 : 1);
  }
  for (const x of c.data ?? []) add(`cert-${x.id}`, x.validade, `Certidão vence: ${x.nome}`, "Renove antes das próximas sessões.", false, 10);
  for (const x of k.data ?? []) {
    const fins = [x.fim, ...(a.data ?? []).filter((y) => y.contrato_id === x.id).map((y) => y.novo_fim)].filter(Boolean).sort();
    const fim = fins[fins.length - 1];
    if (fim) add(`con-${x.id}-fim`, fim, `Fim do contrato ${x.numero ?? ""} (${x.orgao ?? ""})`, x.objeto ?? "", false, 60);
    if (x.garantia_validade) add(`con-${x.id}-gar`, x.garantia_validade, `Garantia vence: contrato ${x.numero ?? ""}`, x.orgao ?? "", false, 15);
  }
  for (const x of o.data ?? []) if (x.prazo_entrega) add(`ord-${x.id}`, x.prazo_entrega, `Entrega ${x.tipo === "empenho" ? "empenho" : "ordem"} ${x.numero ?? ""}`, x.obs ?? "", false, 3);
  for (const x of f.data ?? []) if (x.vencimento) add(`nf-${x.id}`, x.vencimento, `Vence NF ${x.numero_nf ?? ""} (receber)`, "", false, 0);

  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Gestao de Licitacoes//PT-BR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc("Licitações " + emp.nome)}`, "X-WR-TIMEZONE:America/Sao_Paulo", "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    ...ev, "END:VCALENDAR"].join("\r\n");
  return new Response(ics, { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "max-age=1800" } });
});
