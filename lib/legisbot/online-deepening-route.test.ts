import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resolveContinuousReadingIntegrity } from "./continuous-reading-core";

const mocked = vi.hoisted(() => ({ integral: vi.fn(), scoped: vi.fn(), contexts: vi.fn(), snapshot: vi.fn(), db: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/legisbot/interactive-reading-access", () => ({ authorizeIntegralInteractiveReading: mocked.integral }));
vi.mock("@/lib/law-question-scope-auth", () => ({ authorizeLawQuestionScope: mocked.scoped, authorizeLawStudyContexts: mocked.contexts }));
vi.mock("@/lib/legisbot/continuous-reading-server", () => ({ getDeepeningSnapshot: mocked.snapshot }));
vi.mock("@/lib/supabase-server", () => ({ getSupabaseServerClient: mocked.db }));
import { GET } from "@/app/api/legisbot/[slug]/aprofundamento/route";
import { LawStudyApiError } from "@/lib/law-study-server";

const q = "11111111-1111-4111-8111-111111111111";
const orphan = "22222222-2222-4222-8222-222222222222";
const ref = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const scope = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const questions = [{ id: q, slug: "ctb", ordem: "0001.0.01.0.00.0", structureId: 2 }, { id: orphan, slug: "ctb", ordem: "0002.0.00.0.00.0", structureId: 2 }];
const references = [{ id: ref, slug: "ctb", ordem: "0001.0.00.0.00.0", identificacao: "Art. 1", sourceQuestionId: null, prepared: true, inactive: false, hierarchy: [{ id: 1 }, { id: 2 }] }];
const integrity = resolveContinuousReadingIntegrity({ lawSlug: "ctb", questions, references });
const model = { law: { id: 7, titulo: "CTB" }, questions, references, integrity, structures: [{ id: 1, parentId: null, order: 1 }, { id: 2, parentId: 1, order: 1 }] };
const request = (questionId: string, recorte?: string) => new NextRequest(`http://localhost/api/legisbot/ctb/aprofundamento?question_id=${questionId}${recorte ? `&recorte_id=${recorte}` : ""}`, { headers: { Authorization: "Bearer teste" } });
const run = (questionId: string, recorte?: string) => GET(request(questionId, recorte), { params: Promise.resolve({ slug: "ctb" }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocked.integral.mockResolvedValue({ lawId: 7 });
  mocked.scoped.mockResolvedValue({ lawId: 7, questionIds: [q], structureIds: [1, 2] });
  mocked.snapshot.mockResolvedValue({ model, releases: [] });
  const query = { select: () => query, eq: () => query, not: () => query, or: () => query, maybeSingle: async () => ({ data: { id: ref, ordem: references[0].ordem, identificacao: "Art. 1", legislacao: "<p>Texto</p>" }, error: null }) };
  mocked.db.mockReturnValue({ from: () => query });
});

describe("aprofundamento online autorizado", () => {
  it("abre bloco preparado em lei incompleta com acesso integral", async () => {
    expect(integrity.readingAvailable).toBe(false);
    const response = await run(q);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ available: true, referenceId: ref, legislacao: "<p>Texto</p>" });
    expect(mocked.integral).toHaveBeenCalledOnce();
  });
  it("não retorna bloco para questão órfã", async () => { expect((await run(orphan)).status).toBe(404); });
  it("impede bloco editorialmente bloqueado", async () => { mocked.snapshot.mockResolvedValue({ model, releases: [{ structureId: 1, status: "blocked" }] }); expect((await run(q)).status).toBe(404); });
  it("impede aprofundamento quando o artigo foi taxado", async () => {
    mocked.snapshot.mockResolvedValue({ model: { ...model, references: references.map((item) => ({ ...item, inactive: true })) }, releases: [] });
    const response = await run(q);
    expect(response.status).toBe(404);
    expect(mocked.db).not.toHaveBeenCalled();
  });
  it("não entrega o texto se o bloco foi taxado depois do diagnóstico", async () => {
    const query = { select: () => query, eq: () => query, not: () => query, or: vi.fn(() => query), maybeSingle: async () => ({ data: null, error: null }) };
    mocked.db.mockReturnValue({ from: () => query });
    expect((await run(q)).status).toBe(404);
    expect(query.or).toHaveBeenCalledWith("situacao.is.null,and(situacao.neq.arquivada,situacao.neq.revogada)");
  });
  it("autoriza questão e bloco dentro do recorte", async () => { expect((await run(q, scope)).status).toBe(200); expect(mocked.scoped).toHaveBeenCalledOnce(); });
  it("retorna o bloco inteiro para questão autorizada por recorte", async () => {
    const response = await run(q, scope);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ available: true, legislacao: "<p>Texto</p>" });
  });
  it("resolve a URL antiga pelo identificador de ordem no servidor", async () => {
    const response = await GET(new NextRequest("http://localhost/api/legisbot/ctb/aprofundamento?ordem=0001.0.01.0.00.0"), { params: Promise.resolve({ slug: "ctb" }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ questionId: q, referenceId: ref });
  });
  it("localiza o recorte autorizado para URL antiga e não libera outra questão", async () => {
    mocked.integral.mockRejectedValue(new LawStudyApiError(403, "sem acesso integral"));
    mocked.contexts.mockResolvedValue({ lawId: 7, contexts: [{ recorteId: scope, availability: "ready", questionIds: [q], structureIds: [1, 2] }] });
    expect((await run(q)).status).toBe(200);
    expect((await run(orphan)).status).toBe(404);
  });
  it("impede questão ou bloco fora do recorte", async () => {
    mocked.scoped.mockResolvedValue({ lawId: 7, questionIds: [], structureIds: [1, 2] });
    expect((await run(q, scope)).status).toBe(404);
    mocked.scoped.mockResolvedValue({ lawId: 7, questionIds: [q], structureIds: [1] });
    expect((await run(q, scope)).status).toBe(404);
  });
  it("não consulta nem retorna o bloco quando a sessão não está autorizada", async () => {
    mocked.integral.mockRejectedValue(new LawStudyApiError(401, "Sessão necessária"));
    const response = await run(q);
    expect(response.status).toBe(401);
    expect(mocked.snapshot).not.toHaveBeenCalled();
    expect(mocked.db).not.toHaveBeenCalled();
  });
  it("não retorna conteúdo a quem não possui recorte com a questão", async () => {
    mocked.integral.mockRejectedValue(new LawStudyApiError(403, "Sem acesso integral"));
    mocked.contexts.mockResolvedValue({ lawId: 7, contexts: [{ recorteId: scope, availability: "ready", questionIds: [], structureIds: [1, 2] }] });
    const response = await run(q);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ available: false });
  });
});
