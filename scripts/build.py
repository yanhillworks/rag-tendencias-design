"""
Gera docs/dados.json e docs/paginas/*.webp a partir dos PDFs em docs/relatorios/.

Uso (na raiz do repositório):
    python scripts/build.py
    python scripts/clusterizar.py

Para incluir um relatório: copie o PDF para docs/relatorios/ e acrescente uma entrada em
scripts/relatorios.json (arquivo, fonte, titulo, ano, slug). O slug não pode ter espaços.
"""
import json, os, re, sys
from pathlib import Path
import pymupdf, pdfplumber
from PIL import Image

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
from chunking import remover_repeticoes, limpar, criar_chunks

RAIZ = AQUI.parent
SITE = RAIZ / "docs"
PDFS = SITE / "relatorios"
IMGS = SITE / "paginas"
IMGS.mkdir(exist_ok=True)
pymupdf.TOOLS.mupdf_display_errors(False)

BAD = re.compile(r"[ˇ\x13\x14\x15\x16\x17\x18\x19�]")
ESPACADAS = re.compile(r"(?:\b\w ){6,}")


def paginas(caminho):
    """Texto de cada página. Usa PyMuPDF; cai para o pdfplumber quando o texto sai com caracteres quebrados."""
    d = pymupdf.open(caminho); out = []
    with pdfplumber.open(caminho) as pl:
        for i, pg in enumerate(d):
            a = pg.get_text()
            b = pl.pages[i].dedupe_chars().extract_text() or ""
            t = b if (BAD.search(a) or len(a.strip()) < 0.6 * len(b.strip())) else a
            if ESPACADAS.search(t):  # letras espaçadas ("W e l c o m e"): usa as palavras do PyMuPDF
                linhas = {}
                for w in pg.get_text("words"): linhas.setdefault((w[5], w[6]), []).append(w[4])
                t = "\n".join(" ".join(v) for v in linhas.values())
            t = re.sub(r"\s\(\s*\n", "\n", t)                                          # "(" soltos no fim da linha
            t = re.sub(r"https?://\S+", "", t)                                        # links
            t = re.sub(r"(?i)\b(adobe ?stock|stocksy)[^\n]{0,40}\|\s*\d{6,}", "", t)  # créditos de foto
            t = re.sub(r"\|\s*\d{8,}", "", t)
            out.append(t)
    return d, out


def destaque(pg, texto):
    """Retângulo (em % da página) que cobre o trecho, para marcar na miniatura e no PDF."""
    words = texto.split(); rects = []
    for i in range(0, max(1, len(words) - 6), 4):
        frag = " ".join(words[i:i + 7])
        if re.search(r"[’'“”\"—–•→|]", frag) or len(frag) < 20: continue
        rs = pg.search_for(frag)
        if len(rs) == 1: rects += rs
    if not rects: return None
    box = None
    for b in [pymupdf.Rect(b[:4]) for b in pg.get_text("blocks") if b[6] == 0]:
        if any(b.intersects(r) for r in rects): box = b if box is None else box | b
    if box is None:
        box = rects[0]
        for r in rects[1:]: box |= r
    ys0 = min(r.y0 for r in rects); ys1 = max(r.y1 for r in rects)
    box.y0 = max(box.y0, ys0 - 14); box.y1 = min(box.y1, ys1 + 14)
    R = pg.rect; p = 4
    x0, y0, x1, y1 = max(0, box.x0 - p), max(0, box.y0 - p), min(R.width, box.x1 + p), min(R.height, box.y1 + p)
    return [round(x0 / R.width * 100, 2), round(y0 / R.height * 100, 2),
            round((x1 - x0) / R.width * 100, 2), round((y1 - y0) / R.height * 100, 2)]


def main():
    lista = json.loads((AQUI / "relatorios.json").read_text(encoding="utf-8"))
    chunks, docs = [], []
    for r in lista:
        caminho = PDFS / r["arquivo"]; slug = r["slug"]
        if not caminho.exists():
            print("FALTA o PDF:", caminho); continue
        d, brutas = paginas(str(caminho))
        limpas = [limpar(p) for p in remover_repeticoes(brutas)]
        doc = {"arquivo": r["arquivo"], "fonte": r["fonte"], "titulo": r["titulo"],
               "paginas": [{"pagina": i, "texto": t} for i, t in enumerate(limpas, 1)]}
        cs = criar_chunks(doc)
        for c in cs:
            pg = d[c["pagina"] - 1]; nome = f"{slug}-p{c['pagina']}.webp"
            if not (IMGS / nome).exists():
                z = 640 / pg.rect.width; pix = pg.get_pixmap(matrix=pymupdf.Matrix(z, z))
                Image.frombytes("RGB", (pix.width, pix.height), pix.samples).save(IMGS / nome, "WEBP", quality=66, method=6)
            if slug == "monotype24":  # citações decorativas letra a letra, que repetem o corpo do texto
                c["texto"] = re.sub(r"\s*(?:\b\S ){6,}\S?", " ", c["texto"]).strip()
            item = {"f": r["fonte"], "t": r["titulo"], "a": r["ano"], "p": c["pagina"], "s": c["secao"], "x": c["texto"], "img": nome}
            h = destaque(pg, c["texto"])
            if h: item["hl"] = h
            chunks.append(item)
        docs.append({"fonte": r["fonte"], "titulo": r["titulo"], "ano": r["ano"], "paginas": len(d), "chunks": len(cs)})
        print(r["ano"], r["fonte"], "—", r["titulo"], ":", len(d), "páginas,", len(cs), "chunks", flush=True)
    dados = json.dumps({"docs": docs, "chunks": chunks}, ensure_ascii=False, separators=(",", ":")).replace("},{", "},\n{")
    (SITE / "dados.json").write_text(dados, encoding="utf-8")
    print(len(chunks), "chunks no total. Agora rode: python scripts/clusterizar.py")


if __name__ == "__main__":
    main()
