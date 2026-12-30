import { getSupabaseServerClient } from "@/lib/supabase-server";
import { mainQuestions, mainStructure } from "@/lib/questions-main-server";
import { descendantsForScope } from "@/lib/law-question-scope-resolution";
import { availableLawStudyAccess, isDirectArticleScopeGranted } from "@/lib/law-question-scope-context";
import { studyQuestionsInScope } from "@/lib/tjsp-question-article-filter";
import { collectPages } from "@/lib/law-question-pagination";

export { availableLawStudyAccess } from "@/lib/law-question-scope-context";

export type LawStudyContext = {
  recorteId: string | null;
  nome: string;
  questionCount: number;
  structureIds: number[] | null;
  questionIds?: string[];
  availability: "ready" | "coming_soon";
};

type Release = { produto_id: string | null };
type ProductLaw = { produto_id: string; recorte_id: string | null };
type Scope = { id: string; artigos_filtro?: string | null; nome: string; acesso_gratuito?: boolean; status_publicacao?: "ativa" | "em_breve" };
type BatchRelease = Release & { lei_id: number };
type BatchProductLaw = ProductLaw & { lei_id: number };
type BatchScope = Scope & { lei_id: number };
type StructureLink = { recorte_id: string; structure_id: number };

const QUESTION_PAGE_SIZE = 200;

/**
 * A listagem de Minhas Leis pode abranger muitas leis. O PostgREST aplica um
 * teto de linhas à resposta, portanto uma única consulta em lote pode omitir
 * questões das leis posteriores. Paginar com uma ordenação estável mantém a
 * contagem do card no mesmo universo ativo do estudo.
 */
async function activeQuestionsForLaws(lawIds: number[]) {
  const db = getSupabaseServerClient();
  return collectPages<{ id: string; lei_id: number; structure_id: number | null; ordem: string }>(async (from, to) => {
    const result = await db.from("questions").select("id,lei_id,structure_id,ordem").in("lei_id", lawIds).eq("ativo", true).order("id").range(from, to);
    if (result.error) throw new Error(`Não foi possível carregar as questões dos contextos de estudo: ${result.error.message}`);
    return result.data ?? [];
  }, QUESTION_PAGE_SIZE);
}

/**
 * Resolve os contextos que pertencem a uma lei liberada ao aluno.
 * A liberação comercial é sempre integral; o recorte apenas orienta o estudo
 * dentro da mesma lei e não é um produto independente.
 */
