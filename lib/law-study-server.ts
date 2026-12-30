import "server-only";

import { getSupabaseServerClient } from "@/lib/supabase-server";
import { isValidLawSlug, lawStudyShortName, type LawStudyData, type LawStudyHistoryItem, type LawStudyMaterial } from "@/lib/law-study";
import { materialAccessReference } from "@/lib/law-material-download";
import { activeQuestionCountBySlug } from "@/lib/question-counts-server";
import { hasStudyEntitlement, type StudyAccessOptions } from "@/lib/study-access-policy";

export class LawStudyApiError extends Error {
  constructor(public status: number, public publicMessage: string) {
    super(publicMessage);
  }
}

export const PUBLIC_SAMPLE_LAW_SLUG = "cf0800";

function bearerToken(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return null;
  return authorization.slice(7).trim() || null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function positiveInteger(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

export function parseLawStudyMaterials(value: unknown): LawStudyMaterial[] {
  if (!Array.isArray(value)) return [];
  const allowedTypes = new Set<LawStudyMaterial["type"]>(["flashcards", "video", "pdf", "tutorial", "audio", "outro"]);
  const allowedActions = new Set<LawStudyMaterial["action"]>(["abrir", "baixar", "assistir"]);

  return value.flatMap((item) => {
    const row = record(item);
    const id = positiveInteger(row?.id);
    const type = text(row?.tipo) as LawStudyMaterial["type"] | null;
    const title = text(row?.titulo);
    const action = text(row?.acao) as LawStudyMaterial["action"] | null;
    const source = text(row?.url_externa);
    if (id === null || !type || !allowedTypes.has(type) || !title || !action || !allowedActions.has(action)) return [];
    const access = materialAccessReference(text(row?.provedor), action, source);
    return [{
      id,
      type,
      title,
      description: text(row?.descricao),
      action,
      itemCount: positiveInteger(row?.quantidade_itens),
      version: text(row?.versao_material),
      availableAt: text(row?.data_entrega_prevista),
      accessAvailable: access.available,
      accessUrl: access.directUrl,
    }];
  });
}

function parseHistory(value: unknown): LawStudyHistoryItem[] {
  if (!Array.isArray(value)) return [];
  const importanceValues = new Set<LawStudyHistoryItem["importance"]>(["informativa", "recomendada", "essencial"]);

  return value.flatMap((item) => {
    const row = record(item);
    const id = positiveInteger(row?.id);
    const type = text(row?.tipo);
    const importance = text(row?.importancia) as LawStudyHistoryItem["importance"] | null;
    const title = text(row?.titulo);
    const publishedAt = text(row?.data_publicacao) ?? text(row?.created_at);
    if (id === null || !type || !importance || !importanceValues.has(importance) || !title || !publishedAt) return [];
    return [{ id, type, importance, title, summary: text(row?.descricao_resumida), legalReference: text(row?.referencia_normativa), version: text(row?.versao_nova), publishedAt }];
  });
}

/**
 * Resolve a sessão, o aluno e a lei publicada sem decidir ainda se o acesso é
 * à lei inteira ou a um recorte. Consumidores de recorte devem usar esta base
 * e então validar o contexto explicitamente; nunca usar a liberação integral
 * como atalho para um recorte.
 */
export async function authenticateLawStudent(request: Request, slug: string, allowScopedPublication = false) {
  // URLs são insensíveis ao caso para o aluno. O catálogo guarda os slugs em
  // minúsculas, mas alguns consumidores exibem o código da lei em caixa alta
  // (por exemplo, CTB) e o reutilizam nas rotas auxiliares de áudio e HTML.
  // Normalizar aqui mantém todos esses consumidores no mesmo contrato.
  const normalizedSlug = slug.trim().toLowerCase();
  if (!isValidLawSlug(normalizedSlug)) throw new LawStudyApiError(400, "Identificador de lei inválido.");
  const url = new URL(request.url);
  if (url.searchParams.has("aluno_id") || url.searchParams.has("lei_id")) throw new LawStudyApiError(400, "Parâmetro não permitido.");

  const token = bearerToken(request);
  if (!token) throw new LawStudyApiError(401, "Entre na sua conta para acessar esta lei.");

  const supabase = getSupabaseServerClient();
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) throw new LawStudyApiError(401, "Sua sessão expirou. Entre novamente.");

  const lawQuery = supabase.from("leis").select("id,slug,titulo,nome_curto,codigo,acesso_gratuito,ultima_alteracao_referencia,houve_alteracao_legislativa,total_artigos,status_publicacao").eq("slug", normalizedSlug).eq("ativo", true);
  const [{ data: studentData, error: studentError }, { data: lawData, error: lawError }] = await Promise.all([
    // Keep the password status in the same lookup as the student id. Every
    // study surface authenticates through this function, so a second serial
    // query here delayed the law page, Anki and LegisCast alike.
    supabase.from("alunos").select("id,deve_trocar_senha").eq("user_id", userData.user.id).maybeSingle(),
    (allowScopedPublication ? lawQuery.in("status_publicacao", ["ativa", "em_breve"]) : lawQuery.eq("status_publicacao", "ativa")).maybeSingle(),
  ]);
  if (studentError) throw new LawStudyApiError(503, "Não foi possível verificar seu acesso agora.");
  const student = record(studentData);
  const studentId = text(student?.id);
  if (!studentId) throw new LawStudyApiError(404, "Lei não encontrada ou não liberada para sua conta.");
  if (student?.deve_trocar_senha === true) throw new LawStudyApiError(403, "Crie sua nova senha antes de acessar suas leis.");
  if (lawError) throw new LawStudyApiError(503, "Não foi possível carregar esta lei agora.");
  const law = record(lawData);
  const lawId = positiveInteger(law?.id);
  const title = text(law?.titulo);
  if (lawId === null || !title) throw new LawStudyApiError(404, "Lei não encontrada ou não liberada para sua conta.");

  return { supabase, lawId, title, law, studentId };
}

export async function authorizeLawStudy(
  request: Request,
  slug: string,
  options: StudyAccessOptions = {},
) {
  const context = await authenticateLawStudent(request, slug);
  const { data: accessData, error: accessError } = await context.supabase.from("liberacoes_leis").select("produto_id").eq("aluno_id", context.studentId).eq("lei_id", context.lawId).eq("status", "ativo");
  if (accessError) throw new LawStudyApiError(503, "Não foi possível verificar seu acesso agora.");
  const hasActiveRelease = Array.isArray(accessData) && accessData.length > 0;
  // A liberação pertence à lei. Recortes só definem o contexto de estudo e
  // jamais limitam uma compra válida a uma parte da lei.
  if (!hasStudyEntitlement(hasActiveRelease, context.law?.acesso_gratuito === true, options)) {
    throw new LawStudyApiError(404, "Lei não encontrada ou não liberada para sua conta.");
  }
  return context;
}

export async function loadLawStudy(request: Request, slug: string, authorizedContext?: Awaited<ReturnType<typeof authenticateLawStudent>> & { recorte?: { id: string; nome: string } | null; questionIds?: string[]; includeFullPdf?: boolean }): Promise<LawStudyData> {
  const { supabase, lawId, title, law, studentId } = authorizedContext ?? await authorizeLawStudy(request, slug);
  const scoped = authorizedContext?.recorte?.id ?? null;
  const canShowMaterials = !scoped || authorizedContext?.includeFullPdf === true;
  const materialsQuery = canShowMaterials
    ? supabase.from("materiais_leis").select("id,tipo,titulo,descricao,provedor,url_externa,acao,quantidade_itens,versao_material,data_entrega_prevista").eq("lei_id", lawId).eq("ativo", true)
    : null;
  const [materialsResult, historyResult, progressResult, totalFlashcards] = await Promise.all([
    (scoped ? materialsQuery?.eq("tipo", "pdf") : materialsQuery)?.order("ordem", { ascending: true }).order("id", { ascending: true }) ?? Promise.resolve({ data: [], error: null }),
    scoped ? Promise.resolve({ data: [], error: null }) : supabase.from("historico_atualizacoes_leis").select("id,tipo,importancia,titulo,descricao_resumida,referencia_normativa,versao_nova,data_publicacao,created_at").eq("lei_id", lawId).eq("visivel_aluno", true).order("data_publicacao", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }),
    scoped ? supabase.from("progresso_recortes_leis_alunos").select("em_estudo,questoes_finalizadas").eq("aluno_id", studentId).eq("lei_id", lawId).eq("recorte_id", scoped).maybeSingle() : supabase.from("progresso_leis_alunos").select("em_estudo,questoes_finalizadas").eq("aluno_id", studentId).eq("lei_id", lawId).maybeSingle(),
    scoped ? Promise.resolve(authorizedContext?.questionIds?.length ?? 0) : activeQuestionCountBySlug(slug),
  ]);
  if (materialsResult.error || historyResult.error || progressResult.error) throw new LawStudyApiError(503, "Não foi possível carregar os dados de estudo agora.");

  const materials = parseLawStudyMaterials(materialsResult.data).filter((item) => !scoped || item.type === "pdf");
  return {
    law: {
      id: lawId,
      slug,
      title,
      shortName: lawStudyShortName(title, text(law?.nome_curto)),
      code: text(law?.codigo),
      totalFlashcards,
    },
    materials,
    history: parseHistory(historyResult.data),
    progress: {
      inStudy: record(progressResult.data)?.em_estudo === true,
      questionsFinished: record(progressResult.data)?.questoes_finalizadas === true,
    },
  };
}

