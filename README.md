# RAG: Tendências de design

Site que mostra como as tendências de design evoluíram entre 2021 e 2026, a partir de 21 relatórios (Adobe, Figma, dentsu, Monotype, Design Better, Designlab, zeroheight e Asia Design Prize).

Você pesquisa um tema e recebe:
- um resumo da evolução do tema;
- um texto por ano;
- as páginas dos relatórios de onde as informações saíram, que abrem o PDF na página citada.

Há também uma tela de **Chunks**, onde dá para ver como os relatórios foram divididos e agrupados e editar os pedaços de texto.

## Como funciona

```
Navegador (GitHub Pages)                Supabase Edge Functions
┌──────────────────────────┐   POST    ┌──────────────────────┐
│ docs/index.html          │ ────────▶ │ responder            │ ──▶ API do Claude (Sonnet 5.5)
│  · busca BM25 por ano    │           │  monta o prompt      │
│  · mostra trechos e PDFs │ ◀──────── │                      │
│  · tela de chunks        │           ├──────────────────────┤
│                          │ ────────▶ │ chunks               │ ──▶ GitHub API: commit em
│                          │           │  lê/grava edições    │     docs/edicoes.json
│                          │           ├──────────────────────┤
│                          │ ────────▶ │ embeddings           │ ──▶ gte-small + pgvector
└──────────────────────────┘           │  busca por significado│     (banco do Supabase)
                                       └──────────────────────┘
```

- **A busca** roda no navegador e não precisa de servidor. Ela procura palavras (BM25) nos chunks de cada ano e junta os resultados de várias consultas.
- **O resumo** é escrito pelo Claude Sonnet 5.5. O site chama a função `responder` do Supabase, que guarda a chave da API e monta o prompt. A pergunta é antes reescrita em consultas de busca pelo Claude Haiku 5.5, mais rápido e barato.
- **As edições de chunks** são salvas pela função `chunks`. Cada edição vira um commit no arquivo `docs/edicoes.json`. O `docs/dados.json` original nunca é alterado, então qualquer edição pode ser desfeita pelo histórico do GitHub.
- **Se a API do Claude não responder:** a busca, os trechos, os PDFs e os chunks continuam funcionando. Só o resumo fica indisponível.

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
| `scripts/` | Geração dos chunks e dos clusters, otimização de PDFs |
| `.github/workflows/` | Tarefa que impede o Supabase gratuito de pausar |

## Passo a passo

Você vai precisar de contas no **GitHub**, no **Supabase** (gratuita) e no **Console da Anthropic** (pago por uso).

### 1. Publicar o site no GitHub Pages
1. No repositório, abra **Settings → Pages**.
2. Em **Build and deployment**, escolha **Deploy from a branch**, a branch `main` e a pasta `/docs`.
3. Espere cerca de 1 minuto. O site fica em `https://yanhillworks.github.io/rag-tendencias-design/`.

Nesse ponto a busca e os PDFs já funcionam. O resumo e a edição precisam dos passos seguintes.

### 2. Chave da API do Claude
1. Crie uma conta em <https://console.anthropic.com>.
2. Em **Billing**, cadastre um cartão e coloque créditos.
3. Em **Limits**, defina um limite de gasto mensal. Como o site não tem senha, qualquer pessoa com o link gera custo.
4. Em **API Keys**, clique em **Create Key** e copie a chave, que começa com `sk-ant-`. Ela aparece uma vez só.

Cada pergunta custa cerca de 2 a 3 centavos de dólar. O site mostra o consumo de cada resposta, embaixo do seletor de estilo.

### 3. Token do GitHub (para salvar as edições)
1. Abra <https://github.com/settings/personal-access-tokens/new> (**Fine-grained token**).
2. Em **Repository access**, escolha **Only select repositories** e marque este repositório.
3. Em **Permissions → Repository permissions → Contents**, escolha **Read and write**.
4. Gere o token e copie. Ele aparece uma vez só.

### 4. Supabase
Tudo pelo navegador, sem instalar nada.

1. **Criar o projeto:** entre em <https://supabase.com>, clique em **New project**, dê um nome, crie uma senha do banco (guarde-a) e escolha a região **South America (São Paulo)**. Plano **Free**.
2. **Tabela de atividade:** no menu lateral, abra **SQL Editor**, cole o conteúdo de [`supabase/ping.sql`](supabase/ping.sql) e clique em **Run**.
3. **Segredos:** abra **Edge Functions → Secrets** e adicione:
   - `ANTHROPIC_API_KEY` = a chave do Claude (etapa 2)
   - `GITHUB_TOKEN` = o token do GitHub (etapa 3)
   - `GITHUB_REPO` = `yanhillworks/rag-tendencias-design`
   - `SITE_ORIGIN` = `https://yanhillworks.github.io`
4. **Função `responder`:**
   - Em **Edge Functions → Functions**, clique em **Deploy a new function → Via Editor**.
   - Apague o código de exemplo e cole todo o conteúdo de [`supabase/functions/responder/index.ts`](supabase/functions/responder/index.ts). No GitHub, use o botão **Copy raw file**.
   - Dê o nome **`responder`**, exatamente assim, e clique em **Deploy**.
