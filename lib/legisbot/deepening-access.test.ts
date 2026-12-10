import { describe, expect, it } from "vitest";
import { resolveContinuousReadingIntegrity, type ContinuousQuestion, type ContinuousReferenceSummary } from "./continuous-reading-core";
import { resolveDeepeningReference } from "./deepening-access";
import type { ContinuousReadingStructureNode } from "./continuous-reading-structure-core";

const questionId = "11111111-1111-4111-8111-111111111111";
const orphanId = "22222222-2222-4222-8222-222222222222";
const referenceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const questions: ContinuousQuestion[] = [{ id: questionId, slug: "ctb", ordem: "0001.0.01.0.00.0", structureId: 2 }, { id: orphanId, slug: "ctb", ordem: "0002.0.00.0.00.0", structureId: 2 }];
const references: ContinuousReferenceSummary[] = [{ id: referenceId, slug: "ctb", ordem: "0001.0.00.0.00.0", identificacao: "Art. 1", sourceQuestionId: null, prepared: true }];
const structures: ContinuousReadingStructureNode[] = [{ id: 1, parentId: null, ordem: 1 }, { id: 2, parentId: 1, ordem: 1 }];
const integrity = resolveContinuousReadingIntegrity({ lawSlug: "ctb", questions, references });
const input = { questionId, questions, references, resolutions: integrity.resolutions, structures, releases: [], allowedQuestionIds: null, allowedStructureIds: null, referenceStructureIds: new Map([[referenceId, 2]]) };

describe("acesso ao aprofundamento individual", () => {
  it("resolve um bloco preparado mesmo com outra questão órfã", () => {
    expect(integrity.readingAvailable).toBe(false);
    expect(resolveDeepeningReference(input)).toBe(referenceId);
    expect(resolveDeepeningReference({ ...input, questionId: orphanId })).toBeNull();
  });
  it("respeita o bloqueio editorial de um ancestral", () => {
    expect(resolveDeepeningReference({ ...input, releases: [{ structureId: 1, status: "blocked" }] })).toBeNull();
    expect(resolveDeepeningReference({ ...input, structures: [{ id: 2, parentId: 1, ordem: 1 }] })).toBeNull();
  });
  it("limita o resultado às questões do recorte autorizado", () => {
    expect(resolveDeepeningReference({ ...input, allowedQuestionIds: new Set([questionId]) })).toBe(referenceId);
    expect(resolveDeepeningReference({ ...input, allowedQuestionIds: new Set([orphanId]) })).toBeNull();
    expect(resolveDeepeningReference({ ...input, allowedQuestionIds: new Set([questionId]), allowedStructureIds: new Set([1]) })).toBeNull();
  });
  it("permite o bloco pai fora da estrutura do recorte quando a questão está autorizada", () => {
    expect(resolveDeepeningReference({ ...input, allowedQuestionIds: new Set([questionId]), allowedStructureIds: new Set([2]), referenceStructureIds: new Map([[referenceId, 1]]) })).toBe(referenceId);
    expect(resolveDeepeningReference({ ...input, allowedQuestionIds: new Set([orphanId]), allowedStructureIds: new Set([2]), referenceStructureIds: new Map([[referenceId, 1]]) })).toBeNull();
  });
});
