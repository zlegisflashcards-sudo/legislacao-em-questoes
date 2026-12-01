import "server-only";

import { exigirAdministrador } from "@/lib/admin-auth";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import type { LegisBotComentario } from "@/lib/legisbot-comentario";
import { normalizedLegisBotLegislation, normalizedLegisBotSourceText } from "@/lib/legisbot/source";
import { articleOrderStructure } from "@/lib/article-order-structure";
import { hasIncisoGranularityPending, validateQuestionStructure, type StructuralValidation } from "@/lib/question-structure-consistency";
import { questionStructurePath, type QuestionStructurePathNode } from "@/lib/question-structure-path";
import { resolveQuestionLegisBotLinks, type QuestionLegisBotResolution } from "@/lib/question-legisbot-links";
import { isArticleQuestionInHierarchy } from "@/lib/article-question-hierarchy";

const LIMIT = 40;

export type ArticleContext = { id: string; slug: string; ordem: string; titulo: string; assunto: string; legislacao: string; lawTitle: string | null; lawCode: string | null; commentsCount: number; questionsCount: number; conflictsCount: number; pendingCount: number; editorialGranularityPending: boolean; granularityDecision: "paragrafo_inteiro" | "recorte_inciso" | null; trusted: boolean; updatedAt: string; legisbot: LegisBotComentario | null; structuralValidation: StructuralValidation | null };
export type ArticleInteraction = { id: string; kind: "comentario" | "legisbot"; slug: string; ordem: string; author: string | null; summary: string; status: string; createdAt: string };
export type ArticleQuestion = { id: string; slug: string; ordem: string; pergunta: string; resposta: string; assunto: string | null; legislacao: string | null; titulo: string | null; structure_id: number | null; ativo: boolean; updated_at: string; legisbotResolution: QuestionLegisBotResolution };
export type ArticleSiblingContext = { ordem: string; reference: string; questionsCount: number; current: boolean };
export type ArticleStructureTrail = { status: "linked"; items: string[] } | { status: "unlinked"; items: [] } | { status: "inconsistent"; items: []; structureIds: number[] };

export function normalizeArticleSearch(value: string) {
  return value.trim().slice(0, 120).replace(/[,%()]/g, " ").replace(/\s+/g, " ");
}

async function lawMetadata(slugs: string[]) {
  if (!slugs.length) return new Map<string, { title: string; code: string | null; shortName: string | null }>();
  const result = await getSupabaseServerClient().from("leis").select("slug,titulo,codigo,nome_curto").in("slug", slugs.map((slug) => slug.toLowerCase()));
  if (result.error) throw new Error("Não foi possível carregar os dados das leis.");
  return new Map((result.data ?? []).map((law) => [String(law.slug).toUpperCase(), { title: String(law.titulo), code: law.codigo ? String(law.codigo) : null, shortName: law.nome_curto ? String(law.nome_curto) : null }]));
}

async function commentCounts(contexts: Array<{ slug: string; ordem: string }>) {
  const db = getSupabaseServerClient();
  const counts = new Map<string, number>();
  await Promise.all(contexts.map(async (item) => {
    const result = await db.from("legisbot_comentarios_comunidade").select("id", { count: "exact", head: true }).eq("slug", item.slug).eq("ordem", item.ordem);
    if (result.error) throw new Error("Não foi possível contar os comentários da comunidade.");
    counts.set(`${item.slug}:${item.ordem}`, result.count ?? 0);
  }));
  return counts;
}

async function questionCounts(contexts: Array<{ slug: string; ordem: string }>) {
  const db = getSupabaseServerClient();
  const counts = new Map<string, number>();
  await Promise.all(contexts.map(async (item) => {
    const result = await db.from("questions").select("id", { count: "exact", head: true }).eq("slug", item.slug.toLowerCase()).eq("ordem", item.ordem).eq("ativo", true);
    if (result.error) throw new Error("Não foi possível contar as questões vinculadas.");
    counts.set(`${item.slug}:${item.ordem}`, result.count ?? 0);
  }));
  return counts;
}

type SourceQuestion = { id: string; slug: string; ordem: string; titulo: string | null; assunto: string | null; legislacao: string | null; updated_at: string };

