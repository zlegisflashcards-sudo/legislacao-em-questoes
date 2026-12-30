import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const scopeId = "ac9e519e-2385-4704-a9d2-a43f4d22412f";
const otherId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const fixtures = vi.hoisted(() => ({
  lawStatus: "em_breve", label: "ativa", lawActive: true, scopeActive: true,
  releases: [] as { aluno_id: string; lei_id: number; status: string; produto_id: string | null }[],
  scopeFree: false, passwordPending: false, authenticated: true,
  questions: [
    { id: "allowed", lei_id: 261, structure_id: 10, ordem: "0100.0.00.0.00.0", ativo: true, pergunta: "Dentro do edital" },
    { id: "outside-article", lei_id: 261, structure_id: 10, ordem: "0170.0.00.0.00.0", ativo: true, pergunta: "Fora do filtro" },
    { id: "outside-structure", lei_id: 261, structure_id: 20, ordem: "0100.0.00.0.00.0", ativo: true, pergunta: "Fora da estrutura" },
  ],
  structures: [{ id: 10, lei_id: 261, parent_id: null, ativo: true }, { id: 20, lei_id: 261, parent_id: null, ativo: true }],
}));
vi.mock("@/lib/supabase-server", () => ({
  getSupabaseServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: fixtures.authenticated ? { id: "user" } : null }, error: null }) },
    from: (table: string) => {
      let rows: Record<string, unknown>[] = ({
        alunos: [{ id: "student", user_id: "user", deve_trocar_senha: fixtures.passwordPending }],
        leis: [{ id: 261, slug: "lomimma", titulo: "Lei Orgânica", ativo: fixtures.lawActive, status_publicacao: fixtures.lawStatus, acesso_gratuito: false }],
        liberacoes_leis: fixtures.releases,
        produto_leis: [{ produto_id: "edital", lei_id: 261, recorte_id: scopeId }, { produto_id: "other", lei_id: 261, recorte_id: otherId }],
        recortes_leis: [
          { id: scopeId, lei_id: 261, nome: "GCM Imperatriz", ativo: fixtures.scopeActive, status_publicacao: fixtures.label, acesso_gratuito: fixtures.scopeFree, artigos_filtro: "1-125, 181, 185, 187, 190-193" },
          { id: otherId, lei_id: 261, nome: "Outro recorte", ativo: true, status_publicacao: "ativa", acesso_gratuito: false, artigos_filtro: "170" },
        ],
        recortes_leis_estrutura: [{ recorte_id: scopeId, structure_id: 10 }, { recorte_id: otherId, structure_id: 10 }],
        liberacoes_recortes_alunos: [],
        questions: fixtures.questions,
        law_structure: fixtures.structures,
      } as Record<string, Record<string, unknown>[]>)[table] ?? [];
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] === value); return query; },
        in: (column: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[column])); return query; },
        is: (column: string, value: unknown) => { rows = rows.filter(row => (row[column] ?? null) === value); return query; },
        order: () => query,
        range: (from: number, to: number) => Promise.resolve({ data: rows.slice(from,to+1), error: null }),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (value: unknown)=>void) => resolve({ data: rows, error: null }),
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/legisbot/continuous-reading-server", () => ({ getContinuousReadingModel: vi.fn(async () => null) }));

import { authorizeLawStudy } from "./law-study-server";
import { authorizeLawQuestionScope, authorizeLawStudyContexts } from "./law-question-scope-auth";
import { listLawStudyContextsByLaw } from "./law-question-scope-access";
import { GET as study } from "@/app/api/questoes/[slug]/estudar/route";
import { GET as legacy } from "@/app/api/questoes/[slug]/route";
import { GET as structure } from "@/app/api/questoes/estrutura/route";

const request = (query = "") => new Request("https://example.test/api/questoes/lomimma/estudar" + query, { headers: { Authorization: "Bearer student" } });
const props = { params: Promise.resolve({ slug: "lomimma" }) };
const scopeRequest = () => request("?recorte_id=" + scopeId);
beforeEach(() => {
  fixtures.lawStatus = "em_breve"; fixtures.lawActive = true; fixtures.label = "ativa"; fixtures.scopeActive = true;
  fixtures.scopeFree = false; fixtures.passwordPending = false; fixtures.authenticated = true;
  fixtures.releases = [{ aluno_id: "student", lei_id: 261, status: "ativo", produto_id: "edital" }];
});

