import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const exact = "9623f972-43bd-4d2d-be3d-ad42812705a1";
const sibling = "9623f972-43bd-4d2d-be3d-ad42812705a2";
const db = vi.hoisted(() => ({ student: "aluno1", filter: "58", revoked: false }));
vi.mock("@/lib/supabase-server", () => ({
  getSupabaseServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user" } }, error: null }) },
    from: (table: string) => {
      const conditions = new Map<string, unknown>();
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => { conditions.set(key, value); return query; },
        is: (key: string, value: unknown) => { conditions.set(key, value); return query; },
        in: () => query,
        maybeSingle: async () => ({ data: table === "alunos" ? { id: db.student } : { id: 1, titulo: "Decreto exemplo", acesso_gratuito: false }, error: null }),
        then: (resolve: (value: unknown) => void) => {
          const data = table === "recortes_leis"
            ? [{ id: exact, artigos_filtro: db.filter, nome: "Art. 58", status_publicacao: "ativa" }, { id: sibling, artigos_filtro: "59", nome: "Art. 59", status_publicacao: "ativa" }]
            : table === "liberacoes_recortes_alunos" && conditions.get("aluno_id") === "aluno1" && conditions.get("lei_id") === 1 && conditions.has("revogada_em") && conditions.get("revogada_em") === null && !db.revoked
              ? [{ recorte_id: exact, artigos_filtro: "58" }]
              : table === "recortes_leis_estrutura" ? [{ recorte_id: exact, structure_id: 58 }, { recorte_id: sibling, structure_id: 59 }] : [];
          resolve({ data, error: null });
        },
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/questions-main-server", () => ({
  mainQuestions: async () => [{ id: "q58", ordem: "0058.0.00.0.00.0", structure_id: 58 }, { id: "q59", ordem: "0059.0.00.0.00.0", structure_id: 59 }],
  mainStructure: async () => [{ id: 58, parent_id: null }, { id: 59, parent_id: null }],
}));

import { authorizeLawQuestionScope, authorizeLawStudyContexts } from "./law-question-scope-auth";
const request = () => new Request("http://localhost/estudar/lei/decreto", { headers: { Authorization: "Bearer teste" } });

describe("acesso individual, sem alterar direitos integrais (banco simulado)", () => {
  beforeEach(() => { db.student = "aluno1"; db.filter = "58"; db.revoked = false; });

  it("só autoriza o artigo do recorte exato, sem PDF da lei inteira", async () => {
    await expect(authorizeLawQuestionScope(request(), "decreto", exact)).resolves.toMatchObject({ questionIds: ["q58"], includeFullPdf: false });
    await expect(authorizeLawQuestionScope(request(), "decreto", null)).rejects.toMatchObject({ status: 404 });
    await expect(authorizeLawQuestionScope(request(), "decreto", sibling)).rejects.toMatchObject({ status: 403 });
    const { contexts } = await authorizeLawStudyContexts(request(), "decreto");
    expect(contexts.map((item) => item.recorteId)).toEqual([exact]);
  });

  it("não herda a permissão em outra conta", async () => {
    db.student = "aluno2";
    await expect(authorizeLawQuestionScope(request(), "decreto", exact)).rejects.toMatchObject({ status: 403 });
  });

  it("não herda a permissão quando o filtro muda ou a concessão é revogada", async () => {
    db.filter = "58-59";
    await expect(authorizeLawQuestionScope(request(), "decreto", exact)).rejects.toMatchObject({ status: 403 });
    db.filter = "58";
    db.revoked = true;
    await expect(authorizeLawQuestionScope(request(), "decreto", exact)).rejects.toMatchObject({ status: 403 });
  });
});