async function sourceQuestions(rawQuery = "", lawSlug = ""): Promise<SourceQuestion[]> {
  await exigirAdministrador();
  const query = normalizeArticleSearch(rawQuery);
  const db = getSupabaseServerClient();
  let request = db.from("questions").select("id,slug,ordem,titulo,assunto,legislacao,updated_at").eq("ativo", true);
  if (lawSlug) request = request.eq("slug", lawSlug.toLowerCase());
  if (query) {
    const laws = await db.from("leis").select("slug").or(`slug.ilike.%${query}%,titulo.ilike.%${query}%,nome_curto.ilike.%${query}%,codigo.ilike.%${query}%`).limit(LIMIT);
    if (laws.error) throw new Error("Não foi possível pesquisar as leis.");
    const matchingSlugs = (laws.data ?? []).map((law) => String(law.slug));
    const terms = [`slug.ilike.%${query}%`, `ordem.ilike.%${query}%`, `titulo.ilike.%${query}%`, `assunto.ilike.%${query}%`, `artigo.ilike.%${query}%`];
    if (matchingSlugs.length) terms.unshift(`slug.in.(${matchingSlugs.join(",")})`);
    request = request.or(terms.join(","));
  }
  const result = await request.order("updated_at", { ascending: false }).limit(query ? 1000 : 500);
  if (result.error) throw new Error("Não foi possível carregar os contextos das questões.");
  return result.data as SourceQuestion[];
}

async function consolidateQuestionContexts(rows: SourceQuestion[]): Promise<ArticleContext[]> {
  const groups = new Map<string, SourceQuestion[]>(); for (const row of rows) { const key = `${row.slug.toUpperCase()}\u0000${row.ordem}`; groups.set(key, [...(groups.get(key) ?? []), row]); }
  const bases = [...groups.values()].map((group) => group.sort((a, b) => a.id.localeCompare(b.id))[0]);
  const db = getSupabaseServerClient(); const [laws, counts, bots, mappings] = await Promise.all([lawMetadata([...new Set(bases.map((item) => item.slug))]), commentCounts(bases), db.from("legisbot_comentarios").select("*").in("slug", [...new Set(bases.map((item) => item.slug.toUpperCase()))]), db.from("article_context_mappings").select("slug,ordem,granularidade_legislacao").in("slug", [...new Set(bases.map((item) => item.slug.toLowerCase()))])]);
  if (bots.error || mappings.error) throw new Error("Não foi possível carregar os dados agregados do contexto.");
  const botMap = new Map((bots.data ?? []).map((item) => [`${String(item.slug).toUpperCase()}\u0000${String(item.ordem)}`, item as LegisBotComentario]));
  const granularityByContext = new Map<string, "paragrafo_inteiro" | "recorte_inciso">((mappings.data ?? []).flatMap((item) => item.granularidade_legislacao === "paragrafo_inteiro" || item.granularidade_legislacao === "recorte_inciso" ? [[`${String(item.slug).toUpperCase()}\u0000${String(item.ordem)}`, item.granularidade_legislacao] as const] : []));
  return bases.map((base) => { const key = `${base.slug.toUpperCase()}\u0000${base.ordem}`; const group = groups.get(key) ?? []; const law = laws.get(base.slug.toUpperCase()); const legal = new Set(group.map((item) => normalizedLegisBotLegislation(item.legislacao ?? ""))); const subjects = new Set(group.map((item) => normalizedLegisBotSourceText(item.assunto ?? ""))); const structuralValidation = group.map((item) => validateQuestionStructure({ ...item, lawShortName: law?.shortName })).find((item) => item.status !== "valid") ?? null; const granularityDecision = granularityByContext.get(key) ?? null; const editorialGranularityPending = !granularityDecision && group.some((item) => hasIncisoGranularityPending(item)); const conflict = legal.size > 1 || subjects.size > 1 || Boolean(structuralValidation); const bot = botMap.get(key) ?? null; return { id: base.id, slug: base.slug.toUpperCase(), ordem: base.ordem, titulo: base.titulo ?? law?.title ?? base.slug, assunto: base.assunto ?? "", legislacao: base.legislacao ?? "", lawTitle: law?.title ?? null, lawCode: law?.code ?? null, commentsCount: counts.get(`${base.slug}:${base.ordem}`) ?? 0, questionsCount: group.length, conflictsCount: conflict ? 1 : 0, pendingCount: (conflict ? 1 : 0) + (bot?.precisa_revisao || bot?.status === "erro" ? 1 : 0), editorialGranularityPending, granularityDecision, trusted: !conflict, updatedAt: group.reduce((latest, item) => latest > item.updated_at ? latest : item.updated_at, base.updated_at), legisbot: bot, structuralValidation }; });
}

