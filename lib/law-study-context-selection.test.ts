import { describe, expect, it } from "vitest";
import { mustChooseLawStudyContext, questionsForLawStudyContext, selectLawStudyContext, shouldShowLawStudyContextSelector } from "./law-study-context-selection";

const full = { recorteId: null, nome: "Lei completa" };
const pmerj = { recorteId: "3512e6c7-df4b-486a-85e6-8d16f535c3ae", nome: "PMERJ" };
const another = { recorteId: "0d1edc4f-0000-4000-8000-000000000001", nome: "Outro recorte" };

describe("seleção explícita de contexto de estudo", () => {
  it("abre diretamente quando há apenas lei completa", () => {
    expect(selectLawStudyContext([full], null)).toEqual(full);
    expect(mustChooseLawStudyContext([full], null)).toBe(false);
  });

  it("abre diretamente no único recorte", () => {
    expect(selectLawStudyContext([pmerj], null)).toEqual(pmerj);
    expect(mustChooseLawStudyContext([pmerj], null)).toBe(false);
  });

  it("prioriza lei completa na rota principal mesmo com recorte disponível", () => {
    expect(selectLawStudyContext([full, pmerj], null)).toEqual(full);
    expect(mustChooseLawStudyContext([full, pmerj], null)).toBe(false);
  });

  it("exige escolha para dois ou três recortes", () => {
    expect(mustChooseLawStudyContext([pmerj, another], null)).toBe(true);
    expect(mustChooseLawStudyContext([full, pmerj, another], null)).toBe(false);
  });

  it("preserva a escolha explícita de recorte e de lei completa", () => {
    expect(selectLawStudyContext([full, pmerj], pmerj.recorteId)).toEqual(pmerj);
    expect(selectLawStudyContext([full, pmerj], null, true)).toEqual(full);
    expect(selectLawStudyContext([full, pmerj], "desconhecido")).toBeNull();
  });

  it("não exige nova escolha quando a URL já declara um dos contextos", () => {
    expect(mustChooseLawStudyContext([full, pmerj], pmerj.recorteId)).toBe(false);
    expect(mustChooseLawStudyContext([full, pmerj], null, true)).toBe(false);
    expect(mustChooseLawStudyContext([full, pmerj], null)).toBe(false);
  });

  it("mostra o seletor somente quando a URL base ainda precisa de escolha", () => {
    expect(shouldShowLawStudyContextSelector([full, pmerj], pmerj.recorteId)).toBe(false);
    expect(shouldShowLawStudyContextSelector([full, pmerj], null, true)).toBe(false);
    expect(shouldShowLawStudyContextSelector([full, pmerj], null)).toBe(false);
    expect(shouldShowLawStudyContextSelector([pmerj], null)).toBe(false);
  });

  it("mantém Estudo Livre selecionável com ou sem campanha", () => {
    for (const campaignStatus of ["nao_iniciada", "em_andamento"] as const) {
      expect(selectLawStudyContext([full, pmerj], null), `lei completa: ${campaignStatus}`).toEqual(full);
      expect(selectLawStudyContext([full, pmerj], pmerj.recorteId), `recorte: ${campaignStatus}`).toEqual(pmerj);
    }
  });
});

describe("questões exibidas na árvore do Estudo Livre", () => {
  const allowed = { id: "art-155", structure_id: 8 };
  const outside = { id: "art-158", structure_id: 8 };
  const other = { id: "art-159", structure_id: 9 };
  const questions = [allowed, outside, other];

  it("respeita o filtro do servidor mesmo quando dois artigos estão na mesma estrutura", () => {
    expect(questionsForLawStudyContext(questions, { ...pmerj, questionIds: [allowed.id] })).toEqual([allowed]);
  });

  it("não amplia o recorte se a seleção autorizada estiver vazia ou ausente", () => {
    expect(questionsForLawStudyContext(questions, { ...pmerj, questionIds: [] })).toEqual([]);
    expect(questionsForLawStudyContext(questions, pmerj)).toEqual([]);
    expect(questionsForLawStudyContext(questions, null)).toEqual([]);
  });

  it("mantém a visualização integral quando o contexto selecionado é a lei completa", () => {
    expect(questionsForLawStudyContext(questions, full)).toEqual(questions);
  });
});
