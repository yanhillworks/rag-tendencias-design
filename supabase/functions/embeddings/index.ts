// Edge Function "embeddings": busca por significado com o modelo gte-small (que roda dentro do Supabase)
// e pgvector. Rode antes o arquivo supabase/embeddings.sql no SQL Editor.
//
// Não precisa de segredos novos: o Supabase já fornece SUPABASE_DB_URL às funções.
//
// Ações (POST com JSON):
//   {acao:"status"}                                    -> {indexados:[[id, hash], ...]}
//   {acao:"indexar", itens:[{id, ano, hash, texto}]}   -> {gravados}
//   {acao:"remover", ids:[...]}                        -> {removidos}
//   {acao:"buscar", consultas:[...], anos:[...], n}    -> {porAno:{"2026":[id, ...], ...}}
import postgres from "npm:postgres@3.4.5";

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
function limitado(req: Request, max: number, janelaMs: number, tipo = ""): boolean {
  const ip = tipo + ":" + (req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "?");
  const agora = Date.now();
  const lista = (janelas.get(ip) || []).filter((t) => agora - t < janelaMs);
  lista.push(agora);
  janelas.set(ip, lista);
  return lista.length > max;
}
// ---------- fim ----------

declare const Supabase: { ai: { Session: new (modelo: string) => { run: (t: string, o: Record<string, unknown>) => Promise<number[]> } } };
const modelo = new Supabase.ai.Session("gte-small");
const sql = postgres(Deno.env.get("SUPABASE_DB_URL") || "", { prepare: false, max: 3 });
const ID = /^[a-z0-9][a-z0-9-]{2,80}$/;

/** Embedding de 384 números, já normalizado, no formato de texto do pgvector: "[0.1,0.2,...]" */
async function vetor(texto: string): Promise<string> {
  const v = await modelo.run(texto.slice(0, 2000), { mean_pool: true, normalize: true });
  return "[" + Array.from(v, (x) => Number(x).toFixed(6)).join(",") + "]";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  let corpo: Record<string, unknown>;
  try { corpo = await req.json(); } catch { return json({ erro: "JSON inválido" }, 400); }

  try {
    if (corpo.acao === "status") {
      const linhas = await sql`select id, hash from public.chunk_embeddings`;
      return json({ indexados: linhas.map((l) => [l.id, l.hash]) });
    }

    if (corpo.acao === "indexar") {
      if (limitado(req, 400, 10 * 60_000, "indexar")) return json({ erro: "Muitos pedidos seguidos. Espere alguns minutos." }, 429);
      const itens = (Array.isArray(corpo.itens) ? corpo.itens : []).slice(0, 16);
      let gravados = 0;
      for (const it of itens as Record<string, unknown>[]) {
        const id = String(it.id || ""), ano = Number(it.ano), hash = String(it.hash || "").slice(0, 40), texto = String(it.texto || "");
        if (!ID.test(id) || !(ano >= 2000 && ano <= 2100) || !hash || !texto.trim()) continue;
        await sql`select public.salvar_embedding(${id}, ${ano}, ${hash}, ${await vetor(texto)})`;
        gravados++;
      }
      return json({ gravados });
    }

    if (corpo.acao === "remover") {
      const ids = (Array.isArray(corpo.ids) ? corpo.ids : []).map(String).filter((x) => ID.test(x)).slice(0, 200);
      if (!ids.length) return json({ removidos: 0 });
      const r = await sql`delete from public.chunk_embeddings where id = any(${ids})`;
      return json({ removidos: r.count });
    }

    if (corpo.acao === "buscar") {
      if (limitado(req, 60, 10 * 60_000, "buscar")) return json({ erro: "Muitas pesquisas seguidas. Espere alguns minutos." }, 429);
      const consultas = (Array.isArray(corpo.consultas) ? corpo.consultas : []).map((c) => String(c).slice(0, 300).trim()).filter(Boolean).slice(0, 6);
      const anos = (Array.isArray(corpo.anos) ? corpo.anos : []).map(Number).filter((a) => a >= 2000 && a <= 2100).slice(0, 10);
      const n = Math.min(50, Math.max(1, Number(corpo.n) || 25));
      if (!consultas.length || !anos.length) return json({ erro: "Faltam consultas ou anos." }, 400);
      const vetores = [];
      for (const c of consultas) vetores.push(await vetor(c));
      // Para cada ano: junta as listas de todas as consultas por RRF (1/(60 + posição)).
      const porAno: Record<string, string[]> = {};
      for (const ano of anos) {
        const pontos = new Map<string, number>();
        for (const v of vetores) {
          const linhas = await sql`select id from public.buscar_embeddings(${v}, ${ano}, ${n})`;
          linhas.forEach((l, pos) => pontos.set(l.id, (pontos.get(l.id) || 0) + 1 / (61 + pos)));
        }
        porAno[ano] = [...pontos.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x[0]);
      }
      return json({ porAno });
    }

    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    const msg = String((e as Error).message || e);
    if (/chunk_embeddings|buscar_embeddings|salvar_embedding/.test(msg) && /does not exist|não existe/.test(msg))
      return json({ erro: "A tabela de embeddings não existe. Rode o arquivo supabase/embeddings.sql no SQL Editor do Supabase.", codigo: "sem_tabela" }, 500);
    return json({ erro: "Erro na busca por embeddings: " + msg.slice(0, 200) }, 500);
  }
});
