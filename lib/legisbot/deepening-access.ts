import { continuousReadingStructurePath, type ContinuousReadingStructureNode } from "./continuous-reading-structure-core";
import { resolveQuestionReferenceId, type ContinuousQuestion, type ContinuousReferenceSummary, type QuestionReferenceResolution } from "./continuous-reading-core";
import type { StructureReleaseRecord } from "./continuous-reading-structure-release-core";

/** A autorização comercial é feita pelo chamador antes de usar este resultado. */
export function resolveDeepeningReference(input: {
  questionId: string;
  questions: ContinuousQuestion[];
  references: ContinuousReferenceSummary[];
  resolutions: QuestionReferenceResolution[];
  structures: ContinuousReadingStructureNode[];
  releases: StructureReleaseRecord[];
  allowedQuestionIds: ReadonlySet<string> | null;
  allowedStructureIds: ReadonlySet<number> | null;
  referenceStructureIds: ReadonlyMap<string, number | null>;
}) {
  const question = input.questions.find((item) => item.id.toLowerCase() === input.questionId.toLowerCase());
  if (!question || (input.allowedQuestionIds !== null && !input.allowedQuestionIds.has(question.id))) return null;
  const referenceId = resolveQuestionReferenceId({ questionId: question.id, questions: input.questions, references: input.references, resolutions: input.resolutions });
  if (!referenceId || question.structureId === null) return null;
  const path = continuousReadingStructurePath(question.structureId, input.structures);
  if (!path.length || path[0].parentId !== null) return null;
  const blocked = new Set(input.releases.filter((release) => release.status === "blocked").map((release) => release.structureId));
  if (path.some((node) => blocked.has(node.id))) return null;
  const referenceStructureId = input.referenceStructureIds.get(referenceId);
  if (referenceStructureId === undefined || referenceStructureId === null) return null;
  if (input.allowedStructureIds !== null && !input.allowedStructureIds.has(question.structureId)) return null;
  const referencePath = continuousReadingStructurePath(referenceStructureId, input.structures);
  if (!referencePath.length || referencePath[0].parentId !== null || referencePath.some((node) => blocked.has(node.id))) return null;
  return referenceId;
}
