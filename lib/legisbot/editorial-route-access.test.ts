import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), generate: vi.fn(), source: vi.fn(), read: vi.fn(), db: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/app/api/legisbot/[slug]/aprofundamento/route", () => ({ GET: mocks.authorize }));
vi.mock("@/lib/legisbot/generation-api", () => ({ handleLegisBotGenerationPost: mocks.generate }));
vi.mock("@/lib/legisbot/read-api", () => ({ handleLegisBotRead: mocks.read }));
vi.mock("@/lib/legisbot/source", () => ({ findHierarchicalLegisBotSource: mocks.source }));
vi.mock("@/lib/supabase-server", () => ({ getSupabaseServerClient: mocks.db }));
import { POST } from "@/app/api/legisbot/[slug]/[ordem]/generate/route";
import { GET } from "@/app/api/legisbot/[slug]/[ordem]/route";

const params = { params: Promise.resolve({ slug: "ctb", ordem: "0001.0.00.0.00.0" }) };
beforeEach(() => {
  vi.clearAllMocks();
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null }), then: (resolve: (value: unknown) => unknown) => Promise.resolve({ count: 0, error: null }).then(resolve) };
  mocks.db.mockReturnValue({ from: () => query });
});
describe("proteção do conteúdo editorial", () => {
  it("preserva o comentário publicado sem devolver o HTML editorial na rota pública", async () => {
    mocks.read.mockResolvedValue(Response.json({ success: true, comment: "comentário público", legislacao: "CONTEÚDO EDITORIAL" }));
    const response = await GET(new Request("http://localhost/api/legisbot/ctb/0001"), params);
    const result = await response.json();
    expect(result.comment).toBe("comentário público");
    expect(result).not.toHaveProperty("legislacao");
  });
  it("não inicia geração quando o aprofundamento não foi autorizado", async () => {
    mocks.authorize.mockResolvedValue(Response.json({ available: false }, { status: 403 }));
    const response = await POST(new Request("http://localhost/api/legisbot/ctb/0001/generate", { method: "POST" }), params);
    expect(response.status).toBe(403);
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("associa geração à referência autorizada e rejeita fonte diferente", async () => {
    mocks.authorize.mockResolvedValue(Response.json({ available: true, referenceId: "allowed" }));
    mocks.source.mockResolvedValue({ referenceId: "other" });
    mocks.generate.mockImplementation(async (_request, _params, dependencies) => {
      await expect(dependencies.resolveSource({ slug: "CTB", ordem: "0001" })).rejects.toThrow();
      return Response.json({ success: false }, { status: 403 });
    });
    const response = await POST(new Request("http://localhost/api/legisbot/ctb/0001/generate?question_id=123&recorte_id=456", { method: "POST" }), params);
    expect(response.status).toBe(403);
    expect(mocks.authorize.mock.calls[0][0].nextUrl.searchParams.get("question_id")).toBe("123");
    expect(mocks.authorize.mock.calls[0][0].nextUrl.searchParams.get("recorte_id")).toBe("456");
  });
});
