// Edge Function "responder": monta o prompt do RAG e pede a resposta ao Ollama que roda no seu computador.
//
// Variáveis (supabase secrets set ...):
//   OLLAMA_URL    endereço público do Ollama (o túnel do ngrok), ex.: https://exemplo.ngrok-free.app
//   OLLAMA_MODEL  modelo baixado no Ollama (padrão: qwen2.5:7b)
//   SITE_ORIGIN   opcional, ex.: https://seu-usuario.github.io
//
// Ações (POST com JSON):
//   {acao:"status"}                                   -> {ollama:true|false, modelo}
//   {acao:"consultas", q}                             -> {consultas:[...]}
//   {acao:"resposta", q, trechos:[{n,ano,origem,texto}], anos:[2026,...], temperatura}
//                                                     -> {resumo, anos:{"2026": "...", ...}}
import { cors, json, limitado } from "../_shared/cors.ts";

const OLLAMA_URL = (Deno.env.get("OLLAMA_URL") || "").replace(/\/+$/, "");
const MODELO = Deno.env.get("OLLAMA_MODEL") || "qwen2.5:7b";
// O plano gratuito do Supabase encerra a função em 150 s; paramos antes para devolver um erro claro.
const LIMITE_MS = 140_000;

async function ollama(prompt: string, temperatura: number, maxTokens: number) {
  if (!OLLAMA_URL) throw new Erro("ollama_nao_configurado", "A variável OLLAMA_URL não foi configurada no Supabase.");
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), LIMITE_MS);
  try {
    const r = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      signal: ctl.signal,
      // o cabeçalho do ngrok evita a página de aviso que ele mostra para navegadores
      headers: { "content-type": "application/json", "ngrok-skip-browser-warning": "1" },
      body: JSON.stringify({
        model: MODELO,
        messages: [{ role: "user", content: prompt }],
        stream: false,
        format: "json",
        options: { temperature: temperatura, num_ctx: 16384, num_predict: maxTokens },
      }),
    });
    if (!r.ok) throw new Erro("ollama_erro", `O Ollama respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const d = await r.json();
    const texto = d?.message?.content ?? "";
    try {
      return JSON.parse(texto);
    } catch {
      const m = texto.match(/\{[\s\S]*\}/);
      if (m) return JSON.parse(m[0]);
      throw new Erro("json_invalido", "O modelo não devolveu JSON válido.");
    }
  } catch (e) {
    if (e instanceof Erro) throw e;
    if ((e as Error).name === "AbortError") throw new Erro("demorou", "O Ollama demorou demais para responder. Tente um modelo menor.");
    throw new Erro("ollama_offline", "Não consegui falar com o Ollama. O computador e o túnel estão ligados?");
  } finally {
    clearTimeout(t);
  }
}

class Erro extends Error {
  constructor(public codigo: string, mensagem: string) { super(mensagem); }
}

const texto = (v: unknown, max: number) => String(v ?? "").slice(0, max);

function promptConsultas(q: string) {
  return `Reescreva o tema abaixo como consultas de busca para relatórios de tendências de design (a maioria em inglês, alguns em português).
Devolva só JSON: {"consultas":["...","...","..."]} com 3 consultas curtas: duas em inglês com sinônimos e termos visuais prováveis, uma em português.
Tema: ${q}`;
}

function promptResposta(q: string, trechos: { n: number; ano: number; origem: string; texto: string }[], anos: number[]) {
  const blocos = trechos.map((t) => `<trecho n="${t.n}" ano="${t.ano}" origem="${t.origem}">\n${t.texto}\n</trecho>`).join("\n\n");
  const formato = `{"resumo":"...","anos":{${anos.map((a) => `"${a}":"..."`).join(",")}}}`;
  return `Você ajuda designers a entender como as tendências de design evoluíram entre ${Math.min(...anos)} e ${Math.max(...anos)}, usando SOMENTE os trechos de relatórios abaixo. Não use conhecimento próprio.

Tema pesquisado: ${q}

<trechos>
${blocos}
</trechos>

Devolva só JSON neste formato:
${formato}

Regras:
- "resumo": de 3 a 5 frases sobre como o tema aparece e evolui ao longo dos anos, citando os trechos com o número entre colchetes, ex.: [3].
- Cada ano: de 2 a 4 frases sobre o que os relatórios daquele ano dizem do tema, usando só os trechos daquele ano e citando [n].
- Se os trechos de um ano não tratam do tema, escreva só: "Os relatórios de ANO não tratam deste tema." (troque ANO pelo ano).
- Português do Brasil, objetivo, sem títulos, sem markdown.`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  let corpo: Record<string, unknown>;
  try { corpo = await req.json(); } catch { return json({ erro: "JSON inválido" }, 400); }

  try {
    if (corpo.acao === "status") {
      if (!OLLAMA_URL) return json({ ollama: false, modelo: MODELO, motivo: "OLLAMA_URL não configurada" });
      try {
        const r = await fetch(`${OLLAMA_URL}/api/tags`, { headers: { "ngrok-skip-browser-warning": "1" }, signal: AbortSignal.timeout(8000) });
        const d = r.ok ? await r.json() : null;
        const tem = !!d?.models?.some((m: { name: string }) => m.name === MODELO || m.name === `${MODELO}:latest`);
        return json({ ollama: r.ok, modelo: MODELO, modeloInstalado: tem });
      } catch {
        return json({ ollama: false, modelo: MODELO });
      }
    }

    if (limitado(req, 40, 10 * 60_000)) return json({ erro: "Muitas pesquisas seguidas. Espere alguns minutos.", codigo: "limite" }, 429);
    const q = texto(corpo.q, 200).trim();
    if (!q) return json({ erro: "Pergunta vazia." }, 400);

    if (corpo.acao === "consultas") {
      const r = await ollama(promptConsultas(q), 0.2, 200);
      const lista = Array.isArray(r?.consultas) ? r.consultas.filter((c: unknown) => typeof c === "string" && c.trim()).slice(0, 3) : [];
      return json({ consultas: lista.map((c: string) => c.slice(0, 200)) });
    }

    if (corpo.acao === "resposta") {
      const temp = Math.min(1.5, Math.max(0, Number(corpo.temperatura ?? 0.3) || 0));
      const anos = (Array.isArray(corpo.anos) ? corpo.anos : []).map(Number).filter((a) => a >= 2000 && a <= 2100).slice(0, 10);
      const trechos = (Array.isArray(corpo.trechos) ? corpo.trechos : []).slice(0, 40).map((t: Record<string, unknown>) => ({
        n: Number(t.n) || 0, ano: Number(t.ano) || 0, origem: texto(t.origem, 200).replace(/"/g, "'"), texto: texto(t.texto, 4000),
      }));
      if (!anos.length || !trechos.length) return json({ erro: "Sem trechos para responder." }, 400);
      const r = await ollama(promptResposta(q, trechos, anos), temp, 1400);
      const anosOut: Record<string, string> = {};
      for (const a of anos) anosOut[a] = texto(r?.anos?.[a] ?? r?.anos?.[String(a)], 4000);
      return json({ resumo: texto(r?.resumo, 4000), anos: anosOut, modelo: MODELO, temperatura: temp });
    }

    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    if (e instanceof Erro) return json({ erro: e.message, codigo: e.codigo }, 502);
    return json({ erro: "Erro inesperado." }, 500);
  }
});
