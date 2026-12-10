import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ scope: vi.fn(), integral: vi.fn(), law: vi.fn(), structure: vi.fn(), questions: vi.fn(), model: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/law-question-scope-auth", () => ({ authorizeLawQuestionScope: mocks.scope }));
vi.mock("@/lib/legisbot/interactive-reading-access", () => ({ authorizeIntegralInteractiveReading: mocks.integral }));
vi.mock("@/lib/questions-main-server", () => ({ mainLawBySlug: mocks.law, mainStructure: mocks.structure }));
vi.mock("@/lib/law-question-scopes", () => ({ resolveQuestionsForLawScope: mocks.questions }));
vi.mock("@/lib/legisbot/continuous-reading-server", () => ({ getContinuousReadingModel: mocks.model }));
import { GET } from "@/app/api/questoes/[slug]/estudar/route";
import { LawStudyApiError } from "@/lib/law-study-server";

const scope = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ref = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const run = (query: string) => GET(new Request(`http://localhost/api/questoes/ctb/estudar?${query}`), { params: Promise.resolve({ slug: "ctb" }) });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.law.mockResolvedValue({ id: 7 });
  mocks.structure.mockResolvedValue([]);
  mocks.scope.mockResolvedValue({ recorte: { id: scope }, questionIds: ["allowed"] });
  mocks.integral.mockResolvedValue({});
  mocks.questions.mockResolvedValue([{ id: "allowed", structure_id: 1 }, { id: "outside", structure_id: 1 }]);
  mocks.model.mockResolvedValue({ references: [{ id: ref }], integrity: { resolutions: [{ questionId: "allowed", referenceId: ref, status: "hierarchy" }, { questionId: "outside", referenceId: ref, status: "hierarchy" }] } });
});
describe("autorização das questões relacionadas", () => {
  it("retorna somente as questões efetivamente autorizadas no recorte", async () => {
    const response = await run(`reference_id=${ref}&recorte_id=${scope}`);
    expect(response.status).toBe(200);
    expect((await response.json()).questions.map((q: { id: string }) => q.id)).toEqual(["allowed"]);
  });
  it("exige acesso integral quando o recorte é omitido", async () => {
    mocks.integral.mockRejectedValue(new LawStudyApiError(403, "Sem acesso integral"));
    expect((await run(`reference_id=${ref}`)).status).toBe(403);
    expect(mocks.questions).not.toHaveBeenCalled();
    expect((await run("")).status).toBe(403);
  });
  it("recusa recorte manipulado ou sessão inválida antes da consulta", async () => {
    mocks.scope.mockRejectedValue(new LawStudyApiError(403, "Recorte não autorizado"));
    expect((await run(`reference_id=${ref}&recorte_id=${scope}`)).status).toBe(403);
    expect(mocks.questions).not.toHaveBeenCalled();
    mocks.scope.mockRejectedValue(new LawStudyApiError(401, "Sessão inválida"));
    expect((await run(`reference_id=${ref}`)).status).toBe(401);
  });
  it("mantém a consulta integral para quem possui esse acesso", async () => {
    mocks.scope.mockResolvedValue({ recorte: null });
    const response = await run(`reference_id=${ref}`);
    expect(response.status).toBe(200);
    expect((await response.json()).questions).toHaveLength(2);
  });
});