export async function searchArticleContexts(rawQuery: string, lawSlug = ""): Promise<ArticleContext[]> { return consolidateQuestionContexts(await sourceQuestions(rawQuery, lawSlug)); }
export async function listArticleContexts(lawSlug = ""): Promise<ArticleContext[]> { return consolidateQuestionContexts(await sourceQuestions("", lawSlug)); }
export async function listArticleContextLaws() { await exigirAdministrador(); const result = await getSupabaseServerClient().from("leis").select("slug,titulo,codigo").eq("ativo", true).order("titulo"); if (result.error) throw new Error("Não foi possível carregar as leis."); return (result.data ?? []).map((law) => ({ slug: String(law.slug), title: String(law.titulo), code: law.codigo ? String(law.codigo) : null })); }
export async function listTrustedQuestionArticleContexts(): Promise<ArticleContext[]> { return (await listArticleContexts()).filter((item) => item.trusted); }
export async function getArticleContext(slug: string, ordem: string): Promise<ArticleContext | null> {
  await exigirAdministrador();
  const db = getSupabaseServerClient();
  const result = await db.from("questions").select("id,slug,ordem,titulo,assunto,legislacao,updated_at").eq("ativo", true).eq("slug", slug.toLowerCase()).eq("ordem", ordem);
  if (result.error) throw new Error("Não foi possível carregar o contexto das questões.");
  const fromQuestions = (await consolidateQuestionContexts(result.data as SourceQuestion[]))[0];
  if (fromQuestions) return fromQuestions;

  // A prepared reference is an editorial entity in its own right. It must open
  // even when this dispositivo has no active flashcard or community comment.
  const [reference, law] = await Promise.all([
    db.from("legislative_references").select("id,slug,ordem,identificacao,legislacao,updated_at").eq("slug", slug.toLowerCase()).eq("ordem", ordem).or("situacao.is.null,situacao.neq.arquivada").maybeSingle(),
    db.from("leis").select("titulo,codigo").eq("slug", slug.toLowerCase()).maybeSingle(),
  ]);
  if (reference.error || law.error) throw new Error("Não foi possível carregar a referência legislativa.");
  if (!reference.data) return null;
  return {
    id: String(reference.data.id), slug: String(reference.data.slug).toUpperCase(), ordem: String(reference.data.ordem),
    titulo: String(law.data?.titulo ?? reference.data.slug), assunto: String(reference.data.identificacao), legislacao: String(reference.data.legislacao ?? ""),
    lawTitle: law.data?.titulo ? String(law.data.titulo) : null, lawCode: law.data?.codigo ? String(law.data.codigo) : null,
    commentsCount: 0, questionsCount: 0, conflictsCount: 0, pendingCount: 0, editorialGranularityPending: false,
    granularityDecision: null, trusted: true, updatedAt: String(reference.data.updated_at), legisbot: null, structuralValidation: null,
  };
}

export async function getLatestArticleInteractions(): Promise<ArticleInteraction[]> {
  await exigirAdministrador();
  const db = getSupabaseServerClient();
  const [comments, legisbot] = await Promise.all([
    db.from("legisbot_comentarios_comunidade").select("id,user_id,slug,ordem,conteudo,status,created_at").order("created_at", { ascending: false }).limit(30),
    db.from("legisbot_comentarios").select("id,slug,ordem,titulo,assunto,status,created_at").order("created_at", { ascending: false }).limit(30),
  ]);
  if (comments.error || legisbot.error) throw new Error("Não foi possível carregar as últimas interações.");
  const rows = comments.data ?? [];
  const ids = [...new Set(rows.map((row) => String(row.user_id)))];
  const profiles = ids.length ? await db.from("perfis_publicos").select("id,nome_publico").in("id", ids) : { data: [], error: null };
  if (profiles.error) throw new Error("Não foi possível carregar os perfis públicos.");
  const names = new Map((profiles.data ?? []).map((profile) => [String(profile.id), String(profile.nome_publico)]));
  const communityInteractions = rows.map((row) => ({ id: String(row.id), kind: "comentario" as const, slug: String(row.slug), ordem: String(row.ordem), author: names.get(String(row.user_id)) ?? "Estudante Legis", summary: row.conteudo ? String(row.conteudo).slice(0, 180) : "Comentário removido.", status: String(row.status), createdAt: String(row.created_at) }));
  const legisbotInteractions = (legisbot.data ?? []).map((row) => ({ id: String(row.id), kind: "legisbot" as const, slug: String(row.slug), ordem: String(row.ordem), author: null, summary: `Solicitação de explicação: ${String(row.assunto || row.titulo)}`, status: String(row.status), createdAt: String(row.created_at) }));
  return [...communityInteractions, ...legisbotInteractions].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30);
}

