import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseLegisApkg } from "./anki-apkg-import";
import { buildLawApkg, selectApkgStructureQuestions, summarizeLawApkgQuestions } from "./anki-apkg-export";

describe("exportação APKG", () => {
  it("seleciona estruturas e descendentes sem repetir questões ou incluir outros ramos", async () => {
    const nodes = [{ id: 1, parent_id: null, nome: "Título" }, { id: 2, parent_id: 1, nome: "Capítulo" }, { id: 3, parent_id: null, nome: "Outro" }];
    const questions = [{ id: "q1", structure_id: 1, pergunta: "Pai", resposta: "Certo" }, { id: "q2", structure_id: 2, pergunta: "Filho", resposta: "Errado" }, { id: "q3", structure_id: 3, pergunta: "Outro", resposta: "Certo" }, { id: "q4", structure_id: null, pergunta: "Sem estrutura", resposta: "Certo" }];
    const selected = selectApkgStructureQuestions(questions, nodes, [1, 2]);
    expect(selected.map((q) => q.id)).toEqual(["q1", "q2"]);
    expect(selectApkgStructureQuestions(questions, nodes, [])).toHaveLength(4);
    expect(() => selectApkgStructureQuestions(questions, nodes, [99])).toThrow();
    const result = await buildLawApkg({ slug: "teste", titulo: "Lei de teste" }, selected, nodes);
    const parsed = await parseLegisApkg(result.bytes);
    expect(parsed.notes).toBe(2);
    expect(result.decks).toEqual(["Lei de teste::Título", "Lei de teste::Título::Capítulo"]);
  });
  it("avisa quando o Total de artigos da lei estiver vazio ou inválido, sem excluir a questão da exportação", () => {
    const questions = [
      { id: "questao-1", structure_id: null, pergunta: "A", resposta: "Certo", total_artigos: 10 },
      { id: "questao-2", structure_id: null, pergunta: "B", resposta: "Errado", total_artigos: null },
      { id: "questao-3", structure_id: null, pergunta: "C", resposta: "Certo", total_artigos: 0 },
    ];
    expect(summarizeLawApkgQuestions(questions, 3, null)).toEqual({ found: 3, exported: 3, complete: true, missingTotalArtigos: 3 });
    expect(summarizeLawApkgQuestions(questions, 3, 87)).toEqual({ found: 3, exported: 3, complete: true, missingTotalArtigos: 0 });
  });

  it("usa o total cadastrado na lei em todos os cards, sem depender dos valores antigos das questões", async () => {
    const exported = await buildLawApkg({ slug: "lei-total", titulo: "Lei total", total_artigos: 87 }, [
      { id: "questao-a", structure_id: null, pergunta: "A", resposta: "Certo", ordem: "0001", total_artigos: 1 },
      { id: "questao-b", structure_id: null, pergunta: "B", resposta: "Errado", ordem: "0002", total_artigos: null },
    ], []);
    const parsed = await parseLegisApkg(Buffer.from(exported.bytes));
    expect(parsed.rows.map((row) => row.total_artigos)).toEqual(["87", "87"]);
  });
  it("usa os templates 4.0 versionados no projeto, sem caminho local do desenvolvedor", () => {
    const exporter = readFileSync("lib/anki-apkg-export.ts", "utf8");
    expect(exporter).toContain('join(process.cwd(), "public", "anki-templates")');
    expect(exporter).not.toContain("C:/Users/User/Documents/certo errado 4.0");
  });

  it("usa um único botão canônico para aprofundar o trecho no Anki", () => {
    const back = readFileSync("public/anki-templates/verso-certo-errado-4.0.txt", "utf8");
    expect(back).toContain("Aprofundar neste trecho da lei");
    expect(back.match(/class=\"lf-legisbot-link lf-card-action\"/g)).toHaveLength(1);
    expect(back).toContain("var questionId = '{{IDQuestao}}'.trim()");
    expect(back).toContain("?question_id=");
    expect(back).toContain("&ordem=");
    expect(back).not.toContain("var stableTarget = '{{legisbotUrl}}'.trim()");
    expect(back).not.toContain("hrefBase");
    expect(back).not.toContain("data-aba=");
  });

  it("mantém o campo legado vazio e resolve o destino pelo ID da questão no site", async () => {
    const exported = await buildLawApkg({ slug: "l14751", titulo: "Lei nº 14.751" }, [{ id: "questao-1", structure_id: null, pergunta: "Item", resposta: "Certo", ordem: "0002.0.00.00" }], []);
    expect(exported.notes).toBe(1);
    expect(readFileSync("lib/anki-apkg-export.ts", "utf8")).toContain('"legisbotUrl"');
    expect(readFileSync("lib/anki-apkg-export.ts", "utf8")).toContain('question.id, ""');
  });

  it("preserva campos, GUID e subdeck no round-trip", async () => {
    const exported = await buildLawApkg({ slug: "l14751", titulo: "Lei nº 14.751" }, [{ id: "questao-1", structure_id: 7, pergunta: "<strong>Enunciado</strong><br>continuação", resposta: "Certo", justificativa: "<mark>Justificativa</mark>", assunto: "Assunto", legislacao: "<div>Art. 1º</div>", ordem: "0002.0.00.00" }], [{ id: 7, parent_id: null, nome: "Capítulo 01 – DISPOSIÇÕES GERAIS" }]);
    const parsed = await parseLegisApkg(Buffer.from(exported.bytes));
    expect(exported.notes).toBe(1);
    expect(exported.decks).toEqual(["Lei nº 14.751::Capítulo 01 – DISPOSIÇÕES GERAIS"]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({ slug: "l14751", ordem: "0002.0.00.00", pergunta: "<strong>Enunciado</strong><br>continuação", resposta: "Certo", justificativa: "<mark>Justificativa</mark>", legislacao: "<div>Art. 1º</div>" });
    expect(parsed.rows[0].id_questao).toBe("questao-1");
    expect(parsed.rows[0].deck).toEqual(["Lei nº 14.751", "Capítulo 01 – DISPOSIÇÕES GERAIS"]);
  });

  it("leva o UUID da questão para IDQuestao sem alterar Cód. ou Ordem", async () => {
    const exporter = readFileSync("lib/anki-apkg-export.ts", "utf8");
    const front = readFileSync("public/anki-templates/frente-certo-errado-4.0.txt", "utf8");
    const back = readFileSync("public/anki-templates/verso-certo-errado-4.0.txt", "utf8");
    expect(exporter).toContain('"IDQuestao"');
    for (const template of [front, back]) {
      expect(template).toContain('data-question-id="{{IDQuestao}}"');
      expect(template).toContain("Reportar erro na questão");
      expect(template).toContain("mailto:zlegisflashcards@gmail.com?subject=");
      expect(template).toContain("ID da questão: ' + questionId");
      expect(template).toContain("validUuid.test(questionId)");
      expect(template).toContain("link.hidden = true;");
      expect(template).not.toContain("/reportar-erro/questao/");
      expect(template).not.toContain("> {{IDQuestao}}<");
    }
    const exported = await buildLawApkg({ slug: "l6513-ma", titulo: "Lei de exemplo" }, [
      { id: "uuid-a", structure_id: null, pergunta: "Questão A", resposta: "Certo", ordem: "0008.0.00.00", slug: "l6513-ma" },
      { id: "uuid-b", structure_id: null, pergunta: "Questão B", resposta: "Errado", ordem: "0008.0.00.00", slug: "l6513-ma" },
    ], []);
    const parsed = await parseLegisApkg(Buffer.from(exported.bytes));
    expect(parsed.rows.map((row) => ({ id: row.id_questao, slug: row.slug, ordem: row.ordem }))).toEqual([
      { id: "uuid-a", slug: "l6513-ma", ordem: "0008.0.00.00" },
      { id: "uuid-b", slug: "l6513-ma", ordem: "0008.0.00.00" },
    ]);
  });

  it("não cria subdeck quando todas as questões pertencem à raiz", async () => {
    const exported = await buildLawApkg({ slug: "l9455", titulo: "Lei nº 9.455 - Crimes de Tortura" }, [{ id: "questao-1", structure_id: null, pergunta: "Item", resposta: "Errado", ordem: "0001.0.00.00" }], []);
    expect(exported.decks).toEqual(["Lei nº 9.455 - Crimes de Tortura"]);
  });

  it("preserva caminhos de subdecks compartilhados em uma estrutura grande", async () => {
    const structure = [
      { id: 1, parent_id: null, nome: "Título" },
      { id: 2, parent_id: 1, nome: "Capítulo" },
      { id: 3, parent_id: 2, nome: "Seção A" },
      { id: 4, parent_id: 2, nome: "Seção B" },
    ];
    const questions = Array.from({ length: 200 }, (_, index) => ({
      id: `questao-${index}`,
      structure_id: index % 2 === 0 ? 3 : 4,
      pergunta: `Questão ${index}`,
      resposta: "Certo",
      ordem: String(index).padStart(4, "0"),
    }));
    const exported = await buildLawApkg({ slug: "lei-teste", titulo: "Lei teste" }, questions, structure);
    expect(exported.notes).toBe(200);
    expect(exported.decks).toEqual([
      "Lei teste::Título::Capítulo::Seção A",
      "Lei teste::Título::Capítulo::Seção B",
    ]);
  });

  it("mantém exports simultâneos isolados e preserva os campos de cada arquivo", async () => {
    const [first, second] = await Promise.all([
      buildLawApkg({ slug: "lei-a", titulo: "Lei A" }, [{ id: "a-1", structure_id: null, pergunta: "Pergunta A", resposta: "Certo", ordem: "0001" }], []),
      buildLawApkg({ slug: "lei-b", titulo: "Lei B" }, [{ id: "b-1", structure_id: null, pergunta: "Pergunta B", resposta: "Errado", ordem: "0002" }], []),
    ]);
    const [parsedFirst, parsedSecond] = await Promise.all([parseLegisApkg(Buffer.from(first.bytes)), parseLegisApkg(Buffer.from(second.bytes))]);
    expect(parsedFirst.rows).toMatchObject([{ id_questao: "a-1", slug: "lei-a", ordem: "0001", pergunta: "Pergunta A", resposta: "Certo" }]);
    expect(parsedSecond.rows).toMatchObject([{ id_questao: "b-1", slug: "lei-b", ordem: "0002", pergunta: "Pergunta B", resposta: "Errado" }]);
  });

  it("preserva a ordem canônica quando a ordem pedagógica se repete", async () => {
    const exported = await buildLawApkg(
      { slug: "l9455", titulo: "Lei nº 9.455" },
      [
        { id: "z", structure_id: null, pergunta: "Primeira cadastrada", resposta: "Certo", ordem: "0001.0.00.00", created_at: "2026-01-01T00:00:00.000Z" },
        { id: "a", structure_id: null, pergunta: "Segunda cadastrada", resposta: "Errado", ordem: "0001.0.00.00", created_at: "2026-01-02T00:00:00.000Z" },
      ],
      [],
    );
    const parsed = await parseLegisApkg(Buffer.from(exported.bytes));
    expect(parsed.rows.map((row) => row.pergunta)).toEqual(["Primeira cadastrada", "Segunda cadastrada"]);
  });

  it.each([
    [{ ultima_alteracao_referencia: "Lei nº 15.123/2026", houve_alteracao_legislativa: true }, "Lei nº 15.123/2026"],
    [{ ultima_alteracao_referencia: null, houve_alteracao_legislativa: false }, "Norma originária"],
    [{ ultima_alteracao_referencia: null, houve_alteracao_legislativa: true }, "Norma originária"],
    [{ ultima_alteracao_referencia: "Lei nº 15.123/2026", houve_alteracao_legislativa: false }, "Norma originária"],
  ])("preenche ultimaAlteracaoLegislativa pelo cadastro da lei", async (update, expected) => {
    const exported = await buildLawApkg({ slug: "l9605", titulo: "Lei 9.605/98", ...update }, [
      { id: "questao-a", structure_id: null, pergunta: "Questão A", resposta: "Certo", ordem: "0001.0.00.00", ultima_alteracao_legislativa: "Não usar" },
      { id: "questao-b", structure_id: 2, pergunta: "Questão B", resposta: "Errado", ordem: "0002.0.00.00", ultima_alteracao_legislativa: "Também não usar" },
    ], [{ id: 2, parent_id: null, nome: "Capítulo" }]);
    const parsed = await parseLegisApkg(Buffer.from(exported.bytes));
    expect(parsed.rows.map((row) => row.ultima_alteracao_legislativa)).toEqual([expected, expected]);
  });
});
