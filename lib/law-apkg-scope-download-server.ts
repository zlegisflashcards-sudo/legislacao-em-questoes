import "server-only";
import { buildLawApkg } from "@/lib/anki-apkg-export";
import { authorizeLawQuestionScope } from "@/lib/law-question-scope-auth";
import { questionsAllowedByStudyScope } from "@/lib/law-question-scope-context";
import { resolveQuestionsForLawScope } from "@/lib/law-question-scopes";
import { mainStructure } from "@/lib/questions-main-server";
import { LawStudyApiError } from "@/lib/law-study-server";
import { getContinuousQuestionDestinations } from "@/lib/legisbot/continuous-reading-server";

function fileName(slug: string, recorteId: string | null) { return `${slug}${recorteId ? `-${recorteId.slice(0, 8)}` : ""}.apkg`; }
export async function downloadAuthorizedLawScopeApkg(request: Request, slug: string, recorteId: string | null) {
  const context = await authorizeLawQuestionScope(request, slug, recorteId);
  const [scopeQuestions, structure] = await Promise.all([resolveQuestionsForLawScope(context.lawId, recorteId), mainStructure(context.lawId)]);
  const questions = questionsAllowedByStudyScope(context, scopeQuestions);
  if (!questions.length) throw new LawStudyApiError(422, "Nenhum flashcard disponível para este conteúdo.");
  // O escopo apenas decide quais questões entram no arquivo. A raiz do deck
  // permanece canônica para que lei completa, recortes e futuras seleções
  // personalizadas usem a mesma hierarquia legislativa no Anki.
  const title = context.title;
  const exported = await buildLawApkg({ slug, titulo: title, ultima_alteracao_referencia: typeof context.law?.ultima_alteracao_referencia === "string" ? context.law.ultima_alteracao_referencia : null, houve_alteracao_legislativa: context.law?.houve_alteracao_legislativa === true, total_artigos: typeof context.law?.total_artigos === "number" ? context.law.total_artigos : null }, questions, structure, { fileName: fileName(slug, recorteId), legisbotDestinations: await getContinuousQuestionDestinations(slug) });
  const body = exported.bytes.buffer.slice(exported.bytes.byteOffset, exported.bytes.byteOffset + exported.bytes.byteLength) as ArrayBuffer;
  return new Response(body, { headers: { "Cache-Control": "private, no-store, max-age=0", "Content-Type": "application/vnd.anki", "Content-Disposition": `attachment; filename="${exported.filename}"`, "X-Content-Type-Options": "nosniff" } });
}
