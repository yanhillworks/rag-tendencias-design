-- Rode uma vez no SQL Editor do Supabase. A tabela só serve para o GitHub Actions gerar atividade
-- e o projeto gratuito não ser pausado.
create table if not exists public.ping (id int primary key);
insert into public.ping (id) values (1) on conflict do nothing;
grant select on public.ping to anon, authenticated;
alter table public.ping enable row level security;
drop policy if exists "leitura publica" on public.ping;
create policy "leitura publica" on public.ping for select using (true);
