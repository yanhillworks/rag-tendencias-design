// Cabeçalhos CORS: o site no GitHub Pages chama estas funções de outro domínio.
// SITE_ORIGIN = "https://yanhillworks.github.io" restringe quem pode chamar; vazio = qualquer origem.
const ORIGEM = Deno.env.get("SITE_ORIGIN") || "*";

export const cors = {
  "Access-Control-Allow-Origin": ORIGEM,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Max-Age": "86400",
};

export function json(dados: unknown, status = 200): Response {
  return new Response(JSON.stringify(dados), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8" } });
}

// Limite simples de chamadas por IP (vale por instância da função; é uma proteção básica contra abuso).
const janelas = new Map<string, number[]>();
export function limitado(req: Request, max: number, janelaMs: number): boolean {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "?";
  const agora = Date.now();
  const lista = (janelas.get(ip) || []).filter((t) => agora - t < janelaMs);
  lista.push(agora);
  janelas.set(ip, lista);
  return lista.length > max;
}
