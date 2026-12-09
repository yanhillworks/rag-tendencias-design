// Edge Function "chunks": lê e grava as edições de chunks no arquivo docs/edicoes.json do repositório,
// fazendo um commit no GitHub a cada alteração. O dados.json original nunca é alterado.
//
// Variáveis (supabase secrets set ...):
//   GITHUB_TOKEN   token "fine-grained" com permissão Contents: Read and write só neste repositório
//   GITHUB_REPO    "seu-usuario/rag-tendencias-design"
//   GITHUB_BRANCH  opcional, padrão "main"
//   SITE_ORIGIN    opcional, ex.: https://seu-usuario.github.io
//
// GET  -> {edicoes:{...}}
// POST {ops:[{tipo:"set", id, dados:{x, s, del, base?, ord?}} | {tipo:"del", id}]} -> {edicoes, commit}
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

const TOKEN = Deno.env.get("GITHUB_TOKEN") || "";
const REPO = Deno.env.get("GITHUB_REPO") || "";
const RAMO = Deno.env.get("GITHUB_BRANCH") || "main";
const CAMINHO = "docs/edicoes.json";
const API = `${Deno.env.get("GITHUB_API") || "https://api.github.com"}/repos/${REPO}/contents/${CAMINHO}`;
const ID = /^[a-z0-9][a-z0-9-]{2,80}$/;

type Edicao = { x?: string; s?: string; del?: boolean; base?: string; ord?: number };

const gh = (url: string, init: RequestInit = {}) =>
  fetch(url, {
    ...init,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "rag-tendencias-design",
      ...(init.headers || {}),
    },
  });

const b64 = {
  dec: (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0))),
  enc: (s: string) => { const b = new TextEncoder().encode(s); let t = ""; for (const x of b) t += String.fromCharCode(x); return btoa(t); },
};

async function ler(): Promise<{ edicoes: Record<string, Edicao>; sha: string | null }> {
  const r = await gh(`${API}?ref=${RAMO}`);
  if (r.status === 404) return { edicoes: {}, sha: null };
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status} ao ler ${CAMINHO}`);
  const d = await r.json();
  return { edicoes: JSON.parse(b64.dec(d.content) || "{}"), sha: d.sha };
}

function limpa(id: string, d: Record<string, unknown>): Edicao {
  const e: Edicao = {};
  if (typeof d.x === "string") { const x = d.x.trim().slice(0, 6000); if (!x) throw new Error(`Texto vazio em ${id}`); e.x = x; }
  if (typeof d.s === "string") e.s = d.s.trim().slice(0, 300);
  e.del = !!d.del;
  if (d.base !== undefined) {
    if (typeof d.base !== "string" || !ID.test(d.base)) throw new Error(`base inválida em ${id}`);
    e.base = d.base;
    e.ord = Number.isFinite(Number(d.ord)) ? Number(d.ord) : Date.now();
  }
  return e;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (!TOKEN || !REPO) return json({ erro: "GITHUB_TOKEN e GITHUB_REPO não foram configurados no Supabase." }, 500);
  try {
    if (req.method === "GET") return json({ edicoes: (await ler()).edicoes });
    if (req.method !== "POST") return json({ erro: "use GET ou POST" }, 405);
    if (limitado(req, 60, 10 * 60_000)) return json({ erro: "Muitas edições seguidas. Espere alguns minutos." }, 429);

    const corpo = await req.json().catch(() => null);
    const ops = Array.isArray(corpo?.ops) ? corpo.ops.slice(0, 5) : [];
    if (!ops.length) return json({ erro: "Nenhuma operação." }, 400);
    for (const op of ops) if (typeof op?.id !== "string" || !ID.test(op.id) || !["set", "del"].includes(op.tipo)) return json({ erro: "Operação inválida." }, 400);

    // Duas tentativas: se outra pessoa salvou ao mesmo tempo, relê o arquivo e aplica de novo.
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const { edicoes, sha } = await ler();
      for (const op of ops) {
        if (op.tipo === "del") delete edicoes[op.id];
        else edicoes[op.id] = limpa(op.id, op.dados || {});
      }
      if (Object.keys(edicoes).length > 5000) return json({ erro: "Limite de edições atingido." }, 400);
      const conteudo = JSON.stringify(edicoes, null, 1) + "\n";
      const ids = ops.map((o: { id: string }) => o.id).join(", ");
      const r = await gh(API, {
        method: "PUT",
        body: JSON.stringify({ message: `Edição de chunk: ${ids}`, content: b64.enc(conteudo), branch: RAMO, ...(sha ? { sha } : {}) }),
      });
      if (r.status === 409 || r.status === 422) continue;
      if (!r.ok) throw new Error(`GitHub respondeu ${r.status} ao salvar: ${(await r.text()).slice(0, 200)}`);
      const d = await r.json();
      return json({ edicoes, commit: d?.commit?.html_url || null });
    }
    return json({ erro: "Outra edição foi salva ao mesmo tempo. Tente de novo." }, 409);
  } catch (e) {
    return json({ erro: (e as Error).message || "Erro inesperado." }, 500);
  }
});
