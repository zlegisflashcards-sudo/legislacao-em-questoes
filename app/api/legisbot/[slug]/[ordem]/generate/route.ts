import { getRequestUser } from "@/lib/legisbot-community-server";
import { handleLegisBotGenerationPost } from "@/lib/legisbot/generation-api";
import { createSupabaseGenerationRepository } from "@/lib/legisbot/generation-repository";
import { findHierarchicalLegisBotSource } from "@/lib/legisbot/source";
import { enviarAlertaFaltaDeCreditosOpenAI } from "@/lib/legisbot/openai-quota-alert";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { registerLegisBotIncident } from "@/lib/legisbot/incident";
import { NextRequest } from "next/server";
import { GET as authorizeDeepening } from "@/app/api/legisbot/[slug]/aprofundamento/route";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ slug: string; ordem: string }> };

export async function POST(request: Request, context: RouteContext) {
  const params = await context.params;
  const incoming = new URL(request.url);
  const query = new URLSearchParams();
  const questionId = incoming.searchParams.get("question_id");
  const recorteId = incoming.searchParams.get("recorte_id");
  if (questionId) query.set("question_id", questionId); else query.set("ordem", params.ordem);
  if (recorteId !== null) query.set("recorte_id", recorteId);
  const authorization = await authorizeDeepening(new NextRequest(`${incoming.origin}/api/legisbot/${encodeURIComponent(params.slug)}/aprofundamento?${query}`, { headers: { authorization: request.headers.get("authorization") ?? "" } }), { params: Promise.resolve({ slug: params.slug }) });
  if (!authorization.ok) return Response.json({ success: false, error: "Aprofundamento não autorizado." }, { status: authorization.status, headers: { "Cache-Control": "private, no-store" } });
  const block = await authorization.json() as { referenceId: string };
  const supabase = getSupabaseServerClient();
  return handleLegisBotGenerationPost(request, params, {
    authenticate: getRequestUser,
    getRepository: () => createSupabaseGenerationRepository(supabase),
    resolveSource: async (identifiers) => {
      const source = await findHierarchicalLegisBotSource(supabase, identifiers);
      if (source.referenceId !== block.referenceId) throw new Error("A referência não corresponde à questão autorizada.");
      return source;
    },
    reportIssue: ({ identifiers, type, userId }) => registerLegisBotIncident(supabase, { slug: identifiers.slug, ordem: identifiers.ordem, type, userId }),
    alertQuota: enviarAlertaFaltaDeCreditosOpenAI,
    logError: (message) => console.error(`[LegisBot] ${message}`),
  });
}
