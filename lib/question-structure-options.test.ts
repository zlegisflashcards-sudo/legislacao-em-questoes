import { describe, expect, it } from "vitest";
import { questionStructureOptions } from "./questoes-structure";

describe("ordem das opções do exportador Anki", () => {
  it("mantém as Disposições Finais do CTN depois dos livros e seus filhos", () => {
    const book1 = { id: 4342, parent_id: null, ordem: 2, nome: "LIVRO 01 - SISTEMA TRIBUTÁRIO NACIONAL" };
    const book2 = { id: 4382, parent_id: null, ordem: 40, nome: "LIVRO 02 - NORMAS GERAIS DE DIREITO TRIBUTÁRIO" };
    const nodes = [
      { id: 4551, parent_id: null, ordem: 88, nome: "DISPOSIÇÕES FINAIS E TRANSITÓRIAS" },
      { id: 7, parent_id: 4382, ordem: 1, nome: "Título 01" },
      book2,
      { id: 5308, parent_id: null, ordem: 1, nome: "DISPOSIÇÃO PRELIMINAR" },
      { id: 5, parent_id: 4342, ordem: 2, nome: "Título 02" },
      book1,
      { id: 6, parent_id: 5, ordem: 1, nome: "Capítulo 01" },
      { id: 4, parent_id: 4342, ordem: 1, nome: "Título 01" },
    ];
    const options = questionStructureOptions(nodes);
    expect(options.map((option) => option.id)).toEqual([5308, 4342, 4, 5, 6, 4382, 7, 4551]);
    expect(options.find((option) => option.id === 6)?.label).toBe(`${book1.nome} › Título 02 › Capítulo 01`);
  });

  it("preserva opções antigas com pai ausente ou ciclo uma única vez", () => {
    const nodes = [
      { id: 1, parent_id: 10, ordem: 1, nome: "Sem pai disponível" },
      { id: 2, parent_id: 3, ordem: 2, nome: "Título 01" },
      { id: 3, parent_id: 2, ordem: 3, nome: "Capítulo 01" },
    ];
    expect(questionStructureOptions(nodes).map((option) => option.id)).toEqual([1, 2, 3]);
  });
});
