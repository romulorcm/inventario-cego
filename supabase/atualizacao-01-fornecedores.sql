-- Atualização 1: tabela de fornecedores (todas as indústrias). Rode uma vez no SQL Editor.
create table if not exists fornecedores (
  codfornec integer primary key,
  nome text not null
);
alter table fornecedores enable row level security;
drop policy if exists supervisor_tudo on fornecedores;
create policy supervisor_tudo on fornecedores for all to authenticated using (true) with check (true);
revoke all on fornecedores from anon;
grant select, insert, update, delete on fornecedores to authenticated;
