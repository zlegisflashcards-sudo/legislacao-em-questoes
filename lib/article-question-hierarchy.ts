import { legisBotOrderCandidates } from "@/lib/legisbot/order-candidates";

/** Artigos com sufixo (ex.: 7-A) são artigos distintos, não filhos do art. 7. */
export function isArticleQuestionInHierarchy(parent: string, candidate: string) {
  if (candidate === parent) return true;
  const normalizedParent = legisBotOrderCandidates(parent)[0];
  const normalizedCandidate = legisBotOrderCandidates(candidate)[0];
  const parentParts = normalizedParent.split(".");
  const candidateParts = normalizedCandidate.split(".");
  return parentParts.length === 6 && candidateParts.length === 6
    && parentParts[0] === candidateParts[0] && parentParts[1] === candidateParts[1]
    && legisBotOrderCandidates(candidate).includes(normalizedParent);
}