export async function getArticleCommunityComments(slug: string, ordem: string, filters: { q?: string; author?: string; status?: string; reported?: boolean } = {}) {
  await exigirAdministrador();
  const db = getSupabaseServerClient();
  const q = normalizeArticleSearch(filters.q ?? "");
  const author = normalizeArticleSearch(filters.author ?? "");
  let authorIds: string[] | null = null;
  if (author) {
    const profileResult = await db.from("perfis_publicos").select("id").ilike("nome_publico", `%${author}%`).limit(200);
    if (profileResult.error) throw new Error("Não foi possível pesquisar os perfis públicos.");
    authorIds = (profileResult.data ?? []).map((profile) => String(profile.id));
  }
  let reportedIds: string[] | null = null;
  if (filters.reported) {
    const reportResult = await db.from("legisbot_comentarios_denuncias").select("comentario_id").in("status", ["pendente", "em_analise"]).limit(1000);
    if (reportResult.error) throw new Error("Não foi possível consultar as denúncias.");
    reportedIds = [...new Set((reportResult.data ?? []).map((report) => String(report.comentario_id)))];
  }
  let request = db.from("legisbot_comentarios_comunidade").select("*").eq("slug", slug.toUpperCase()).eq("ordem", ordem);
  if (q) request = request.or(`conteudo.ilike.%${q}%,trecho_citado.ilike.%${q}%`);
  if (filters.status) request = request.eq("status", filters.status);
  if (authorIds) request = authorIds.length ? request.in("user_id", authorIds) : request.eq("user_id", "00000000-0000-0000-0000-000000000000");
  if (reportedIds) request = reportedIds.length ? request.in("id", reportedIds) : request.eq("id", "00000000-0000-0000-0000-000000000000");
  const result = await request.order("created_at", { ascending: false }).limit(100);
  if (result.error) throw new Error("Não foi possível carregar os comentários do artigo.");
  const rows = result.data ?? [];
  const ids = [...new Set(rows.map((row) => String(row.user_id)))];
  const profiles = ids.length ? await db.from("perfis_publicos").select("id,nome_publico").in("id", ids) : { data: [], error: null };
  const reports = rows.length ? await db.from("legisbot_comentarios_denuncias").select("comentario_id,status").in("comentario_id", rows.map((row) => String(row.id))) : { data: [], error: null };
  if (profiles.error || reports.error) throw new Error("Não foi possível carregar os dados de moderação.");
  const names = new Map((profiles.data ?? []).map((profile) => [String(profile.id), String(profile.nome_publico)]));
  const reported = new Map<string, number>();
  for (const report of reports.data ?? []) if (["pendente", "em_analise"].includes(String(report.status))) reported.set(String(report.comentario_id), (reported.get(String(report.comentario_id)) ?? 0) + 1);
  return rows.map((row) => ({ ...row, author: names.get(String(row.user_id)) ?? "Estudante Legis", reports: reported.get(String(row.id)) ?? 0 }));
}

