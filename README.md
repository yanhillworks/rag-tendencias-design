# RAG: Tendências de design

Site que mostra como as tendências de design evoluíram entre 2021 e 2026, a partir de 21 relatórios (Adobe, Figma, dentsu, Monotype, Design Better, Designlab, zeroheight e Asia Design Prize).

Você pesquisa um tema e recebe:
- um resumo da evolução do tema;
- um texto por ano;
- as páginas dos relatórios de onde as informações saíram, que abrem o PDF na página citada.

Há também uma tela de **Chunks**, onde dá para ver como os relatórios foram divididos e agrupados e editar os pedaços de texto.

## Como funciona

```
Navegador (GitHub Pages)                Supabase Edge Functions            Seu computador
┌──────────────────────────┐   POST    ┌──────────────────────┐   túnel   ┌──────────────┐
│ docs/index.html          │ ────────▶ │ responder            │ ────────▶ │ ngrok        │
│  · busca BM25 por ano    │           │  monta o prompt e    │  (ngrok)  │   ↓          │
│  · mostra trechos e PDFs │ ◀──────── │  pede ao Ollama      │ ◀──────── │ Ollama       │
│  · tela de chunks        │           ├──────────────────────┤           └──────────────┘
│                          │ ────────▶ │ chunks               │ ──▶ GitHub API: commit em
└──────────────────────────┘           │  lê/grava edições    │     docs/edicoes.json
                                       └──────────────────────┘
```

- **A busca** roda no navegador e não precisa de servidor. Ela procura palavras (BM25) nos chunks de cada ano e junta os resultados de várias consultas.
- **O resumo** é escrito por um modelo do Ollama no seu computador. O site chama a função `responder` do Supabase, que repassa o pedido ao Ollama pelo túnel do ngrok. O endereço do túnel fica guardado só no Supabase e nunca aparece no site.
- **As edições de chunks** são salvas pela função `chunks`. Cada edição vira um commit no arquivo `docs/edicoes.json`. O `docs/dados.json` original nunca é alterado, então qualquer edição pode ser desfeita pelo histórico do GitHub.
- **Quando o seu computador está desligado:** a busca, os trechos, os PDFs e a leitura dos chunks continuam funcionando. Só o resumo escrito pelo modelo fica indisponível.

## Estrutura

| Pasta / arquivo | O que é |
|---|---|
| `docs/` | O site publicado pelo GitHub Pages |
| `docs/index.html` | A página inteira (HTML, CSS e JavaScript, sem build) |
| `docs/config.js` | **O único arquivo que você precisa editar no site**: o endereço das funções |
| `docs/dados.json` | Os 1.243 chunks, com relatório, página, destaque, cluster e posição no mapa |
| `docs/edicoes.json` | As edições feitas na tela de Chunks |
| `docs/relatorios/` | Os PDFs (fotos recomprimidas a 200 dpi; texto e vetores intactos) |
| `docs/paginas/` | Miniaturas das páginas citadas |
| `docs/pdfjs/` | O leitor de PDF (pdf.js 3.11) |
| `supabase/functions/` | As duas Edge Functions (`responder` e `chunks`) |
| `scripts/` | Geração dos chunks e dos clusters, otimização de PDFs, atalho do ngrok |
| `.github/workflows/` | Tarefa que impede o Supabase gratuito de pausar |

## Passo a passo

Você vai precisar de contas gratuitas no **GitHub**, no **Supabase** e no **ngrok**, além do **Ollama** instalado no seu computador.

### 1. Publicar o site no GitHub Pages
1. Envie este repositório para o seu GitHub.
2. No repositório, abra **Settings → Pages**.
3. Em **Build and deployment**, escolha **Deploy from a branch**, a branch `main` e a pasta `/docs`.
4. Espere cerca de 1 minuto. O site fica em `https://yanhillworks.github.io/rag-tendencias-design/`.

Nesse ponto a busca e os PDFs já funcionam. O resumo e a edição precisam dos passos seguintes.

### 2. Ollama no seu computador
1. Instale o Ollama: <https://ollama.com/download>.
2. No terminal (PowerShell), baixe um modelo:
   ```
   ollama pull qwen2.5:7b
   ```
   - O `qwen2.5:7b` (cerca de 4,7 GB) escreve bem em português e pede uns 8 GB de memória. Com placa de vídeo, responde bem mais rápido.
   - Em computadores mais fracos, use `qwen2.5:3b`.
   - Com folga de memória, `qwen2.5:14b` responde melhor.
3. Deixe o aplicativo do Ollama aberto (ícone na bandeja do Windows).

### 3. Túnel do ngrok
O Supabase precisa alcançar o Ollama, que só responde dentro do seu computador. O ngrok cria um endereço público fixo para ele.

1. Crie uma conta em <https://ngrok.com> e instale o ngrok.
2. No terminal, conecte sua conta:
   ```
   ngrok config add-authtoken SEU-TOKEN
   ```
