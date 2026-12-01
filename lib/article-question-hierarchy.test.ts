import { describe, expect, it } from "vitest";
import { isArticleQuestionInHierarchy } from "./article-question-hierarchy";

describe("hierarquia das questões do artigo", () => {
  it("inclui o próprio dispositivo e seus descendentes, sem incluir irmãos ou artigos vizinhos", () => {
    const parent = "0001.0.01.0.00.0";
    expect(isArticleQuestionInHierarchy(parent, parent)).toBe(true);
    expect(isArticleQuestionInHierarchy(parent, "0001.0.01.0.02.0")).toBe(true);
    expect(isArticleQuestionInHierarchy(parent, "0001.0.02.0.00.0")).toBe(false);
    expect(isArticleQuestionInHierarchy(parent, "0002.0.01.0.00.0")).toBe(false);
    expect(isArticleQuestionInHierarchy("0007.0.00.0.00.0", "0007.a.00.0.00.0")).toBe(false);
    expect(isArticleQuestionInHierarchy("0001.0.00.0.00.0", "0001.0.01.00")).toBe(true);
  });
});
