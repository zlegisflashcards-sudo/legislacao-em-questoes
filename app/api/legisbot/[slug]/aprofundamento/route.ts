import { NextRequest, NextResponse } from "next/server";
import { authorizeLawQuestionScope, authorizeLawStudyContexts } from "@/lib/law-question-scope-auth";
import { authorizeIntegralInteractiveReading } from "@/lib/legisbot/interactive-reading-access";
import { lawStudyErrorResponse, LawStudyApiError } from "@/lib/law-study-server";
import { getDeepeningSnapshot } from "@/lib/legisbot/continuous-reading-server";
import { resolveDeepeningReference } from "@/lib/legisbot/deepening-access";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { sanitizeLegalHtmlCore } from "@/lib/legisbot/sanitize-legal-html-core";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest, context: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await context.params;
    const questionId = request.nextUrl.searchParams.get("question_id") ?? "";
    const ordem = request.nextUrl.searchParams.get("ordem") ?? "";
    const scopeId = request.nextUrl.searchParams.get("recorte_id");
    if ((!uuid.test(questionId) && (questionId !== "" || !/^[a-z0-9.]{1,32}$/i.test(ordem))) || (scopeId !== null && !uuid.test(scopeId))) return NextResponse.json({ available: false }, { status: 400, headers });
    let authorization: Awaited<ReturnType<typeof authorizeIntegralInteractiveReading>> | Awaited<ReturnType<typeof authorizeLawQuestionScope>>;
    let automaticContexts: Awaited<ReturnType<typeof authorizeLawStudyContexts>>["contexts"] = [];
    if (scopeId) authorization = await authorizeLawQuestionScope(request, slug, scopeId);
    else {
      try { authorization = await authorizeIntegralInteractiveReading(request, slug); }
      catch (error) {
        if (!(error instanceof LawStudyApiError) || error.status !== 403) throw error;
        const available = await authorizeLawStudyContexts(request, slug);
        authorization = available;
        automaticContexts = available.contexts.filter((context) => context.recorteId !== null && context.availability === "ready");
      }
    }
    const snapshot = await getDeepeningSnapshot(slug);
    if (!snapshot || snapshot.model.law.id !== authorization.lawId) return NextResponse.json({ available: false }, { status: 404, headers });
    const { model, releases } = snapshot;
    const referenceStructureIds = new Map(model.references.map((reference) => [reference.id, reference.hierarchy.at(-1)?.id ?? null]));
    const scoped = scopeId ? authorization as Awaited<ReturnType<typeof authorizeLawQuestionScope>> : null;
    const contexts = scoped ? [{ questionIds: "questionIds" in scoped ? scoped.questionIds ?? [] : [], structureIds: scoped.structureIds ?? [], recorteId: scopeId }] : automaticContexts.length ? automaticContexts : [null];
    if (!scopeId && automaticContexts.length === 0 && "contexts" in authorization) return NextResponse.json({ available: false }, { status: 404, headers });
    const candidates = questionId ? model.questions.filter((item) => item.id.toLowerCase() === questionId.toLowerCase()) : model.questions.filter((item) => item.ordem.trim().toLowerCase() === ordem.trim().toLowerCase());
    const resolved = candidates.flatMap((question) => contexts.flatMap((context) => {
      const referenceId = resolveDeepeningReference({ questionId: question.id, questions: model.questions, references: model.references.filter((reference) => !reference.inactive), resolutions: model.integrity.resolutions, structures: model.structures.map((node) => ({ id: node.id, parentId: node.parentId, ordem: node.order })), releases, allowedQuestionIds: context ? new Set(context.questionIds ?? []) : null, allowedStructureIds: context ? new Set(context.structureIds ?? []) : null, referenceStructureIds });
      return referenceId ? [{ referenceId, questionId: question.id, recorteId: context?.recorteId ?? null }] : [];
    }));
    const uniqueReferences = new Set(resolved.map((item) => item.referenceId));
    const referenceId = uniqueReferences.size === 1 ? resolved[0].referenceId : null;
    if (!referenceId) return NextResponse.json({ available: false }, { status: 404, headers });
    const result = await getSupabaseServerClient().from("legislative_references").select("id,ordem,identificacao,legislacao").eq("id", referenceId).eq("lei_id", model.law.id).not("preparado_em", "is", null).or("situacao.is.null,and(situacao.neq.arquivada,situacao.neq.revogada)").maybeSingle();
    if (result.error) throw new Error("Não foi possível consultar o bloco.");
    const legislation = sanitizeLegalHtmlCore(String(result.data?.legislacao ?? "")).trim();
    if (!result.data || !legislation) return NextResponse.json({ available: false }, { status: 404, headers });
    return NextResponse.json({ available: true, referenceId, questionId: resolved[0].questionId, recorteId: resolved[0].recorteId, ordem: result.data.ordem, assunto: result.data.identificacao, titulo: model.law.titulo, legislacao: legislation }, { headers });
  } catch (error) { return lawStudyErrorResponse(error); }
}