export async function listLawStudyContexts(studentId: string, lawId: number): Promise<LawStudyContext[]> {
  const db = getSupabaseServerClient();
  const freeLawResult = await db.from("leis").select("acesso_gratuito,status_publicacao").eq("id", lawId).eq("ativo", true).in("status_publicacao", ["ativa", "em_breve"]).maybeSingle();
  if (freeLawResult.error) throw new Error(`Não foi possível verificar os contextos de estudo: ${freeLawResult.error.message}`);
  if (!freeLawResult.data) return [];
  const fullPublished = freeLawResult.data.status_publicacao === "ativa";
  const isFreeLaw = fullPublished && freeLawResult.data.acesso_gratuito === true;
  const releasesResult = await db.from("liberacoes_leis").select("produto_id").eq("aluno_id", studentId).eq("lei_id", lawId).eq("status", "ativo");
  if (releasesResult.error) throw new Error(`Não foi possível verificar os contextos de estudo: ${releasesResult.error.message}`);
  const releases = (releasesResult.data ?? []) as Release[];
  const productIds = [...new Set(releases.flatMap((release) => typeof release.produto_id === "string" ? [release.produto_id] : []))];
  const productLinksResult = productIds.length
    ? await db.from("produto_leis").select("produto_id,recorte_id").eq("lei_id", lawId).in("produto_id", productIds)
    : { data: [] as ProductLaw[], error: null };
  if (productLinksResult.error) throw new Error(`Não foi possível verificar os contextos de estudo: ${productLinksResult.error.message}`);
  const productLinks = (productLinksResult.data ?? []) as ProductLaw[];
  const access = availableLawStudyAccess(releases, productLinks);
  const fullAccess = isFreeLaw || access.full;
  const requestedScopeIds = access.recorteIds;
  const scopesResult = await db.from("recortes_leis").select("id,nome,acesso_gratuito,status_publicacao,artigos_filtro").eq("lei_id", lawId).eq("ativo", true).in("status_publicacao", ["ativa", "em_breve"]);
  if (scopesResult.error) throw new Error(`Não foi possível carregar os recortes liberados: ${scopesResult.error.message}`);
  const scopes = (scopesResult.data ?? []) as Scope[];
  // This table is intentionally separate from liberacoes_leis. A scoped grant
  // never participates in any of the existing full-law authorization paths.
  const directResult = fullAccess || !scopes.length ? { data: [], error: null } :
    await db.from("liberacoes_recortes_alunos").select("recorte_id,artigos_filtro").eq("aluno_id", studentId).eq("lei_id", lawId).is("revogada_em", null);
  // A server rolled out before the migration may continue to serve preexisting
  // access, but can never authorize a direct grant when its table is unavailable.
  const directGrants = directResult.error ? [] : (directResult.data ?? []);
  const [questions, structure, scopeLinksResult] = await Promise.all([
    mainQuestions(lawId),
    mainStructure(lawId),
    scopes.length ? db.from("recortes_leis_estrutura").select("recorte_id,structure_id").in("recorte_id", scopes.map((scope) => scope.id)) : Promise.resolve({ data: [] as Array<{ recorte_id: string; structure_id: number }>, error: null }),
  ]);
  if (scopeLinksResult.error) throw new Error(`Não foi possível carregar a estrutura dos recortes liberados: ${scopeLinksResult.error.message}`);
  const linksByScope = new Map<string, number[]>();
  for (const link of scopeLinksResult.data ?? []) linksByScope.set(link.recorte_id, [...(linksByScope.get(link.recorte_id) ?? []), link.structure_id]);
  const contexts: LawStudyContext[] = fullPublished && fullAccess ? [{ recorteId: null, nome: "Lei completa", questionCount: questions.length, structureIds: null, questionIds: questions.map((question) => question.id), availability: "ready" }] : [];
  for (const scope of scopes) {
    if (!fullAccess && !scope.acesso_gratuito && !requestedScopeIds.includes(scope.id) &&
      !isDirectArticleScopeGranted(directGrants, scope)) continue;
    const selected = linksByScope.get(scope.id) ?? [];
    const structureIds = descendantsForScope(structure, selected);
    const scopedQuestions = studyQuestionsInScope(questions, structureIds, lawId, scope.id, scope.artigos_filtro);
    contexts.push({ recorteId: scope.id, nome: scope.nome, questionCount: scopedQuestions.length, structureIds, questionIds: scopedQuestions.map((question) => question.id), availability: scope.status_publicacao === "em_breve" ? "coming_soon" : "ready" });
  }
  return contexts;
}

/**
 * Resolve os contextos de todas as leis visíveis em consultas agrupadas. A lista
 * do aluno precisa mostrar a quantidade própria de cada recorte sem transformar
 * cada card em uma nova consulta ao banco.
 */
