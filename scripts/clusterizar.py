"""Depois do build.py: dá a cada chunk um id estável, um cluster temático (TF-IDF + KMeans) e uma posição 2D (t-SNE) para o mapa."""
import json, collections
from pathlib import Path
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer, ENGLISH_STOP_WORDS
from sklearn.cluster import KMeans
from sklearn.decomposition import TruncatedSVD
from sklearn.preprocessing import normalize
from sklearn.manifold import TSNE

ARQ = Path(__file__).resolve().parent.parent / "docs" / "dados.json"
d = json.loads(ARQ.read_text(encoding="utf-8")); C = d["chunks"]
PT = set("de da do das dos que em um uma para com por na no nas nos se os as ao à é mais como mas ou seu sua seus suas sobre também ser são foi está estão isso essa esse este esta entre quando muito já ainda pelo pela pelos pelas eles elas ele ela nós você vocês".split())
EXTRA = {"design","designers","designer","trends","trend","report","monotype","adobe","figma","dentsu","creative","type","new","like","just","way","ways","people","percent","page","agency","supporting","typeface","typefaces","studio"}
v = TfidfVectorizer(stop_words=list(ENGLISH_STOP_WORDS | PT | EXTRA), min_df=3, max_df=.4, ngram_range=(1, 2), sublinear_tf=True, token_pattern=r"(?u)\b[^\W\d_]{3,}\b")
X = v.fit_transform([c["x"] for c in C])
Z = normalize(TruncatedSVD(100, random_state=0).fit_transform(X))
km = KMeans(12, n_init=20, random_state=0).fit(Z); lab = km.labels_
# Nomes dados olhando as palavras de cada grupo. Se mudar os relatórios, os grupos mudam: renomeie aqui.
NOMES = ["Imagem, conteúdo visual e IA generativa", "Design asiático: espaço, luz e atmosfera", "IA e o ofício do designer (textos em português)",
         "Tipografia, cultura e sociedade", "Redes sociais e plataformas", "Tipografia, política e protesto",
         "Satisfação e colaboração no trabalho (textos em português)", "Marcas, consumo e comunidade", "Rotina de trabalho e carreira",
         "Equipes, ferramentas e IA no fluxo de trabalho", "Identidade visual e fontes", "Mundos virtuais, games e experiências"]
termos = np.array(v.get_feature_names_out())
clusters = []
for k in range(12):
    idx = np.where(lab == k)[0]
    cen = np.asarray(X[idx].mean(0)).ravel()
    clusters.append({"nome": NOMES[k], "termos": [t for t in termos[cen.argsort()[::-1][:8]]],
                     "fontes": collections.Counter(C[i]["f"] for i in idx).most_common()})
xy = TSNE(2, perplexity=35, init="pca", random_state=0, metric="cosine").fit_transform(Z)
xy = (xy - xy.min(0)) / (xy.max(0) - xy.min(0))
cont = collections.Counter()
for i, c in enumerate(C):
    slug = c["img"].rsplit("-p", 1)[0]
    cont[(slug, c["p"])] += 1
    c["id"] = f'{slug}-p{c["p"]}-{cont[(slug, c["p"])]}'
    c["k"] = int(lab[i]); c["m"] = [round(float(xy[i, 0]), 4), round(float(xy[i, 1]), 4)]
d["clusters"] = clusters
d["chunking"] = {"tamanho": 900, "sobreposicao": 150}
data = json.dumps(d, ensure_ascii=False, separators=(",", ":")).replace("},{", "},\n{")
ARQ.write_text(data, encoding="utf-8")
print(len(C), "chunks;", len(set(c["id"] for c in C)), "ids únicos")
for k, cl in enumerate(clusters): print(k, cl["nome"], sum(1 for c in C if c["k"] == k), cl["termos"][:5])