describe("publicação independente do recorte, com a lei integral em breve", () => {
  it("autoriza apenas o recorte comprado e capta o filtro por artigo", async () => {
    const result = await authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId);
    expect(result).toMatchObject({ lawId: 261, recorte: { id: scopeId }, questionIds: ["allowed"], includeFullPdf: false });
    const contexts = (await authorizeLawStudyContexts(scopeRequest(), "lomimma")).contexts;
    expect(contexts.map(x => x.recorteId)).toEqual([scopeId]);
    const batched = await listLawStudyContextsByLaw("student", [261]);
    expect(batched.get(261)?.map(x => x.recorteId)).toEqual([scopeId]);
    const response = await study(scopeRequest(), props);
    expect(response.status).toBe(200);
    const resultBody = await response.json();
    expect(resultBody.questions.map((q: { id: string }) => q.id)).toEqual(["allowed"]);
    expect(resultBody.structure.map((s: { id: number }) => s.id)).toEqual([10]);
    const tree = await structure(new Request("https://example.test/api/questoes/estrutura?slug=lomimma&recorte_id="+scopeId,{headers:{Authorization:"Bearer student"}}));
    expect(tree.status).toBe(200);
    expect((await tree.json()).laws[0].questions).toEqual([{ id: "allowed", structure_id: 10 }]);
  });
  it("a URL integral e a API legada continuam bloqueadas, inclusive compra avulsa ou manual", async () => {
    fixtures.releases[0].produto_id = null;
    await expect(authorizeLawStudy(request(), "lomimma")).rejects.toMatchObject({ status: 404 });
    expect((await legacy(request(), props)).status).toBe(404);
    expect((await study(request(), props)).status).toBe(404);
    expect((await authorizeLawStudyContexts(scopeRequest(), "lomimma")).contexts.every(c => c.recorteId !== null)).toBe(true);
    expect(await authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId)).toMatchObject({ includeFullPdf: false });
  });
  it("nega recorte diferente, não publicado, desativado ou sem compra", async () => {
    await expect(authorizeLawQuestionScope(request("?recorte_id="+otherId), "lomimma", otherId)).rejects.toMatchObject({ status: 403 });
    fixtures.label = "em_breve";
    await expect(authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId)).rejects.toMatchObject({ status: 403 });
    fixtures.label = "ativa"; fixtures.scopeActive = false;
    await expect(authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId)).rejects.toMatchObject({ status: 403 });
    fixtures.scopeActive = true; fixtures.releases = [];
    await expect(authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId)).rejects.toMatchObject({ status: 403 });
  });
  it("respeita lei totalmente inativa, senha pendente e sessão inválida", async () => {
    fixtures.lawActive = false;
    await expect(authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId)).rejects.toMatchObject({ status: 404 });
    fixtures.lawActive = true; fixtures.lawStatus = "inativa";
    await expect(authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId)).rejects.toMatchObject({ status: 404 });
    fixtures.lawStatus = "em_breve"; fixtures.passwordPending = true;
    await expect(authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId)).rejects.toMatchObject({ status: 403 });
    fixtures.passwordPending = false; fixtures.authenticated = false;
    await expect(authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId)).rejects.toMatchObject({ status: 401 });
  });
  it("permite recorte público somente quando ele próprio está gratuito", async () => {
    fixtures.releases = []; fixtures.scopeFree = true;
    await expect(authorizeLawQuestionScope(scopeRequest(), "lomimma", scopeId)).resolves.toMatchObject({ questionIds: ["allowed"], includeFullPdf: false });
    await expect(authorizeLawStudy(request(), "lomimma")).rejects.toMatchObject({ status: 404 });
  });
  it("preserva a lei integral publicada", async () => {
    fixtures.lawStatus = "ativa"; fixtures.releases[0].produto_id = null;
    await expect(authorizeLawStudy(request(), "lomimma")).resolves.toMatchObject({ lawId: 261 });
    expect((await authorizeLawStudyContexts(request(), "lomimma")).contexts.some(c => c.recorteId === null)).toBe(true);
  });
});