export async function listLawStudyContextsByLaw(studentId: string, lawIds: number[]) {
  const uniqueLawIds = [...new Set(lawIds)];
  const contextsByLaw = new Map<number, LawStudyContext[]>(uniqueLawIds.map((lawId) => [lawId, []]));
  if (!uniqueLawIds.length) return contextsByLaw;
  const db = getSupabaseServerClient();
  const releasesResult = await db.from("liberacoes_leis").select("lei_id,produto_id").eq("aluno_id", studentId).eq("status", "ativo").in("lei_id", uniqueLawIds);
  if (releasesResult.error) throw new Error(`Não foi possível verificar os contextos de estudo: ${releasesResult.error.message}`);
  const releases = (releasesResult.data ?? []) as BatchRelease[];
  const productIds = [...new Set(releases.flatMap((item) => typeof item.produto_id === "string" ? [item.produto_id] : []))];
  const linksResult = productIds.length ? await db.from("produto_leis").select("lei_id,produto_id,recorte_id").in("produto_id", productIds).in("lei_id", uniqueLawIds) : { data: [] as BatchProductLaw[], error: null };
  if (linksResult.error) throw new Error(`Não foi possível verificar os contextos de estudo: ${linksResult.error.message}`);
  const links = (linksResult.data ?? []) as BatchProductLaw[];
  const scopeIds = [...new Set(links.flatMap((link) => typeof link.recorte_id === "string" ? [link.recorte_id] : []))];
  const activeScopesResult = await db.from("recortes_leis").select("id,lei_id,nome,acesso_gratuito,status_publicacao,artigos_filtro").eq("ativo", true).in("lei_id", uniqueLawIds).in("status_publicacao", ["ativa", "em_breve"]).order("nome");
  if (activeScopesResult.error) throw new Error(`Não foi possível carregar os recortes liberados: ${activeScopesResult.error.message}`);
  const scopes = (activeScopesResult.data ?? []) as BatchScope[];
  const activeScopeIds = new Set(scopes.map((scope) => scope.id));
  const [questions, structureResult, scopeLinksResult, freeLawsResult] = await Promise.all([
    activeQuestionsForLaws(uniqueLawIds),
    db.from("law_structure").select("id,lei_id,parent_id").in("lei_id", uniqueLawIds).eq("ativo", true),
    activeScopeIds.size ? db.from("recortes_leis_estrutura").select("recorte_id,structure_id").in("recorte_id", [...activeScopeIds]) : Promise.resolve({ data: [] as StructureLink[], error: null }),
    db.from("leis").select("id,acesso_gratuito,status_publicacao").in("id", uniqueLawIds).eq("ativo", true).in("status_publicacao", ["ativa", "em_breve"]),
  ]);
  if (structureResult.error) throw new Error(`Não foi possível carregar a estrutura dos contextos de estudo: ${structureResult.error.message}`);
  if (scopeLinksResult.error || freeLawsResult.error) throw new Error(`Não foi possível carregar a estrutura dos recortes liberados: ${scopeLinksResult.error?.message ?? freeLawsResult.error?.message}`);
  const publishedLawIds = new Set((freeLawsResult.data ?? []).filter((law) => law.status_publicacao === "ativa").map((law) => law.id));
  const visibleLawIds = new Set((freeLawsResult.data ?? []).map((law) => law.id));
  const freeLawIds = new Set((freeLawsResult.data ?? []).flatMap((law) => law.status_publicacao === "ativa" && law.acesso_gratuito === true ? [law.id] : []));
  const questionsByLaw = new Map<number, Array<{ id: string; structure_id: number | null; ordem: string }>>();
  for (const question of questions) questionsByLaw.set(question.lei_id, [...(questionsByLaw.get(question.lei_id) ?? []), question]);
  const structureByLaw = new Map<number, Array<{ id: number; parent_id: number | null }>>();
  for (const node of structureResult.data ?? []) structureByLaw.set(node.lei_id, [...(structureByLaw.get(node.lei_id) ?? []), node]);
  const linksByLaw = new Map<number, BatchProductLaw[]>();
  for (const link of links) linksByLaw.set(link.lei_id, [...(linksByLaw.get(link.lei_id) ?? []), link]);
  const scopeLinksById = new Map<string, number[]>();
  for (const link of (scopeLinksResult.data ?? []) as StructureLink[]) scopeLinksById.set(link.recorte_id, [...(scopeLinksById.get(link.recorte_id) ?? []), link.structure_id]);
  const scopesByLaw = new Map<number, BatchScope[]>();
  for (const scope of scopes) scopesByLaw.set(scope.lei_id, [...(scopesByLaw.get(scope.lei_id) ?? []), scope]);
  for (const lawId of uniqueLawIds) {
    if (!visibleLawIds.has(lawId)) continue;
    const releasesForLaw = releases.filter((release) => release.lei_id === lawId);
    const productLinks = linksByLaw.get(lawId) ?? [];
    const productAccess = availableLawStudyAccess(releasesForLaw, productLinks);
    const access = { full: freeLawIds.has(lawId) || productAccess.full, recorteIds: productAccess.recorteIds };
    const questions = questionsByLaw.get(lawId) ?? [];
    const structure = structureByLaw.get(lawId) ?? [];
    const contexts: LawStudyContext[] = publishedLawIds.has(lawId) && access.full ? [{ recorteId: null, nome: "Lei completa", questionCount: questions.length, structureIds: null, questionIds: questions.map((question) => question.id), availability: "ready" }] : [];
    for (const scope of scopesByLaw.get(lawId) ?? []) {
      if (!access.full && !scope.acesso_gratuito && !access.recorteIds.includes(scope.id)) continue;
      const structureIds = descendantsForScope(structure, scopeLinksById.get(scope.id) ?? []);
      const scopedQuestions = studyQuestionsInScope(questions, structureIds, lawId, scope.id, scope.artigos_filtro);
      contexts.push({ recorteId: scope.id, nome: scope.nome, questionCount: scopedQuestions.length, structureIds, questionIds: scopedQuestions.map((question) => question.id), availability: scope.status_publicacao === "em_breve" ? "coming_soon" : "ready" });
    }
    contextsByLaw.set(lawId, contexts);
  }
  return contextsByLaw;
}

/** Compatibilidade para consumidores que precisam apenas da quantidade de contextos. */
export async function countLawStudyContexts(studentId: string, lawIds: number[]) {
  const contextsByLaw = await listLawStudyContextsByLaw(studentId, lawIds);
  return new Map([...contextsByLaw].map(([lawId, contexts]) => [lawId, contexts.length]));
}