5. **Função `chunks`:** faça o mesmo com [`supabase/functions/chunks/index.ts`](supabase/functions/chunks/index.ts) e o nome **`chunks`**.
6. **Desligar a verificação de JWT:** abra cada uma das duas funções, vá em **Details** e desligue **Verify JWT** (ou **Enforce JWT Verification**). Depois clique em **Save**. O site não tem login, então essa verificação bloquearia todos os pedidos.
7. **Anotar o Project ref:** é o código que aparece no endereço do projeto, `https://supabase.com/dashboard/project/SEU-PROJECT-REF`. Ele vai na etapa 5.

Se preferir a linha de comando, também funciona: `supabase functions deploy responder --no-verify-jwt` (e o mesmo para `chunks`), com os segredos definidos por `supabase secrets set`.

### 5. Ligar o site às funções
Edite `docs/config.js`:
```js
window.RAG_CONFIG = {
  funcoes: "https://SEU-PROJECT-REF.supabase.co/functions/v1"
};
```
Faça o commit. Em cerca de 1 minuto o site passa a gerar resumos e a aceitar edições.

### 6. Evitar que o Supabase pause
O plano gratuito pausa projetos que ficam uma semana sem atividade no banco. Uma tarefa automática do GitHub faz uma leitura simples duas vezes por semana para evitar isso; ela só precisa de dois segredos.
1. No Supabase, abra **Project Settings → API Keys** e copie a **Publishable key** (começa com `sb_publishable_`). O endereço do projeto é `https://SEU-PROJECT-REF.supabase.co`.
2. No GitHub, abra o repositório → **Settings → Secrets and variables → Actions → New repository secret** e crie:
   - `SUPABASE_URL` = `https://SEU-PROJECT-REF.supabase.co`
   - `SUPABASE_KEY` = a Publishable key
3. Para testar, abra **Actions → Manter Supabase ativo → Run workflow**. Em menos de um minuto aparece um visto verde.

## Busca por significado (embeddings com pgvector)
Além da busca por palavras (BM25), o site pode buscar por significado. Na tela de resultado, o seletor **Busca** tem três opções:
- **Palavras:** BM25, a busca original, que acha os chunks com as mesmas palavras da pergunta.
- **Significado:** embeddings, que acham chunks com sentido parecido mesmo sem as mesmas palavras.
- **Híbrida:** junta as duas listas por RRF. É a opção padrão.

Os embeddings são gerados pelo modelo **gte-small**, que roda dentro do Supabase (grátis, sem conta nova), e ficam numa tabela com **pgvector**. O gte-small foi treinado em inglês; como a pergunta também é reescrita em consultas em inglês, isso funciona bem para os relatórios, que são quase todos em inglês.

### Ligar a busca por significado (uma vez)
1. No Supabase, abra **SQL Editor**, cole o conteúdo de [`supabase/embeddings.sql`](supabase/embeddings.sql) e clique em **Run**.
2. Em **Edge Functions → Functions → Deploy a new function → Via Editor**, cole o conteúdo de [`supabase/functions/embeddings/index.ts`](supabase/functions/embeddings/index.ts), dê o nome **`embeddings`** e clique em **Deploy**. Não precisa de segredos novos.
3. Abra a função `embeddings`, vá em **Details** e desligue **Verify JWT**.
4. No site, abra **Chunks** e clique em **Atualizar embeddings**. Os 1.243 chunks são processados em lotes, o que leva alguns minutos. Deixe a página aberta até aparecer "1.243 de 1.243 chunks atualizados".

Depois disso, os embeddings se mantêm sozinhos: quando alguém salva, divide, junta ou exclui um chunk, o site refaz o embedding daquele chunk. Se você regenerar o `dados.json`, clique de novo em **Atualizar embeddings**; só os chunks que mudaram são refeitos.

## Regras de escrita das respostas
- O jeito de escrever as respostas (subtítulo no Resumo, intertítulos por subtema em cada ano, blocos de dados, parágrafos curtos) fica em [`docs/regras-resposta.md`](docs/regras-resposta.md).
- A função `responder` lê esse arquivo a cada pergunta, com cache de 1 minuto. Para mudar as regras, basta editar o arquivo e fazer o commit, sem republicar a função.
- Se o arquivo não puder ser lido, a função usa uma versão mínima das regras.

## Estilo da resposta
- O Claude Sonnet 5.5 não aceita o parâmetro de temperatura; a API devolve erro se ele for enviado.
- As respostas usam sempre o estilo **fiel aos trechos**: ficam o mais perto possível do que os relatórios dizem, sem tirar conclusões que eles não afirmem.
- A função `responder` também conhece os estilos `equilibrado` e `interpretativo`. As instruções de cada estilo ficam em `ESTILOS`, em `supabase/functions/responder/index.ts`. Para usar outro estilo, troque `const ESTILO="fiel"` em `docs/index.html`.
- Embaixo das abas de ano aparece quanto cada resposta custou.
- Para trocar o modelo, configure o segredo `CLAUDE_MODEL`, por exemplo `claude-opus-5-5`, e atualize os preços em `PRECO` no `docs/index.html`.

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
- **Custo:** cada resposta é cobrada na sua conta da Anthropic. Mantenha um limite de gasto mensal no Console.
- **Tempo limite:** no plano gratuito, as Edge Functions do Supabase encerram a resposta em 150 segundos. Uma resposta normal do Sonnet 5.5 leva bem menos que isso.
- **Uso:** as funções têm um limite simples de pedidos por IP para evitar abuso.
