-- Independent publication: a published excerpt never publishes the parent law.
-- All commercial entitlements, existing product IDs and full-law publication gates remain unchanged.
begin;

create or replace function public.obter_meus_atalhos()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  with aluno as (
    select id from public.alunos where user_id = auth.uid()
  ),
  liberacoes as (
    select l.lei_id, l.produto_id
    from public.liberacoes_leis l join aluno a on a.id = l.aluno_id
    where l.status = 'ativo'
  ),
  personalizados as (
    select e.id, e.nome from public.editais_personalizados_alunos e
    join aluno a on a.id = e.aluno_id
  ),
  atalhos_pessoais as (
    select ep.lei_id, lei.slug, lei.titulo, ep.ordem, ep.recorte_id,
      recorte.nome recorte_nome, ep.atalho_cor,
      (lei.status_publicacao = 'ativa' and lei.acesso_gratuito) or coalesce(recorte.acesso_gratuito, false) or exists (
        select 1 from liberacoes r
        left join public.produto_leis pl on pl.produto_id = r.produto_id and pl.lei_id = ep.lei_id
        where r.lei_id = ep.lei_id
          and (r.produto_id is null or (pl.produto_id is not null and (pl.recorte_id is null or pl.recorte_id is not distinct from ep.recorte_id)))
      ) as tem_acesso
    from personalizados e
    join public.editais_personalizados_leis ep on ep.edital_id = e.id
    join public.leis lei on lei.id = ep.lei_id and lei.ativo and lei.status_publicacao in ('ativa', 'em_breve')
    left join public.recortes_leis recorte on recorte.id = ep.recorte_id and recorte.lei_id = ep.lei_id and recorte.ativo and recorte.status_publicacao = 'ativa'
    where (ep.recorte_id is null and lei.status_publicacao = 'ativa') or recorte.id is not null
  ),
  editais_prontos as (
    select p.id, p.nome,
      coalesce(jsonb_agg(jsonb_build_object(
        'leiId', lei.id, 'slug', lei.slug, 'titulo', lei.titulo,
        'recorteId', pl.recorte_id, 'recorteNome', recorte.nome,
        'cor', public.cor_atalho_por_categoria(lei.categoria),
        'temAcesso', (lei.status_publicacao = 'ativa' and lei.acesso_gratuito) or coalesce(recorte.acesso_gratuito, false) or exists (
          select 1 from liberacoes r
          left join public.produto_leis acesso on acesso.produto_id = r.produto_id and acesso.lei_id = lei.id
          where r.lei_id = lei.id
            and (r.produto_id is null or (acesso.produto_id is not null and (acesso.recorte_id is null or acesso.recorte_id is not distinct from pl.recorte_id)))
        )
      ) order by pl.ordem, lei.id), '[]'::jsonb) as leis
    from public.produtos p
    join public.produto_leis pl on pl.produto_id = p.id
    join public.leis lei on lei.id = pl.lei_id and lei.ativo and lei.status_publicacao in ('ativa', 'em_breve')
    left join public.recortes_leis recorte on recorte.id = pl.recorte_id and recorte.lei_id = lei.id and recorte.ativo and recorte.status_publicacao = 'ativa'
    where p.tipo_produto = 'edital' and p.ativo
      and ((pl.recorte_id is null and lei.status_publicacao = 'ativa') or recorte.id is not null)
    group by p.id, p.nome, p.ordem
  ),
  disponiveis as (
    select distinct lei.id as lei_id, lei.slug, lei.titulo, null::uuid as recorte_id, null::text as recorte_nome,
      public.cor_atalho_por_categoria(lei.categoria) as cor
    from public.leis lei
    where lei.ativo and lei.status_publicacao = 'ativa' and (
      lei.acesso_gratuito or exists (
        select 1 from liberacoes r
        left join public.produto_leis pl on pl.produto_id = r.produto_id and pl.lei_id = lei.id
        where r.lei_id = lei.id and (r.produto_id is null or (pl.produto_id is not null and pl.recorte_id is null))
      )
    )
    union
    select distinct lei.id, lei.slug, lei.titulo, recorte.id, recorte.nome,
      public.cor_atalho_por_categoria(lei.categoria)
    from public.leis lei
    join public.produto_leis pl on pl.lei_id = lei.id and pl.recorte_id is not null
    join public.recortes_leis recorte on recorte.id = pl.recorte_id and recorte.lei_id = lei.id and recorte.ativo and recorte.status_publicacao = 'ativa'
    join liberacoes r on r.lei_id = lei.id and r.produto_id = pl.produto_id
    where lei.ativo and lei.status_publicacao in ('ativa', 'em_breve')
  )
  select jsonb_build_object(
    'minhaSelecao', jsonb_build_object(
      'nome', coalesce((select nome from personalizados limit 1), 'Minha seleção'),
      'leis', coalesce((select jsonb_agg(jsonb_build_object(
        'leiId', lei_id, 'slug', slug, 'titulo', titulo, 'ordem', ordem,
        'recorteId', recorte_id, 'recorteNome', recorte_nome,
        'cor', atalho_cor, 'temAcesso', tem_acesso
      ) order by ordem, lei_id) from atalhos_pessoais), '[]'::jsonb)
    ),
    'selecoesProntas', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'leis', leis) order by nome) from editais_prontos), '[]'::jsonb),
    'leisDisponiveis', coalesce((select jsonb_agg(jsonb_build_object('leiId', lei_id, 'slug', slug, 'titulo', titulo, 'recorteId', recorte_id, 'recorteNome', recorte_nome, 'cor', cor) order by titulo, recorte_nome) from disponiveis), '[]'::jsonb)
  );
