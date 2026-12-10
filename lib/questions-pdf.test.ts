import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { createQuestionsPdf, groupPdfQuestions } from "./questions-pdf";

const nodes = [{ id: 1, parent_id: null, nome: "Título I", ordem: 1 }, { id: 2, parent_id: 1, nome: "Capítulo I", ordem: 1 }, { id: 3, parent_id: null, nome: "Título II", ordem: 2 }];
const questions = [{ id: "a", structure_id: 2, pergunta: "<p>Primeira questão</p>", resposta: "Certo", justificativa: "Comentário A" }, { id: "b", structure_id: 3, pergunta: "Segunda questão", resposta: "Errado", justificativa: "Comentário B" }, { id: "c", structure_id: null, pergunta: "Outra", resposta: "Certo", justificativa: null }];

describe("PDF de questões", () => {
  it("agrupa descendentes pela estrutura principal e preserva questões sem estrutura", () => {
    const groups = groupPdfQuestions(nodes, questions);
    expect(groups.map((group) => [group.title, group.questions.map((question) => question.id)])).toEqual([["Título I", ["a"]], ["Título II", ["b"]], ["Questões sem estrutura", ["c"]]]);
  });

  it("gera um documento PDF legível", async () => {
    const bytes = await createQuestionsPdf("Constituição Federal", nodes, questions);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
  });
});
