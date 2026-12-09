"""
Limpeza e divisão do texto em chunks.

- remover_repeticoes: tira linhas que se repetem em muitas páginas (rodapés, cabeçalhos).
- limpar: espaços e linhas em branco repetidos, hífen invisível.
- criar_chunks: corta cada página em pedaços de até TAMANHO_CHUNK caracteres, sem partir frases,
  repetindo os últimos SOBREPOSICAO caracteres do pedaço anterior. Páginas com menos de
  120 caracteres viram o título de seção dos chunks seguintes.
"""
import re
from collections import Counter

TAMANHO_CHUNK = 900
SOBREPOSICAO = 150

def remover_repeticoes(paginas: list[str]) -> list[str]:
    """
    Limpeza: remove linhas que se repetem em muitas páginas
    (rodapés como "12 Figma's 2026 AI report", avisos de cookies, campos de formulário).
    Isso evita que o índice fique poluído com texto sem conteúdo.
    """
    if len(paginas) < 3:
        return paginas

    def chave(linha):  # ignora números (ex.: número da página no rodapé)
        return re.sub(r"\d+", "#", linha.strip().lower())

    contagem = Counter()
    for pg in paginas:
        contagem.update({chave(l) for l in pg.splitlines() if l.strip()})
    limite = max(2, int(len(paginas) * 0.4))
    repetidas = {k for k, n in contagem.items() if n >= limite and len(k) < 80}

    return ["\n".join(l for l in pg.splitlines() if chave(l) not in repetidas)
            for pg in paginas]


def limpar(texto: str) -> str:
    texto = texto.replace("­", "")                   # hífen invisível
    texto = re.sub(r"[ \t]+", " ", texto)                  # espaços repetidos
    texto = re.sub(r"\n{3,}", "\n\n", texto)               # linhas em branco repetidas
    return texto.strip()


_FIM_DE_FRASE = re.compile(r"(?<=[.!?”\"])\s+")


def _frases(texto: str) -> list[str]:
    corrido = re.sub(r"\s*\n\s*", " ", texto).strip()  # junta as linhas quebradas do PDF
    return [f for f in _FIM_DE_FRASE.split(corrido) if f.strip()]


def _dividir(texto: str, tamanho: int, sobreposicao: int) -> list[str]:
    frases, pedacos, atual = _frases(texto), [], ""
    for frase in frases:
        # frase gigante (ex.: tabela sem pontuação): corta na marra
        while len(frase) > tamanho:
            pedacos.append(frase[:tamanho]); frase = frase[tamanho - sobreposicao:]
        if atual and len(atual) + len(frase) + 1 > tamanho:
            pedacos.append(atual)
            # começa o próximo pedaço com o final do anterior (sobreposição)
            cauda = atual[-sobreposicao:]
            cauda = cauda[cauda.find(" ") + 1:] if " " in cauda else cauda
            atual = f"{cauda} {frase}"
        else:
            atual = f"{atual} {frase}".strip()
    if atual:
        pedacos.append(atual)
    return pedacos


def criar_chunks(documento: dict,
                 tamanho: int = TAMANHO_CHUNK,
                 sobreposicao: int = SOBREPOSICAO) -> list[dict]:
    chunks, secao = [], ""
    for pg in documento["paginas"]:
        texto = pg["texto"]
        if not texto.strip():
            continue
        # Páginas quase vazias costumam ser títulos de capítulo:
        # guardamos como "seção" e usamos como contexto dos próximos chunks.
        if len(texto) < 120:
            if pg["pagina"] == 1:  # capa: só o título do documento, não é seção
                continue
            secao = re.sub(r"\s+", " ", re.sub(r"\b\d{1,3}\b", "", texto)).strip(" →")
            continue
        for i, pedaco in enumerate(_dividir(texto, tamanho, sobreposicao)):
            if len(pedaco) < 60:  # migalhas sem conteúdo
                continue
            chunks.append({
                "id": f"{documento['arquivo']}#p{pg['pagina']}-{i}",
                "arquivo": documento["arquivo"],
                "fonte": documento["fonte"],
                "titulo": documento["titulo"],
                "pagina": pg["pagina"],
                "secao": secao,
                "texto": pedaco,
            })
    return chunks