export async function getArticleQuestions(slug: string, ordem: string): Promise<ArticleQuestion[]> {
  await exigirAdministrador();
  const db = getSupabaseServerClient();
  const articlePart = ordem.split(".")[0];
  const rows: Omit<ArticleQuestion, "legisbotResolution">[] = [];
  for (let offset = 0; ; offset += 500) {
    let query = db.from("questions").select("id,slug,ordem,pergunta,resposta,assunto,legislacao,titulo,structure_id,ativo,updated_at").eq("slug", slug.toLowerCase()).eq("ativo", true);
    query = /^\d+$/.test(articlePart) ? query.like("ordem", `${articlePart}.%`) : query.eq("ordem", ordem);
    const result = await query.order("ordem").order("id").range(offset, offset + 499);
    if (result.error) throw new Error("Não foi possível carregar as questões do artigo.");
    const batch = (result.data ?? []) as Omit<ArticleQuestion, "legisbotResolution">[];
    rows.push(...batch.filter((row) => isArticleQuestionInHierarchy(ordem, row.ordem)));
    if (batch.length < 500) break;
  }
  const resolutions = await resolveQuestionLegisBotLinks(rows.map((row) => ({ id: row.id, slug: row.slug, ordem: row.ordem })));
  const resolutionByQuestion = new Map(resolutions.map((item) => [item.questionId, item]));
  return rows.map((row) => ({ ...row, legisbotResolution: resolutionByQuestion.get(row.id) ?? { questionId: row.id, status: "sem_legisbot", legisbotId: null, ordem: null, source: null } }));
}

/** Localização no sumário da lei, derivada exclusivamente do vínculo structure_id das questões. */
export async function getArticleStructureTrail(slug: string, ordem: string): Promise<ArticleStructureTrail> {
  await exigirAdministrador();
  const db = getSupabaseServerClient();
  const linked = await db.from("questions").select("structure_id").eq("slug", slug.toLowerCase()).eq("ordem", ordem).eq("ativo", true);
  if (linked.error) throw new Error("Não foi possível carregar os vínculos estruturais do artigo.");
  const structureIds = [...new Set((linked.data ?? []).map((item) => Number(item.structure_id)).filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!structureIds.length) return { status: "unlinked", items: [] };
  if (structureIds.length !== 1) return { status: "inconsistent", items: [], structureIds };
  const selected = await db.from("law_structure").select("id,lei_id,parent_id,tipo,nome,ordem").eq("id", structureIds[0]).eq("ativo", true).maybeSingle();
  if (selected.error) throw new Error("Não foi possível carregar a estrutura vinculada ao artigo.");
  if (!selected.data) return { status: "unlinked", items: [] };
  const nodes = await db.from("law_structure").select("id,parent_id,tipo,nome").eq("lei_id", selected.data.lei_id).eq("ativo", true).order("ordem").order("id");
  if (nodes.error) throw new Error("Não foi possível carregar a trilha estrutural da lei.");
  const structuralTypes = new Set(["parte", "livro", "titulo", "capitulo", "secao", "subsecao"]);
  const path = questionStructurePath(nodes.data as QuestionStructurePathNode[], Number(selected.data.id)).filter((node) => node.tipo && structuralTypes.has(node.tipo) && node.nome.trim());
  return path.length ? { status: "linked", items: path.map((node) => node.nome.trim()) } : { status: "unlinked", items: [] };
}

export async function getArticleSiblingContexts(slug: string, ordem: string, assunto: string | null): Promise<ArticleSiblingContext[]> {
  await exigirAdministrador();
  const current = articleOrderStructure(ordem, assunto);
  const result = await getSupabaseServerClient().from("questions").select("id,ordem,assunto").eq("slug", slug.toLowerCase()).eq("ativo", true).order("ordem").limit(10000);
  if (result.error) throw new Error("Não foi possível carregar os dispositivos deste artigo.");
  const groups = new Map<string, Array<{ id: string; ordem: string; assunto: string | null }>>();
  for (const row of result.data ?? []) {
    const item = { id: String(row.id), ordem: String(row.ordem), assunto: row.assunto ? String(row.assunto) : null };
    const structure = articleOrderStructure(item.ordem, item.assunto);
    if (structure.articleKey !== current.articleKey) continue;
    groups.set(item.ordem, [...(groups.get(item.ordem) ?? []), item]);
  }
  return [...groups.entries()].map(([siblingOrder, rows]) => {
    const representative = [...rows].sort((left, right) => left.id.localeCompare(right.id)).find((row) => row.assunto?.trim()) ?? rows[0];
    return { ordem: siblingOrder, reference: articleOrderStructure(siblingOrder, representative.assunto).reference, questionsCount: rows.length, current: siblingOrder === ordem };
  }).sort((left, right) => left.ordem.localeCompare(right.ordem));
}

export async function getRecentArticleContexts() {
  return (await listArticleContexts()).slice(0, 40);
}
