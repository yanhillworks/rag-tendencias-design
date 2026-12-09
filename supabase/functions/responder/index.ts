// Edge Function "responder": monta o prompt do RAG e pede a resposta ao Claude (API da Anthropic).
//
// Variáveis (supabase secrets set ...):
//   ANTHROPIC_API_KEY    chave da API, criada em https://console.anthropic.com
//   CLAUDE_MODEL         modelo que escreve a resposta (padrão: claude-sonnet-5-5)
//   CLAUDE_MODEL_RAPIDO  modelo que reescreve a pergunta em consultas de busca (padrão: claude-haiku-5-5)
//   SITE_ORIGIN          opcional, ex.: https://yanhillworks.github.io
//   REGRAS_URL           opcional: endereço do arquivo com as regras de escrita
//                        (padrão: docs/regras-resposta.md publicado no GitHub Pages)
//
// Ações (POST com JSON):
//   {acao:"status"}                                   -> {ok:true|false, modelo}
//   {acao:"consultas", q}                             -> {consultas:[...]}
//   {acao:"secao", q, secao:"resumo"|"2026"|..., trechos:[{n,ano,origem,texto}], anos:[2026,...], estilo:"fiel" (padrão)}
//                                                     -> {texto, uso:{entrada, saida}}
//       Escreve uma seção por vez: o site pede o Resumo logo depois da busca e cada ano só quando a aba é aberta.
//       No Resumo vão os trechos de todos os anos; num ano, só os trechos daquele ano.
//   {acao:"resposta", ...}                            -> {resumo, anos:{...}, uso}  (versão antiga: tudo de uma vez)
// ---------- CORS e limite de pedidos (igual nas duas funções) ----------
// Cabeçalhos CORS: o site no GitHub Pages chama estas funções de outro domínio.
// SITE_ORIGIN = "https://yanhillworks.github.io" restringe quem pode chamar; vazio = qualquer origem.
const ORIGEM = Deno.env.get("SITE_ORIGIN") || "*";

const cors = {
  "Access-Control-Allow-Origin": ORIGEM,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Max-Age": "86400",
};

