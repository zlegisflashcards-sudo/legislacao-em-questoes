import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  authorize: vi.fn(),
  loadStudentLaws: vi.fn(),
  readQuestions: vi.fn(),
  readStructure: vi.fn(),
}));
vi.mock("@/lib/student-laws-server", () => ({ loadStudentLaws: db.loadStudentLaws, studentLawsErrorResponse: () => new Response(null, { status: 503 }) }));
vi.mock("@/lib/supabase-server", () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/law-question-scope-auth", () => ({ authorizeLawQuestionScope: db.authorize }));
vi.mock("@/lib/law-study-server", () => ({ lawStudyErrorResponse: (error: { status: number }) => new Response(null, { status: error.status }) }));
vi.mock("@/lib/questions-main-server", () => ({ mainQuestionsByIds: db.readQuestions, mainStructure: db.readStructure }));

import { GET } from "@/app/api/questoes/estrutura/route";

const scopeId = "bb88f5e1-b115-47d6-a208-edcb7082a111";
const request = (query: string) => new Request("https://example.test/api/questoes/estrutura?" + query);

describe("Estrutura com acesso limitado ao recorte", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.authorize.mockResolvedValue({ lawId: 9, recorte: { id: scopeId }, structureIds: [58], questionIds: ["q58"] });
    db.loadStudentLaws.mockResolvedValue([]);
    db.readQuestions.mockResolvedValue([{ id: "q58", structure_id: 58, resposta: "Certo" }, { id: "q59", structure_id: 59 }]);
    db.readStructure.mockResolvedValue([{ id: 1, parent_id: null }, { id: 58, parent_id: 1 }, { id: 59, parent_id: 1 }]);
  });

  it("retorna só a questão autorizada, o nó e seu ancestral, mesmo sem lei integral", async () => {
    const response = await GET(request("slug=decreto&recorte_id=" + scopeId));
    expect(response.status).toBe(200);
    expect(db.loadStudentLaws).not.toHaveBeenCalled();
    expect(db.readQuestions).toHaveBeenCalledWith(9, ["q58"]);
    const { laws } = await response.json();
    expect(laws[0].questions).toEqual([{ id: "q58", structure_id: 58 }]);
    expect(laws[0].structure.map((node: { id: number }) => node.id)).toEqual([1, 58]);
  });

  it("não retorna dados quando a autorização do recorte falha", async () => {
    db.authorize.mockRejectedValueOnce({ status: 403 });
    const response = await GET(request("slug=decreto&recorte_id=" + scopeId));
    expect(response.status).toBe(403);
    expect(db.readStructure).not.toHaveBeenCalled();
    expect(db.readQuestions).not.toHaveBeenCalled();
  });

  it("mantém a autorização original para pedidos sem recorte", async () => {
    const response = await GET(request("slug=decreto"));
    expect(await response.json()).toEqual({ laws: [] });
    expect(db.authorize).not.toHaveBeenCalled();
  });
});
