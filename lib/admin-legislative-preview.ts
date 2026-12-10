import "server-only";

import { exigirAdministrador } from "@/lib/admin-auth";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { buildAdministrativePreviewItems, findAdministrativeShadowArticles, type AdministrativePreviewItem, type PreviewInventoryRow, type PreviewQuestionRow, type PreviewReferenceRow } from "@/lib/admin-legislative-preview-core";
import { resolveContinuousReadingIntegrity, type QuestionReferenceResolution } from "@/lib/legisbot/continuous-reading-core";
import { listManualQuestionReferenceTargets } from "@/lib/question-legislative-reference-links";

type LawRow = { id: number; slug: string; titulo: string; nome_curto: string | null };
type ReferenceRow = PreviewReferenceRow;
type QuestionRow = PreviewQuestionRow;
export type { AdministrativePreviewItem } from "@/lib/admin-legislative-preview-core";

async function allPreviewRows<T>(query: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 500) {
    const result = await query(from, from + 499);
    if (result.error) throw new Error("Não foi possível carregar todos os registros da prévia.");
    const page = (result.data ?? []) as T[];
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

export type AdministrativeLegislativePreview = {
  law: LawRow;
  items: AdministrativePreviewItem[];
  unresolvedQuestionCount: number;
  orphanQuestions: Array<PreviewQuestionRow & { reason: string }>;
  unpositionedQuestions: PreviewQuestionRow[];
  inventoryAvailable: boolean;
  shadowArticles: Array<{ ordem: string; identification: string }>;
};

/**
 * Administrative reading is deliberately independent from the student release
 * gate. It only shows records that actually exist or question contexts with a
 * parsable canonical Ordem; it never manufactures numeric gaps.
 */
export async function getAdministrativeLegislativePreview(rawSlug: string): Promise<AdministrativeLegislativePreview | null> {
  await exigirAdministrador();
  const slug = rawSlug.trim().toLowerCase();
  if (!/^[a-z0-9_-]{1,50}$/.test(slug)) return null;
  const db = getSupabaseServerClient();
  const lawResult = await db.from("leis").select("id,slug,titulo,nome_curto").eq("slug", slug).maybeSingle();
  if (lawResult.error) throw new Error("Não foi possível consultar a legislação da prévia.");
  if (!lawResult.data) return null;
  const law = lawResult.data as LawRow;
  const [referenceRows, questionRows, inventoryResult] = await Promise.all([
    allPreviewRows<ReferenceRow & { preparado_em: string | null; source_question_id: string | null }>((from, to) => db.from("legislative_references").select("id,slug,ordem,identificacao,legislacao,situacao,lei_revogadora,preparado_em,source_question_id").eq("lei_id", law.id).or("situacao.is.null,situacao.neq.arquivada").order("ordem").order("id").range(from, to)),
    allPreviewRows<QuestionRow>((from, to) => db.from("questions").select("id,ordem,assunto").eq("lei_id", law.id).eq("ativo", true).order("ordem").order("id").range(from, to)),
    db.from("legislative_reference_inventory").select("ordem,identificacao,legislacao").eq("lei_id", law.id).order("ordem"),
  ]);
  // Enquanto a migration ainda não chegou a um ambiente, a prévia continua
  // utilizável; apenas informa que ainda não consegue auditar sombras. Outros
  // erros continuam visíveis para não esconder uma falha de consulta real.
  if (inventoryResult.error && !["42P01", "PGRST205"].includes(inventoryResult.error.code)) throw new Error("Não foi possível consultar o inventário oficial da lei.");

  const assembled = buildAdministrativePreviewItems(law.slug, referenceRows, questionRows);
  const manualTargets = await listManualQuestionReferenceTargets(questionRows.map((question) => question.id));
  const integrity = resolveContinuousReadingIntegrity({
    lawSlug: law.slug,
    questions: questionRows.map((question) => ({ id: question.id, slug: law.slug, ordem: question.ordem, structureId: null })),
    references: referenceRows.map((reference) => ({
      id: reference.id,
      slug: reference.slug,
      ordem: reference.ordem,
      identificacao: reference.identificacao,
      sourceQuestionId: reference.source_question_id,
      prepared: Boolean(reference.preparado_em),
    })),
    manualTargets,
  });
  const pending = new Map(integrity.resolutions.filter((resolution) => !resolution.referenceId).map((resolution) => [resolution.questionId, resolution] as const));
  const inventory = inventoryResult.error ? [] : (inventoryResult.data ?? []) as PreviewInventoryRow[];

  return {
    law,
    items: assembled.items,
    unresolvedQuestionCount: assembled.unresolvedQuestionCount,
    orphanQuestions: questionRows.flatMap((question) => { const resolution: QuestionReferenceResolution | undefined = pending.get(question.id); return resolution ? [{ ...question, reason: resolution.reason ?? "Vínculo indisponível." }] : []; }),
    unpositionedQuestions: assembled.orphanQuestions,
    inventoryAvailable: inventory.length > 0,
    shadowArticles: findAdministrativeShadowArticles(inventory, referenceRows),
  };
}