export async function loadPublicSampleLawStudy(): Promise<LawStudyData> {
  const supabase = getSupabaseServerClient();
  const { data: lawData, error: lawError } = await supabase.from("leis").select("id,slug,titulo,nome_curto,codigo").eq("slug", PUBLIC_SAMPLE_LAW_SLUG).eq("ativo", true).maybeSingle();
  if (lawError) throw new LawStudyApiError(503, "Não foi possível carregar a amostra agora.");
  const law = record(lawData);
  const lawId = positiveInteger(law?.id);
  const title = text(law?.titulo);
  if (lawId === null || !title) throw new LawStudyApiError(404, "Amostra não encontrada.");
  const [{ data: materialsData, error: materialsError }, totalFlashcards] = await Promise.all([supabase.from("materiais_leis").select("id,tipo,titulo,descricao,provedor,url_externa,acao,quantidade_itens,versao_material,data_entrega_prevista").eq("lei_id", lawId).eq("ativo", true).order("ordem", { ascending: true }).order("id", { ascending: true }), activeQuestionCountBySlug(PUBLIC_SAMPLE_LAW_SLUG)]);
  if (materialsError) throw new LawStudyApiError(503, "Não foi possível carregar os materiais da amostra.");
  const materials = parseLawStudyMaterials(materialsData);
  return { law: { id: lawId, slug: PUBLIC_SAMPLE_LAW_SLUG, title, shortName: lawStudyShortName(title, text(law?.nome_curto)), code: text(law?.codigo), totalFlashcards }, materials, history: [], progress: { inStudy: false, questionsFinished: false } };
}

