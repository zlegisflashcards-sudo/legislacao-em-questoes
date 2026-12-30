import { loadStudentLaws, studentLawsErrorResponse } from "@/lib/student-laws-server";
import { uniqueStudentLawsById } from "@/lib/student-laws";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { collectPages } from "@/lib/law-question-pagination";

import { authorizeLawQuestionScope } from "@/lib/law-question-scope-auth";
import { questionsAllowedByStudyScope } from "@/lib/law-question-scope-context";
import { lawStudyErrorResponse } from "@/lib/law-study-server";
import { mainQuestionsByIds, mainStructure } from "@/lib/questions-main-server";

export const dynamic = "force-dynamic";
const STRUCTURE_PAGE_SIZE = 500;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const requestedSlug = params.get("slug")?.trim();
  const recorteId = params.get("recorte_id");
  if (recorteId !== null) {
    if (!requestedSlug || !recorteId) return Response.json({ message: "Lei e recorte são obrigatórios." }, { status: 400 });
    try {
      const scope = await authorizeLawQuestionScope(request, requestedSlug, recorteId);
      if (!scope.recorte || !("questionIds" in scope)) {
        return Response.json({ message: "Este recorte não está disponível para estudo." }, { status: 403 });
      }
      const [questions, tree] = await Promise.all([
        mainQuestionsByIds(scope.lawId, scope.questionIds ?? []),
        mainStructure(scope.lawId),
      ]);
      const allowed = questionsAllowedByStudyScope(scope, questions);
      const byId = new Map<number, (typeof tree)[number]>(tree.map((node) => [node.id, node] as const));
      const visible = new Set<number>();
      const roots = [...(scope.structureIds ?? []), ...allowed.flatMap((question) => question.structure_id === null ? [] : [question.structure_id])];
      for (const id of roots) {
        let current = byId.get(id);
        while (current && !visible.has(current.id)) {
          visible.add(current.id);
          current = current.parent_id === null ? undefined : byId.get(current.parent_id);
        }
      }
      return Response.json({ laws: [{
        id: scope.lawId,
        slug: requestedSlug.toLowerCase(),
        questionsAvailable: allowed.length > 0,
        questions: allowed.map(({ id, structure_id }) => ({ id, structure_id })),
        structure: tree.filter((node) => visible.has(node.id)).map(({ id, parent_id, tipo, nome, ordem }) => ({ id, parent_id, tipo, nome, ordem })),
      }] }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
    } catch (error) {
      return lawStudyErrorResponse(error);
    }
  }

  try {
    const allStudentLaws = uniqueStudentLawsById(await loadStudentLaws(request)).filter((law) => law.studyContextKind !== "recorte");
    const laws = requestedSlug ? allStudentLaws.filter((law) => law.slug === requestedSlug) : allStudentLaws;
    if (!laws.length) return Response.json({ laws: [] }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
    const ids = laws.map((law) => law.id);
    const supabase = getSupabaseServerClient();
    const [questions, structure] = await Promise.all([
      collectPages(async (from, to) => {
        const result = await supabase.from("questions").select("id,lei_id,ordem,titulo,capitulo,secao,subsecao,assunto,structure_id").in("lei_id", ids).eq("ativo", true).order("ordem").order("created_at").order("id").range(from, to);
        if (result.error) throw result.error;
        return result.data ?? [];
      }, STRUCTURE_PAGE_SIZE),
      collectPages(async (from, to) => {
        const result = await supabase.from("law_structure").select("id,lei_id,parent_id,tipo,nome,ordem").in("lei_id", ids).eq("ativo", true).order("ordem").order("id").range(from, to);
        if (result.error) throw result.error;
        return result.data ?? [];
      }, STRUCTURE_PAGE_SIZE),
    ]);
    return Response.json({ laws: laws.map((law) => ({
      ...law,
      questionsAvailable: questions.some((question) => question.lei_id === law.id),
      questions: questions.filter((question) => question.lei_id === law.id),
      structure: structure.filter((node) => node.lei_id === law.id),
    })) }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch (error) { return studentLawsErrorResponse(error); }
}
