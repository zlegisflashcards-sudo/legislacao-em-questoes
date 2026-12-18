import { describe, expect, it } from "vitest";
import { availableLawStudyAccess, isDirectArticleScopeGranted, questionsAllowedByStudyScope } from "./law-question-scope-context";

const scope = { id: "escopo-exato", artigos_filtro: "58", status_publicacao: "ativa" };
const grant = [{ recorte_id: scope.id, artigos_filtro: "58" }];

describe("liberação individual de recorte", () => {
  it("restringe ao recorte publicado, sem herdar compra ou lei integral", () => {
    expect(isDirectArticleScopeGranted(grant, scope)).toBe(true);
    expect(isDirectArticleScopeGranted([], scope)).toBe(false);
    expect(isDirectArticleScopeGranted(grant, { ...scope, id: "irmão" })).toBe(false);
    expect(isDirectArticleScopeGranted(grant, { ...scope, status_publicacao: "em_breve" })).toBe(false);
    expect(availableLawStudyAccess([], [])).toEqual({ full: false, recorteIds: [] });
  });

  it("bloqueia se o filtro aprovado for removido ou ampliado", () => {
    for (const filter of [undefined, null, "", "58-59", "58, 59", "59"]) {
      expect(isDirectArticleScopeGranted(grant, { ...scope, artigos_filtro: filter })).toBe(false);
    }
  });

  it("não abre a íntegra se a segunda consulta tiver questões fora da autorização", () => {
    const roteada = [{ id: "art58-caput" }, { id: "art59" }];
    expect(questionsAllowedByStudyScope({ recorte: scope, questionIds: ["art58-caput"] }, roteada)).toEqual([roteada[0]]);
    expect(questionsAllowedByStudyScope({ recorte: scope }, roteada)).toEqual([]);
    expect(questionsAllowedByStudyScope({ recorte: null }, roteada)).toEqual(roteada);
  });
});