$function$;

create or replace function public.obter_minhas_leis()
returns table (id bigint,slug text,titulo text,nome_curto text,descricao text,codigo text,categoria text,thumbnail_url text,ordem integer,fontes_ativas bigint,total_flashcards bigint,versao_material text,revisado_em date,publicado_em date,situacao_atualizacao text,houve_alteracao_legislativa boolean,referencia_normativa_atual text,tipo_referencia_normativa text)
language sql stable security definer set search_path='' as $function$
  with aluno_atual as (select id from public.alunos where user_id=auth.uid()), acessos as (
    select liberacao.lei_id,count(*)::bigint as fontes_ativas from public.liberacoes_leis liberacao join aluno_atual aluno on aluno.id=liberacao.aluno_id where liberacao.status='ativo' group by liberacao.lei_id
  ), visiveis as (
    select lei.id,coalesce(acessos.fontes_ativas,0::bigint) as fontes_ativas
    from public.leis lei left join acessos on acessos.lei_id=lei.id
    where lei.ativo=true and exists(select 1 from aluno_atual)
      and (
        (lei.status_publicacao = 'ativa' and (lei.acesso_gratuito or acessos.lei_id is not null))
        or (lei.status_publicacao in ('ativa','em_breve') and exists (
          select 1 from public.recortes_leis r
          where r.lei_id=lei.id and r.ativo=true and r.status_publicacao='ativa'
            and (r.acesso_gratuito=true or exists (
              select 1 from public.liberacoes_leis l join aluno_atual a on a.id=l.aluno_id
              where l.lei_id=lei.id and l.status='ativo'
                and (l.produto_id is null or exists (
                  select 1 from public.produto_leis pl where pl.produto_id=l.produto_id and pl.lei_id=lei.id
                    and (pl.recorte_id is null or pl.recorte_id=r.id)
                ))
            ))
        ))
      )
  )
  select lei.id,lei.slug,lei.titulo,lei.nome_curto,lei.descricao,lei.codigo,lei.categoria,lei.thumbnail_url,lei.ordem,visiveis.fontes_ativas,coalesce(totais.total_flashcards,0::bigint),vigente.versao_material,vigente.revisado_em,vigente.publicado_em,lei.situacao_atualizacao,lei.houve_alteracao_legislativa,case when lei.houve_alteracao_legislativa then lei.ultima_alteracao_referencia else lei.norma_originaria_referencia end,case when lei.houve_alteracao_legislativa then 'alteracao'::text else 'originaria'::text end
  from visiveis join public.leis lei on lei.id=visiveis.id
  left join lateral (select coalesce(sum(material.quantidade_itens),0)::bigint as total_flashcards from public.materiais_leis material where material.lei_id=lei.id and material.ativo=true and material.tipo='flashcards') totais on true
  left join lateral (select material.versao_material,material.revisado_em,material.publicado_em from public.materiais_leis material where material.lei_id=lei.id and material.ativo=true and material.tipo='flashcards' order by material.publicado_em desc nulls last,material.revisado_em desc nulls last,material.ordem,material.id desc limit 1) vigente on true
  order by lei.ordem,lei.titulo,lei.id;
$function$;

revoke all on function public.obter_meus_atalhos() from public, anon, service_role;
grant execute on function public.obter_meus_atalhos() to authenticated;
revoke all on function public.obter_minhas_leis() from public,anon,authenticated,service_role;
grant execute on function public.obter_minhas_leis() to authenticated;

commit;
