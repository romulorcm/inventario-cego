-- Inventário cego: banco do app (Supabase / PostgreSQL)
-- Rode este arquivo inteiro uma vez no SQL Editor do Supabase.
-- Conferentes (sem login) só falam com o banco pelas funções conf_*.
-- O supervisor entra com e-mail e senha (Supabase Auth) e tem acesso às tabelas.

create extension if not exists pgcrypto;

create table if not exists conferentes (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  matricula integer,             -- matrícula WinThor (opcional): vai para CODFUNCCONTn
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

create table if not exists fornecedores (
  codfornec integer primary key,
  nome text not null
);

create table if not exists produtos (
  codprod integer primary key,
  codfornec integer not null,
  descricao text not null,
  embalagem text,
  unidade text,
  qtunitcx numeric not null default 1
);
create index if not exists produtos_fornec on produtos (codfornec);

create table if not exists codigos (
  codbarras text primary key,    -- sem zeros à esquerda
  codprod integer not null references produtos (codprod) on delete cascade,
  fator numeric not null default 1,   -- unidades de estoque por leitura
  origem text                    -- EAN, DUN ou EMB (PCEMBALAGEM)
);

create table if not exists inventarios (
  id bigserial primary key,
  nome text not null,            -- ex.: Depósito 1 - YPE
  industria text not null,
  codfornecs integer[] not null,
  numinvent integer,             -- número gerado na montagem da 1147
  status text not null default 'ABERTO'
    check (status in ('ABERTO','EM_CONTAGEM','COMPARADO','EM_RECONTAGEM','CONFERIDO','EXPORTADO')),
  usuario1 uuid references conferentes (id),
  usuario2 uuid references conferentes (id),
  recontador uuid references conferentes (id),
  enc1 timestamptz,
  enc2 timestamptz,
  enc3 timestamptz,
  divergentes jsonb not null default '[]',  -- [{chave, codprod, codbarras, descricao}], sem quantidades
  criado_em timestamptz not null default now()
);

create table if not exists leituras (
  id uuid primary key,           -- gerado no celular: reenvio não duplica
  inventario_id bigint not null references inventarios (id) on delete cascade,
  conferente_id uuid not null references conferentes (id),
  contagem smallint not null check (contagem in (1,2,3)),
  codbarras text not null,
  tipo text,                     -- EAN, DUN, EMB, MANUAL, SEM_CODIGO
  codprod integer,               -- nulo = A CADASTRAR
  fator numeric not null default 1,
  quantidade numeric not null,
  a_cadastrar boolean not null default false,
  descricao_informada text,
  embalagem_informada text,
  excluida boolean not null default false,
  lido_em timestamptz not null,
  alterado_em timestamptz,
  recebido_em timestamptz not null default now(),
  dispositivo text
);
create index if not exists leituras_inv on leituras (inventario_id, contagem);

create table if not exists auditoria (
  id bigserial primary key,
  leitura_id uuid not null,
  acao text not null,            -- CRIADA, ALTERADA, EXCLUIDA
  antes jsonb,
  depois jsonb,
  em timestamptz not null default now()
);

create or replace function trg_auditoria() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into auditoria (leitura_id, acao, depois) values (new.id, 'CRIADA', to_jsonb(new));
  elsif new.excluida and not old.excluida then
    insert into auditoria (leitura_id, acao, antes, depois) values (new.id, 'EXCLUIDA', to_jsonb(old), to_jsonb(new));
  elsif new.quantidade is distinct from old.quantidade then
    insert into auditoria (leitura_id, acao, antes, depois) values (new.id, 'ALTERADA', to_jsonb(old), to_jsonb(new));
  end if;
  return new;
end $$;
drop trigger if exists leituras_auditoria on leituras;
create trigger leituras_auditoria after insert or update on leituras
  for each row execute function trg_auditoria();

-- ---------- Segurança ----------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

alter table conferentes enable row level security;
alter table produtos enable row level security;
alter table fornecedores enable row level security;
alter table codigos enable row level security;
alter table inventarios enable row level security;
alter table leituras enable row level security;
alter table auditoria enable row level security;

do $$ declare t text; begin
  foreach t in array array['conferentes','fornecedores','produtos','codigos','inventarios','leituras','auditoria'] loop
    execute format('drop policy if exists supervisor_tudo on %I', t);
    execute format('create policy supervisor_tudo on %I for all to authenticated using (true) with check (true)', t);
    execute format('revoke all on %I from anon', t);
  end loop;
end $$;

-- ---------- Funções do conferente (anon) ----------

-- Qual contagem este conferente faz neste inventário agora (null = nenhuma)
create or replace function _minha_contagem(i inventarios, p_conf uuid) returns smallint
language sql stable as $$
  select case
    when i.status = 'EM_RECONTAGEM' and i.recontador = p_conf and i.enc3 is null then 3
    when i.status = 'EM_CONTAGEM' and i.usuario1 = p_conf and i.enc1 is null then 1
    when i.status = 'EM_CONTAGEM' and i.usuario2 = p_conf and i.enc2 is null then 2
  end::smallint
$$;

create or replace function conf_inventarios() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(x order by x.nome), '[]'::json) from (
    select i.id, i.nome, i.industria, i.status,
      (select json_agg(json_build_object('id', c.id, 'nome', c.nome, 'contagem', _minha_contagem(i, c.id)))
         from conferentes c
        where c.id in (i.usuario1, i.usuario2, i.recontador)
          and _minha_contagem(i, c.id) is not null) as conferentes
    from inventarios i
    where i.status in ('EM_CONTAGEM','EM_RECONTAGEM')
  ) x
