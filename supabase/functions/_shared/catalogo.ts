// Catálogo de documentos de habilitação (Lei 14.133/2021, arts. 62 a 70, e práticas comuns em obras).
// "certidao" é o nome do documento como aparece no cofre de certidões do app; null = item que se providencia por edital.
// Os padrões rodam sobre o texto sem acentos e em minúsculas. Mantenha igual ao CATALOGO de web/index.html.
export const CATALOGO: { chave: string; nome: string; certidao: string | null; re: RegExp }[] = [
  { chave: "cnd_federal", nome: "CND Federal (Receita/PGFN)", certidao: "CND Federal (Receita/PGFN)", re: /tributos federais|divida ativa da uniao|receita federal do brasil|pgfn/ },
  { chave: "fgts", nome: "CRF – FGTS", certidao: "CRF – FGTS", re: /fgts|fundo de garantia/ },
  { chave: "cndt", nome: "CNDT – Trabalhista", certidao: "CNDT – Trabalhista", re: /debitos trabalhistas|cndt|perante a justica do trabalho/ },
  { chave: "estadual", nome: "CND Estadual", certidao: "CND Estadual", re: /fazenda estadual|tributos estaduais|fazenda publica estadual|regularidade fiscal.{0,60}estad/ },
  { chave: "municipal", nome: "CND Municipal", certidao: "CND Municipal", re: /fazenda municipal|tributos municipais|fazenda publica municipal|regularidade fiscal.{0,60}municip/ },
  { chave: "falencia", nome: "Certidão de falência", certidao: "Certidão de falência", re: /falencia|recuperacao judicial/ },
  { chave: "balanco", nome: "Balanço patrimonial", certidao: "Balanço patrimonial", re: /balanco patrimonial|demonstracoes contabeis/ },
  { chave: "crea", nome: "Registro CREA/CAU", certidao: "Registro CREA/CAU", re: /\bcrea\b|\bcau\b|conselho regional de engenharia|conselho de arquitetura/ },
  { chave: "atestado", nome: "Atestado de capacidade técnica", certidao: "Atestado de capacidade técnica", re: /atestado.{0,40}capacidade tecnica|capacidade tecnico.?(operacional|profissional)|acervo tecnico|\bcat\b/ },
  { chave: "contrato_social", nome: "Contrato social / ato constitutivo", certidao: "Contrato social / ato constitutivo", re: /contrato social|ato constitutivo|estatuto social|requerimento de empresario/ },
  { chave: "cnpj", nome: "Cartão CNPJ", certidao: "Cartão CNPJ", re: /inscricao no cadastro nacional (de|da) pessoa juridica|comprovante de inscricao.{0,30}cnpj/ },
  { chave: "inscricao", nome: "Inscrição estadual/municipal", certidao: "Inscrição estadual/municipal", re: /cadastro de contribuintes (estadual|municipal)|inscricao (estadual|municipal)/ },
  { chave: "patrimonio", nome: "Capital social ou patrimônio líquido mínimo", certidao: null, re: /patrimonio liquido minimo|capital social minimo|capital minimo|patrimonio liquido.{0,40}(%|por cento)/ },
  { chave: "indices", nome: "Índices contábeis (LG, SG, LC)", certidao: null, re: /liquidez geral|solvencia geral|liquidez corrente/ },
  { chave: "garantia", nome: "Garantia de proposta", certidao: null, re: /garantia (de|da) proposta/ },
  { chave: "visita", nome: "Visita técnica ou declaração de vistoria", certidao: null, re: /visita tecnica|vistoria (previa|tecnica|do local)/ },
  { chave: "sicaf", nome: "Cadastro no SICAF", certidao: "SICAF", re: /\bsicaf\b/ },
  { chave: "declaracoes", nome: "Declarações (menor, reserva de cargos etc.)", certidao: null, re: /trabalho noturno, perigoso ou insalubre|inciso xxxiii|reserva de cargos|declaracao de (que|inexistencia)/ },
];

export const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ");

// Procura as exigências no trecho de habilitação do edital (ou no texto todo, se não achar a seção).
export function detectar(textoBruto: string) {
  const t = normalizar(textoBruto);
  const marcos = [...t.matchAll(/(documentos (de|para|relativos a) habilitacao|da habilitacao|habilitacao juridica|condicoes de habilitacao)/g)].map((m) => m.index!);
  const inicio = marcos.length ? marcos[0] : 0;
  const secao = marcos.length ? t.slice(inicio, inicio + 60000) : t;
  const achados: { chave: string; trecho: string }[] = [];
  for (const c of CATALOGO) {
    const m = c.re.exec(secao);
    if (!m) continue;
    const a = Math.max(0, m.index - 120), b = Math.min(secao.length, m.index + m[0].length + 160);
    achados.push({ chave: c.chave, trecho: "…" + secao.slice(a, b).trim() + "…" });
  }
  return achados;
}
