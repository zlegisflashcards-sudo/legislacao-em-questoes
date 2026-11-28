import { describe, expect, it } from "vitest";
import { adminLawCategoryRank, adminLawConferenceFilter, adminLawConferenceStatus, compareAdminLaws } from "./admin-law-listing";

describe("filtro administrativo de conferência das leis", () => {
  it("normaliza o filtro e o converte para o status administrativo persistido", () => {
    expect(adminLawConferenceFilter("invalido")).toBe("todas");
    expect(adminLawConferenceStatus("todas")).toBeNull();
    expect(adminLawConferenceStatus("para_conferir")).toBe("para_conferir");
    expect(adminLawConferenceStatus("conferida")).toBe("conferido");
  });
});

describe("ordenação das leis na Central", () => {
  it("ordena categorias, incluindo variantes antigas e acentos, antes da paginação", () => {
    const laws = [
      { id: 1, titulo: "Lei específica", categoria: "Legislações Especificas", ordem: 0 },
      { id: 2, titulo: "Lei federal", categoria: "Legislações federais", ordem: 0 },
      { id: 3, titulo: "Tratado", categoria: "Tratados Internacionais", ordem: 0 },
      { id: 4, titulo: "Código Penal", categoria: "Código", ordem: 0 },
      { id: 5, titulo: "Constituição", categoria: "Constituições", ordem: 99 },
      { id: 6, titulo: "Direito Internacional", categoria: "Direito Internacional Público", ordem: 1 },
      { id: 7, titulo: "Outro", categoria: null, ordem: 0 },
      { id: 8, titulo: "Lei específica acentuada", categoria: "Legislações Específicas", ordem: 1 },
    ];
    expect(laws.sort(compareAdminLaws).map((law) => law.id)).toEqual([5, 4, 3, 6, 2, 1, 8, 7]);
    expect(adminLawCategoryRank("Códigos")).toBe(1);
  });
});
