-- Busca por significado (embeddings) com pgvector.
-- Rode uma vez no SQL Editor do Supabase. Pode rodar de novo sem problema.

-- 1. Extensão pgvector
create extension if not exists vector with schema extensions;

-- 2. Um embedding (384 números, modelo gte-small) por chunk
create table if not exists public.chunk_embeddings (
  id         text primary key,          -- id do chunk, ex.: adobe26-p4-1
  ano        int  not null,
  hash       text not null,             -- impressão digital do texto; muda quando o chunk é editado
  embedding  extensions.vector(384) not null,
  atualizado timestamptz not null default now()
);
create index if not exists chunk_embeddings_ano on public.chunk_embeddings (ano);

-- Só a função "embeddings" (que entra direto no banco) lê e grava esta tabela.
alter table public.chunk_embeddings enable row level security;

-- 3. Grava ou atualiza o embedding de um chunk
create or replace function public.salvar_embedding(p_id text, p_ano int, p_hash text, p_vetor text)
returns void
language sql
set search_path = public, extensions
as $$
  insert into public.chunk_embeddings (id, ano, hash, embedding, atualizado)
  values (p_id, p_ano, p_hash, p_vetor::extensions.vector, now())
  on conflict (id) do update
    set ano = excluded.ano, hash = excluded.hash, embedding = excluded.embedding, atualizado = now();
$$;

-- 4. Os n chunks de um ano mais parecidos com a consulta (distância de cosseno)
create or replace function public.buscar_embeddings(p_vetor text, p_ano int, p_n int)
returns table (id text, similaridade float)
language sql stable
set search_path = public, extensions
as $$
  select e.id, 1 - (e.embedding <=> p_vetor::extensions.vector) as similaridade
  from public.chunk_embeddings e
  where e.ano = p_ano
  order by e.embedding <=> p_vetor::extensions.vector
  limit p_n;
$$;

-- As funções acima não devem ser chamadas pela API pública, só pela Edge Function.
revoke execute on function public.salvar_embedding(text, int, text, text) from public, anon, authenticated;
revoke execute on function public.buscar_embeddings(text, int, int) from public, anon, authenticated;
