begin;

-- These records are not purchases, and must never be projected into the
-- full-law access view. A grant is usable only on the matching article filter.
create table public.liberacoes_recortes_alunos (
  aluno_id uuid not null references public.alunos(id) on delete cascade,
  lei_id bigint not null,
  recorte_id uuid not null,
  artigos_filtro text not null check (length(artigos_filtro) between 1 and 500 and artigos_filtro = btrim(artigos_filtro)),
  criada_em timestamptz not null default now(),
  revogada_em timestamptz,
  primary key (aluno_id, recorte_id),
  foreign key (recorte_id, lei_id) references public.recortes_leis(id, lei_id) on delete cascade
);

alter table public.liberacoes_recortes_alunos enable row level security;
revoke all on table public.liberacoes_recortes_alunos from public, anon, authenticated;
grant select, insert, update on table public.liberacoes_recortes_alunos to service_role;

commit;