$$;

create or replace function conf_carga(p_inv bigint) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'produtos', (select coalesce(json_agg(json_build_object('p', p.codprod, 'd', p.descricao, 'e', p.embalagem, 'u', p.unidade, 'q', p.qtunitcx)), '[]')
                   from produtos p, inventarios i where i.id = p_inv and p.codfornec = any (i.codfornecs)),
    'codigos', (select coalesce(json_agg(json_build_object('c', c.codbarras, 'p', c.codprod, 'f', c.fator, 'o', c.origem)), '[]')
                   from codigos c join produtos p on p.codprod = c.codprod, inventarios i
                  where i.id = p_inv and p.codfornec = any (i.codfornecs)),
    'recontagem', (select case when i.status = 'EM_RECONTAGEM' then i.divergentes else '[]'::jsonb end
                     from inventarios i where i.id = p_inv)
  )
$$;

create or replace function conf_salvar(p_leituras jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare l jsonb; i inventarios; ok uuid[] := '{}'; rej uuid[] := '{}'; c smallint;
begin
  for l in select * from jsonb_array_elements(p_leituras) loop
    select * into i from inventarios where id = (l->>'inventario_id')::bigint;
    c := _minha_contagem(i, (l->>'conferente_id')::uuid);
    if c is null or c <> (l->>'contagem')::smallint then
      rej := rej || (l->>'id')::uuid;
      continue;
    end if;
    insert into leituras (id, inventario_id, conferente_id, contagem, codbarras, tipo, codprod, fator,
                          quantidade, a_cadastrar, descricao_informada, embalagem_informada, excluida,
                          lido_em, alterado_em, dispositivo)
    values ((l->>'id')::uuid, i.id, (l->>'conferente_id')::uuid, c, l->>'codbarras', l->>'tipo',
            (l->>'codprod')::integer, coalesce((l->>'fator')::numeric, 1), (l->>'quantidade')::numeric,
            coalesce((l->>'a_cadastrar')::boolean, false), l->>'descricao_informada', l->>'embalagem_informada',
            coalesce((l->>'excluida')::boolean, false), (l->>'lido_em')::timestamptz,
            (l->>'alterado_em')::timestamptz, l->>'dispositivo')
    on conflict (id) do update set quantidade = excluded.quantidade, excluida = excluded.excluida,
      alterado_em = excluded.alterado_em
    where leituras.conferente_id = excluded.conferente_id;
    ok := ok || (l->>'id')::uuid;
  end loop;
  return json_build_object('ok', ok, 'rejeitadas', rej);
end $$;

create or replace function conf_minhas(p_inv bigint, p_conf uuid) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(l order by l.lido_em desc), '[]'::json) from (
    select l.id, l.contagem, l.codbarras, l.tipo, l.codprod, l.fator, l.quantidade, l.a_cadastrar,
           l.descricao_informada, l.embalagem_informada, l.lido_em
      from leituras l join inventarios i on i.id = l.inventario_id
     where l.inventario_id = p_inv and l.conferente_id = p_conf and not l.excluida
       and l.contagem = _minha_contagem(i, p_conf)
  ) l
$$;

create or replace function conf_encerrar(p_inv bigint, p_conf uuid) returns text
language plpgsql security definer set search_path = public as $$
declare i inventarios; c smallint;
begin
  select * into i from inventarios where id = p_inv for update;
  c := _minha_contagem(i, p_conf);
  if c is null then return 'SEM_CONTAGEM_ABERTA'; end if;
  if c = 1 then update inventarios set enc1 = now() where id = p_inv;
  elsif c = 2 then update inventarios set enc2 = now() where id = p_inv;
  else update inventarios set enc3 = now() where id = p_inv; end if;
  return 'OK';
end $$;

revoke all on function conf_inventarios(), conf_carga(bigint), conf_salvar(jsonb),
  conf_minhas(bigint, uuid), conf_encerrar(bigint, uuid) from public;
grant execute on function conf_inventarios(), conf_carga(bigint), conf_salvar(jsonb),
  conf_minhas(bigint, uuid), conf_encerrar(bigint, uuid) to anon, authenticated;
