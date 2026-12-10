import { GET as getStudyQuestions } from "../estudar/route";
import { createQuestionsPdf } from "@/lib/questions-pdf";
import { authorizeLawQuestionScope } from "@/lib/law-question-scope-auth";
import { authorizeIntegralInteractiveReading } from "@/lib/legisbot/interactive-reading-access";
import { lawStudyErrorResponse } from "@/lib/law-study-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const recorteId = new URL(request.url).searchParams.get("recorte_id");
  let allowedIds: Set<string> | null = null;
  try {
    const authorization = await authorizeLawQuestionScope(request, slug, recorteId);
    if (recorteId) allowedIds = new Set("questionIds" in authorization ? authorization.questionIds ?? [] : []);
    else await authorizeIntegralInteractiveReading(request, slug);
  } catch (error) { return lawStudyErrorResponse(error); }
  const source = await getStudyQuestions(request, context);
  if (!source.ok) return source;
  const data = await source.json();
  if (!Array.isArray(data.questions) || !Array.isArray(data.structure)) return Response.json({ message: "Não foi possível preparar as questões." }, { status: 500 });
  const questions = allowedIds ? data.questions.filter((question: { id: string }) => allowedIds!.has(question.id)) : data.questions;
  if (!questions.length) return Response.json({ message: "Não há questões disponíveis para gerar o PDF." }, { status: 404 });
  try {
    const bytes = await createQuestionsPdf(data.law.titulo, data.structure, questions);
    return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="questoes.pdf"', "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    console.error("[questions-pdf] generation failed", error);
    return Response.json({ message: "Não foi possível gerar o PDF das questões." }, { status: 500, headers: { "Cache-Control": "private, no-store, max-age=0" } });
  }
}
