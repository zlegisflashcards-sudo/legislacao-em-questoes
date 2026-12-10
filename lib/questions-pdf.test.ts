import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { createQuestionsPdf, groupPdfQuestions } from "./questions-pdf";

const nodes = [
  { id: 14, parent_id: 2, nome: "Capítulo IV", ordem: 4 },
  { id: 47, parent_id: 11, nome: "Seção I", ordem: 1 },
  { id: 2, parent_id: null, nome: "Título II", ordem: 2 },
  { id: 11, parent_id: 2, nome: "Capítulo I", ordem: 1 },
  { id: 1, parent_id: null, nome: "Título I sem questões", ordem: 1 },
];
function item(id: string, structure_id: number | null, assunto: string | null = null) {
  return { id, structure_id, assunto, pergunta: `Enunciado ${id}`, resposta: "Certo", justificativa: `Comentário ${id}` };
}

describe("PDF de questões", () => {
  it("separa capítulos irmãos e preserva vínculos diretos em título, capítulo e seção", () => {
    const questions = [item("d", 14), item("a", 2), item("b", 11), item("c1", 47), item("c2", 47), item("e", null), item("f", 99)];
    expect(groupPdfQuestions(nodes, questions).map((g) => [g.title, g.questions.map((q) => q.id)])).toEqual([
      ["Título II", ["a"]], ["Capítulo I", ["b"]], ["Seção I", ["c1", "c2"]], ["Capítulo IV", ["d"]], ["Questões sem estrutura", ["e", "f"]],
    ]);
  });

  it("preserva questão da lei sem inventar estrutura ou descartar vínculo órfão", () => {
    expect(groupPdfQuestions([], [item("a", null)]).map((g) => g.title)).toEqual(["Questões da lei"]);
    expect(groupPdfQuestions([{ id: 47, parent_id: 99, nome: "Seção I", ordem: 1 }], [item("a", 47)]).map((g) => g.title)).toEqual(["Seção I"]);
  });

  it("não duplica questões nem entra em loop com relação estrutural inválida", () => {
    const cyc = [{ id: 4, parent_id: 5, nome: "A", ordem: 1 }, { id: 5, parent_id: 4, nome: "B", ordem: 2 }];
    expect(groupPdfQuestions(cyc, [item("a", 4), item("b", 5)]).flatMap((g) => g.questions.map((q) => q.id))).toEqual(["a", "b"]);
  });

  it("cria páginas separadas de questões e respostas para dois capítulos do mesmo título", async () => {
    const bytes = await createQuestionsPdf("Constituição Federal", nodes, [item("a", 11, "Art. 5º, XVI, CF"), item("b", 14, "Art. 14, § 1º, CF")]);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(4);
  });
});
