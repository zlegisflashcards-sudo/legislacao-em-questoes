export type ScopeAccessRelease = { produto_id: string | null };
export type ScopeAccessProductLaw = { produto_id: string; recorte_id: string | null };

export function availableLawStudyAccess(releases: ScopeAccessRelease[], productLinks: ScopeAccessProductLaw[]) {
  const full = releases.some((release) => release.produto_id === null) || productLinks.some((link) => link.recorte_id === null);
  return { full, recorteIds: [...new Set(productLinks.flatMap((link) => typeof link.recorte_id === "string" ? [link.recorte_id] : []))] };
}

type DirectScopeGrant = { recorte_id: string; artigos_filtro: string };

/** A liberação individual vale só para o recorte publicado e o filtro
 * explícito que foram aprovados. Editar ou remover o filtro exige nova revisão. */
export function isDirectArticleScopeGranted(
  grants: DirectScopeGrant[],
  scope: { id: string; artigos_filtro?: string | null; status_publicacao?: string },
) {
  const filter = scope.artigos_filtro?.trim();
  return scope.status_publicacao === "ativa" && !!filter &&
    grants.some((grant) => grant.recorte_id === scope.id && grant.artigos_filtro === filter);
}

/** Cap every fresh content read to the IDs authorized for this request. */
export function questionsAllowedByStudyScope<T extends { id: string }>(
  context: { recorte: { id: string } | null; questionIds?: string[] },
  questions: T[],
): T[] {
  if (!context.recorte) return questions;
  const allowed = new Set(context.questionIds ?? []);
  return questions.filter((question) => allowed.has(question.id));
}
