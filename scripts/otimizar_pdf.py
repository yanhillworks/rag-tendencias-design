"""
Diminui um PDF recomprimindo só as fotos (200 dpi, JPEG 85). Texto e vetores não mudam.
Compara todas as páginas antes e depois e, se alguma cor mudar, mantém o original.

Uso:  python scripts/otimizar_pdf.py caminho/do/original.pdf docs/relatorios/novo.pdf
"""
import shutil, sys
import numpy as np
import pymupdf
from PIL import Image

pymupdf.TOOLS.mupdf_display_errors(False)


def miniatura(pg):
    pix = pg.get_pixmap(matrix=pymupdf.Matrix(.5, .5))
    im = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    return np.asarray(im.resize((max(1, im.width // 8), max(1, im.height // 8)), Image.BOX)).astype(int)


def main(origem, destino):
    d = pymupdf.open(origem)
    d.rewrite_images(dpi_threshold=220, dpi_target=200, quality=85, lossy=True, lossless=True, bitonal=False, color=True, gray=True)
    d.save(destino, garbage=3, deflate=True, use_objstms=1); d.close()
    a, b = pymupdf.open(origem), pymupdf.open(destino)
    pior = max((np.abs(miniatura(a[i]) - miniatura(b[i])).mean() for i in range(a.page_count)), default=0)
    ta, tb = a.page_count, b.page_count; a.close(); b.close()
    import os
    s0, s1 = os.path.getsize(origem), os.path.getsize(destino)
    if ta != tb or pior > 1.0 or s1 >= s0:
        shutil.copyfile(origem, destino)
        print(f"Mantive o original ({s0/1e6:.1f} MB): a compressão mudaria a página ou não reduziria o tamanho.")
    else:
        print(f"{s0/1e6:.1f} MB -> {s1/1e6:.1f} MB (diferença de cor máxima {pior:.2f})")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