export type LawProgressInput = { inStudy: boolean; questionsFinished: boolean };

export function parseLawProgressInput(value: unknown): LawProgressInput {
  const row = record(value);
  if (!row || Object.keys(row).sort().join(",") !== "inStudy,questionsFinished" || typeof row.inStudy !== "boolean" || typeof row.questionsFinished !== "boolean") {
    throw new LawStudyApiError(400, "Estado de progresso inválido.");
  }
  if (row.questionsFinished && !row.inStudy) throw new LawStudyApiError(400, "Estado de progresso incoerente.");
  return { inStudy: row.inStudy, questionsFinished: row.questionsFinished };
}

export async function updateLawProgress(request: Request, slug: string, value: unknown): Promise<LawProgressInput> {
  const next = parseLawProgressInput(value);
  const { supabase, lawId, studentId } = await authorizeLawStudy(request, slug);
  if (!next.inStudy && !next.questionsFinished) {
    const { error } = await supabase.from("progresso_leis_alunos").delete().eq("aluno_id", studentId).eq("lei_id", lawId);
    if (error) throw new LawStudyApiError(503, "Não foi possível salvar seu progresso agora.");
    return next;
  }
  const { data, error } = await supabase.from("progresso_leis_alunos").upsert({
    aluno_id: studentId,
    lei_id: lawId,
    em_estudo: next.inStudy,
    questoes_finalizadas: next.questionsFinished,
  }, { onConflict: "aluno_id,lei_id" }).select("em_estudo,questoes_finalizadas").single();
  if (error) throw new LawStudyApiError(503, "Não foi possível salvar seu progresso agora.");
  const saved = record(data);
  return { inStudy: saved?.em_estudo === true, questionsFinished: saved?.questoes_finalizadas === true };
}

export function lawStudyErrorResponse(error: unknown) {
  if (error instanceof LawStudyApiError) {
    return Response.json({ success: false, message: error.publicMessage }, { status: error.status, headers: { "Cache-Control": "private, no-store, max-age=0" } });
  }
  console.error("Falha ao carregar área de estudo da lei", error instanceof Error ? error.message : "erro desconhecido");
  return Response.json({ success: false, message: "Não foi possível concluir a operação." }, { status: 500, headers: { "Cache-Control": "private, no-store, max-age=0" } });
}