3. No painel do ngrok, em **Domains**, pegue o domínio estático gratuito, por exemplo `algo-aleatorio.ngrok-free.app`.
4. Edite `scripts/ligar-ollama.bat`, troque `SEU-DOMINIO` pelo seu domínio e dê dois cliques no arquivo. A janela precisa ficar aberta enquanto você quiser que o site gere respostas.
   - O comando dentro do arquivo é este:
     ```
     ngrok http 11434 --url=SEU-DOMINIO.ngrok-free.app --host-header="localhost:11434"
     ```
   - Em versões antigas do ngrok, troque `--url=` por `--domain=`.

### 4. Token do GitHub (para salvar as edições)
1. Abra <https://github.com/settings/personal-access-tokens/new> (**Fine-grained token**).
2. Em **Repository access**, escolha **Only select repositories** e marque este repositório.
3. Em **Permissions → Repository permissions → Contents**, escolha **Read and write**.
4. Gere o token e copie. Ele aparece uma vez só.

### 5. Supabase
1. Crie um projeto em <https://supabase.com> (plano Free).
2. Em **SQL Editor**, cole e rode o conteúdo de `supabase/ping.sql`.
3. Instale a CLI do Supabase (<https://supabase.com/docs/guides/cli>) e, na pasta do repositório, rode:
   ```
   supabase login
   supabase link --project-ref SEU-PROJECT-REF
   supabase secrets set OLLAMA_URL=https://SEU-DOMINIO.ngrok-free.app OLLAMA_MODEL=qwen2.5:7b
   supabase secrets set GITHUB_TOKEN=SEU-TOKEN GITHUB_REPO=yanhillworks/rag-tendencias-design
   supabase secrets set SITE_ORIGIN=https://yanhillworks.github.io
   supabase functions deploy responder --no-verify-jwt
   supabase functions deploy chunks --no-verify-jwt
   ```
   O **Project ref** é o código que aparece no endereço do projeto: `https://supabase.com/dashboard/project/SEU-PROJECT-REF`.

### 6. Ligar o site às funções
Edite `docs/config.js`:
```js
window.RAG_CONFIG = {
  funcoes: "https://SEU-PROJECT-REF.supabase.co/functions/v1"
};
```
Faça o commit. Em cerca de 1 minuto o site passa a gerar resumos e a aceitar edições.

### 7. Evitar que o Supabase pause
O plano gratuito pausa projetos que ficam uma semana sem atividade no banco.
1. No GitHub, abra **Settings → Secrets and variables → Actions → New repository secret** e crie:
   - `SUPABASE_URL` = `https://SEU-PROJECT-REF.supabase.co`
   - `SUPABASE_ANON_KEY` = a chave **anon public**, que fica em **Project Settings → API** no Supabase.
2. A tarefa `.github/workflows/manter-supabase-ativo.yml` passa a rodar duas vezes por semana. Para testar, abra **Actions → Manter Supabase ativo → Run workflow**.

## Temperatura
- Na tela de resultado há um controle de **temperatura**, de 0 a 1,5, e o botão **Gerar de novo**.
- Valores baixos deixam o texto mais fiel aos trechos e mais repetível; valores altos, mais variado.
- O valor fica guardado no navegador de cada pessoa.

## Adicionar ou trocar relatórios
1. Instale as dependências (uma vez):
   ```
   pip install -r scripts/requirements.txt
   ```
2. Copie o PDF para `docs/relatorios/`. Para diminuir o arquivo sem perder texto nem cores, rode:
   ```
   python scripts/otimizar_pdf.py original.pdf docs/relatorios/slug.pdf
   ```
   O GitHub recusa arquivos acima de 100 MB.
3. Acrescente uma entrada em `scripts/relatorios.json` (`arquivo`, `fonte`, `titulo`, `ano`, `slug`).
4. Gere os chunks e os clusters:
   ```
   python scripts/build.py
   python scripts/clusterizar.py
   ```
5. Os nomes dos clusters ficam na lista `NOMES` de `scripts/clusterizar.py`. Se os grupos mudarem, renomeie lá e rode o script de novo.
6. Faça o commit de `docs/`.

**Atenção:** as edições em `docs/edicoes.json` apontam para o id de cada chunk, como `adobe26-p4-1` (relatório, página e posição). Se você regenerar um relatório e a divisão dele mudar, as edições daquele relatório podem passar a apontar para outro trecho. Confira na tela de Chunks com o filtro **Só editados**.

## Desfazer edições
- Na tela de Chunks, use **Voltar ao original** ou **Restaurar**.
- Pelo GitHub, abra o histórico de `docs/edicoes.json` e reverta o commit.

## Limites e cuidados
- **Sem senha:** qualquer pessoa com o link pesquisa e edita chunks. Cada edição fica registrada como commit e pode ser revertida.
- **Repositório público:** os PDFs completos dos relatórios ficam disponíveis para download no GitHub.
- **Tempo limite:** no plano gratuito, as Edge Functions do Supabase encerram a resposta em 150 segundos. Se o seu modelo demorar mais que isso, use um modelo menor.
- **Uso:** as funções têm um limite simples de pedidos por IP para evitar abuso.