function json(dados: unknown, status = 200): Response {
  return new Response(JSON.stringify(dados), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8" } });
}

// Limite simples de chamadas por IP (vale por instância da função; é uma proteção básica contra abuso).
const janelas = new Map<string, number[]>();
function limitado(req: Request, max: number, janelaMs: number): boolean {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "?";
  const agora = Date.now();
  const lista = (janelas.get(ip) || []).filter((t) => agora - t < janelaMs);
  lista.push(agora);
  janelas.set(ip, lista);
  return lista.length > max;
}
// ---------- fim ----------

const CHAVE = Deno.env.get("ANTHROPIC_API_KEY") || "";
const MODELO = Deno.env.get("CLAUDE_MODEL") || "claude-sonnet-5-5";
const MODELO_RAPIDO = Deno.env.get("CLAUDE_MODEL_RAPIDO") || "claude-haiku-5-5";
// O plano gratuito do Supabase encerra a função em 150 s; paramos antes para devolver um erro claro.
const LIMITE_MS = 140_000;
const API = Deno.env.get("ANTHROPIC_BASE_URL") || "https://api.anthropic.com";
const REGRAS_URL = Deno.env.get("REGRAS_URL") || "https://yanhillworks.github.io/rag-tendencias-design/regras-resposta.md";

// Regras de escrita: lidas do arquivo docs/regras-resposta.md do site (guardadas por 1 minuto).
// Assim, mudar o estilo das respostas é só editar esse arquivo no GitHub.
// Se o arquivo não puder ser lido, vale esta versão mínima.
const REGRAS_RESERVA = `- Cite cada informação com o número do trecho entre colchetes, ex.: [3].
- Resumo: um subtítulo (linha começando com "## ") com os recortes principais do tema e um parágrafo de 3 a 5 frases.
- Cada ano: blocos com intertítulos curtos e específicos (linhas começando com "## "), parágrafos de 1 a 2 frases, sem começar pelo ano.`;
let regrasCache = { texto: "", em: 0 };
async function regras(): Promise<string> {
  if (regrasCache.texto && Date.now() - regrasCache.em < 60_000) return regrasCache.texto;
  try {
    const r = await fetch(REGRAS_URL, { signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const t = (await r.text()).slice(0, 20_000).trim();
      if (t) { regrasCache = { texto: t, em: Date.now() }; return t; }
    }
  } catch { /* usa a reserva */ }
  return regrasCache.texto || REGRAS_RESERVA;
}

class Erro extends Error {
  constructor(public codigo: string, mensagem: string, public status = 502) { super(mensagem); }
}

type Uso = { input_tokens?: number; output_tokens?: number };

/** Chama a API Messages. `pensamento` é o campo thinking; se o modelo recusar, tenta de novo sem ele. */
async function claude(modelo: string, prompt: string, maxTokens: number, effort: string, pensamento?: Record<string, unknown>) {
  if (!CHAVE) throw new Erro("sem_chave", "A variável ANTHROPIC_API_KEY não foi configurada no Supabase.", 500);
  const corpo: Record<string, unknown> = {
    model: modelo,
    max_tokens: maxTokens,
    messages: [{ role: "user", content: prompt }],
    output_config: { effort },
  };
  if (pensamento) corpo.thinking = pensamento;

  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const r = await fetch(`${API}/v1/messages`, {
      method: "POST",
      signal: AbortSignal.timeout(LIMITE_MS),
      headers: { "content-type": "application/json", "x-api-key": CHAVE, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(corpo),
    }).catch((e) => {
      if ((e as Error).name === "TimeoutError") throw new Erro("demorou", "O Claude demorou demais para responder. Tente de novo.");
      throw new Erro("rede", "Não consegui falar com a API do Claude.");
    });
    if (r.ok) {
      const d = await r.json();
      const texto = (d.content || []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
      return { texto, uso: (d.usage || {}) as Uso, parou: d.stop_reason };
    }
    const erro = await r.json().catch(() => ({}));
    const msg = String(erro?.error?.message || "");
    // Se a configuração de pensamento não for aceita por este modelo, repete sem ela.
    if (r.status === 400 && corpo.thinking && /thinking/i.test(msg) && tentativa === 0) { delete corpo.thinking; continue; }
    if (r.status === 401) throw new Erro("chave_invalida", "A chave da API do Claude é inválida.", 500);
    if (r.status === 429) throw new Erro("limite", "Muitas pesquisas seguidas no Claude. Espere um pouco e tente de novo.", 429);
    if (r.status === 529 || r.status >= 500) throw new Erro("sobrecarga", "O Claude está sobrecarregado agora. Tente de novo em instantes.");
    throw new Erro("api", `A API do Claude recusou o pedido (${r.status}): ${msg.slice(0, 200)}`);
  }
  throw new Erro("api", "A API do Claude recusou o pedido.");
}

function lerJson(texto: string) {
  try { return JSON.parse(texto); } catch { /* segue */ }
  const m = texto.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* segue */ } }
  throw new Erro("json_invalido", "O Claude não devolveu a resposta no formato esperado. Tente de novo.");
}

const texto = (v: unknown, max: number) => String(v ?? "").slice(0, max);

const ESTILOS: Record<string, string> = {
  fiel: "- Estilo FIEL: fique o mais perto possível do que os trechos dizem, quase parafraseando. Não tire conclusões que os trechos não afirmem com todas as letras.",
  equilibrado: "- Estilo EQUILIBRADO: resuma com suas palavras e aponte relações claras entre os trechos, sem ir além do que eles sustentam.",
  interpretativo: "- Estilo INTERPRETATIVO: conecte ideias entre relatórios e anos, destaque padrões, contrastes e mudanças de rumo, e proponha leituras do que isso significa para designers. Toda afirmação ainda precisa se apoiar em trechos citados.",
};

function promptConsultas(q: string) {
  return `Reescreva o tema abaixo como consultas de busca para relatórios de tendências de design (a maioria em inglês, alguns em português).
Devolva só JSON, sem nenhum outro texto: {"consultas":["...","...","..."]} com 3 consultas curtas: duas em inglês com sinônimos e termos visuais prováveis, uma em português.
Tema: ${q}`;
}

function promptResposta(q: string, trechos: { n: number; ano: number; origem: string; texto: string }[], anos: number[], estilo: string, regrasEscrita: string) {
  const blocos = trechos.map((t) => `<trecho n="${t.n}" ano="${t.ano}" origem="${t.origem}">\n${t.texto}\n</trecho>`).join("\n\n");
  const formato = `{"resumo":"...","anos":{${anos.map((a) => `"${a}":"..."`).join(",")}}}`;
  return `Você ajuda designers a entender como as tendências de design evoluíram entre ${Math.min(...anos)} e ${Math.max(...anos)}, usando SOMENTE os trechos de relatórios abaixo. Não use conhecimento próprio.

Tema pesquisado: ${q}

<trechos>
${blocos}
</trechos>

Devolva só JSON, sem nenhum outro texto antes ou depois, neste formato:
${formato}
Dentro das strings do JSON, use \\n para quebrar linha e \\n\\n entre parágrafos e antes de cada intertítulo.

Regras obrigatórias:
- Use SOMENTE os trechos. Cada ano usa só os trechos daquele ano.
- Se os trechos de um ano não tratam do tema, escreva só: "Os relatórios de ANO não tratam deste tema." (troque ANO pelo ano).
${ESTILOS[estilo] || ESTILOS.fiel}

Regras de escrita:
<regras>
${regrasEscrita}
</regras>`;
}

function promptSecao(q: string, trechos: { n: number; ano: number; origem: string; texto: string }[], anos: number[], secao: string, estilo: string, regrasEscrita: string) {
  const blocos = trechos.map((t) => `<trecho n="${t.n}" ano="${t.ano}" origem="${t.origem}">\n${t.texto}\n</trecho>`).join("\n\n");
  const resumo = secao === "resumo";
  const tarefa = resumo
    ? `Escreva só o RESUMO: o panorama do tema ao longo de todos os anos (${Math.min(...anos)} a ${Math.max(...anos)}). Siga a parte "Resumo" das regras de escrita.`
    : `Escreva só o texto do ano ${secao}. Siga a parte "Texto de cada ano" das regras de escrita.`;
  return `Você ajuda designers a entender como as tendências de design evoluíram entre ${Math.min(...anos)} e ${Math.max(...anos)}, usando SOMENTE os trechos de relatórios abaixo. Não use conhecimento próprio.

Tema pesquisado: ${q}

<trechos>
${blocos}
</trechos>

Tarefa: ${tarefa}
Devolva só o texto da seção, sem título da seção, sem JSON e sem nenhum comentário antes ou depois. Deixe uma linha em branco entre os parágrafos e antes de cada intertítulo.

Regras obrigatórias:
- Use SOMENTE os trechos.${resumo ? "" : ` Use só os trechos de ${secao}.`}
${resumo ? "" : `- Se os trechos de ${secao} não tratam do tema, escreva só: "Os relatórios de ${secao} não tratam deste tema."\n`}${ESTILOS[estilo] || ESTILOS.fiel}

Regras de escrita:
<regras>
${regrasEscrita}
</regras>`;
}

// Tira cercas de código e um título solto ("Resumo", "2026") que o modelo às vezes põe na primeira linha.
function limpaSecao(t: string, secao: string): string {
  let s = t.trim().replace(/^```[a-z]*\s*/i, "").replace(/\s*```$/, "").trim();
  const titulo = new RegExp(`^(#{1,4}\\s*)?(${secao === "resumo" ? "resumo" : secao})\\s*:?\\s*\\n`, "i");
  s = s.replace(titulo, "").trim();
  return s;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  let corpo: Record<string, unknown>;
  try { corpo = await req.json(); } catch { return json({ erro: "JSON inválido" }, 400); }

  try {
    if (corpo.acao === "status") return json({ ok: !!CHAVE, modelo: MODELO });

    // Cada pesquisa faz até 8 chamadas (consultas + Resumo + 6 anos).
    if (limitado(req, 120, 10 * 60_000)) return json({ erro: "Muitas pesquisas seguidas. Espere alguns minutos.", codigo: "limite" }, 429);
    const q = texto(corpo.q, 200).trim();
    if (!q) return json({ erro: "Pergunta vazia." }, 400);

    if (corpo.acao === "consultas") {
      const r = await claude(MODELO_RAPIDO, promptConsultas(q), 400, "low", { type: "disabled" });
      const d = lerJson(r.texto);
      const lista = Array.isArray(d?.consultas) ? d.consultas.filter((c: unknown) => typeof c === "string" && c.trim()).slice(0, 3) : [];
      return json({ consultas: lista.map((c: string) => c.slice(0, 200)) });
    }

    if (corpo.acao === "secao") {
      const estilo = ["fiel", "equilibrado", "interpretativo"].includes(String(corpo.estilo)) ? String(corpo.estilo) : "fiel";
      const anos = (Array.isArray(corpo.anos) ? corpo.anos : []).map(Number).filter((a) => a >= 2000 && a <= 2100).slice(0, 10);
      const secao = String(corpo.secao || "resumo");
      if (secao !== "resumo" && !anos.includes(Number(secao))) return json({ erro: "Seção desconhecida." }, 400);
      let trechos = (Array.isArray(corpo.trechos) ? corpo.trechos : []).slice(0, 40).map((t: Record<string, unknown>) => ({
        n: Number(t.n) || 0, ano: Number(t.ano) || 0, origem: texto(t.origem, 200).replace(/"/g, "'"), texto: texto(t.texto, 4000),
      }));
      if (secao !== "resumo") trechos = trechos.filter((t) => t.ano === Number(secao));
      if (!anos.length || !trechos.length) return json({ erro: "Sem trechos para responder." }, 400);
      const r = await claude(MODELO, promptSecao(q, trechos, anos, secao, estilo, await regras()), secao === "resumo" ? 1500 : 3000, "low", { type: "between_tools" });
      return json({ texto: texto(limpaSecao(r.texto, secao), 6000), secao, modelo: MODELO,
        uso: { entrada: r.uso.input_tokens || 0, saida: r.uso.output_tokens || 0 } });
    }

    if (corpo.acao === "resposta") {
      const estilo = ["fiel", "equilibrado", "interpretativo"].includes(String(corpo.estilo)) ? String(corpo.estilo) : "fiel";
      const anos = (Array.isArray(corpo.anos) ? corpo.anos : []).map(Number).filter((a) => a >= 2000 && a <= 2100).slice(0, 10);
      const trechos = (Array.isArray(corpo.trechos) ? corpo.trechos : []).slice(0, 40).map((t: Record<string, unknown>) => ({
        n: Number(t.n) || 0, ano: Number(t.ano) || 0, origem: texto(t.origem, 200).replace(/"/g, "'"), texto: texto(t.texto, 4000),
      }));
      if (!anos.length || !trechos.length) return json({ erro: "Sem trechos para responder." }, 400);
      // "between_tools" = sem pensamento prévio (não há ferramentas), para responder mais rápido.
      const r = await claude(MODELO, promptResposta(q, trechos, anos, estilo, await regras()), 6000, "low", { type: "between_tools" });
      const d = lerJson(r.texto);
      const anosOut: Record<string, string> = {};
      for (const a of anos) anosOut[a] = texto(d?.anos?.[a] ?? d?.anos?.[String(a)], 4000);
      return json({ resumo: texto(d?.resumo, 4000), anos: anosOut, modelo: MODELO, estilo,
        uso: { entrada: r.uso.input_tokens || 0, saida: r.uso.output_tokens || 0 } });
    }

    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    if (e instanceof Erro) return json({ erro: e.message, codigo: e.codigo }, e.status);
    return json({ erro: "Erro inesperado." }, 500);
  }
});
