import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/legiscast-audios/route";

const { isAdmin, from } = vi.hoisted(() => ({ isAdmin: vi.fn(), from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-auth", () => ({ obterAdministrador: isAdmin }));
vi.mock("@/lib/supabase-server", () => ({ getSupabaseServerClient: () => ({ from }) }));
vi.mock("@/lib/gcp-legiscast-originals-server", () => ({}));

function query(data: unknown, error: unknown = null) {
  const builder = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
    then: (resolve: (value: { data: unknown; error: unknown }) => unknown) => Promise.resolve({ data, error }).then(resolve),
  };
  return builder;
}
const request = (slug?: string) => new Request(
  `https://www.legisflashcards.com.br/api/admin/legiscast-audios${slug === undefined ? "" : `?law_slug=${encodeURIComponent(slug)}`}`,
);

beforeEach(() => {
  vi.resetAllMocks();
  isAdmin.mockResolvedValue({ id: "admin" });
});

describe("consulta do Publicador para leis Em breve", () => {
  it("retorna somente dados da lei e da estrutura, no formato da extensão instalada", async () => {
    const active = query([]);
    const draft = query([{ id: 245, slug: "l11404mg", titulo: "Lei 11.404" }]);
    const node = { id: 33, lei_id: 245, parent_id: null, tipo: "titulo", nome: "TÍTULO 01", ordem: 1 };
    const structures = query([node]);
    from.mockReturnValueOnce(active).mockReturnValueOnce(draft).mockReturnValueOnce(structures);
    const result = await GET(request("l11404mg"));
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.json()).toMatchObject({
      laws: [{ id: 245, slug: "l11404mg", ativo: false, status_publicacao: "em_breve" }],
      structures: [node], audios: [], jobs: [],
    });
    expect(active.eq).toHaveBeenCalledWith("ativo", true);
    expect(draft.eq.mock.calls).toEqual([["slug", "l11404mg"], ["ativo", false], ["status_publicacao", "em_breve"]]);
    expect(structures.eq.mock.calls).toEqual([["lei_id", 245], ["ativo", true]]);
    expect(from.mock.calls).toEqual([["leis"], ["leis"], ["law_structure"]]);
  });

  it("rejeita pedido não autorizado antes de ler o banco", async () => {
    isAdmin.mockResolvedValue(null);
    expect((await GET(request("l11404mg"))).status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });

  it("mantém 404 para lei ausente ou que não seja Em breve", async () => {
    from.mockReturnValueOnce(query([])).mockReturnValueOnce(query([]));
    expect((await GET(request("desconhecida"))).status).toBe(404);
    expect(from).toHaveBeenCalledTimes(2);
  });

  it("não inclui rascunhos na listagem geral nem muda o retorno das leis ativas", async () => {
    const active = query([{ id: 1, slug: "exemplo", titulo: "Lei ativa" }]);
    from.mockReturnValue(query([])).mockReturnValueOnce(active);
    const result = await GET(request());
    expect(result.status).toBe(200);
    expect((await result.json()).laws).toEqual([{ id: 1, slug: "exemplo", titulo: "Lei ativa" }]);
    expect(active.eq.mock.calls).toEqual([["ativo", true]]);
    expect(from.mock.calls.filter(([table]) => table === "leis")).toHaveLength(1);
  });

  it("não apresenta falha de consulta da estrutura como comparação vazia", async () => {
    from.mockReturnValueOnce(query([])).mockReturnValueOnce(query([{ id: 245 }]))
      .mockReturnValueOnce(query(null, { message: "offline" }));
    expect((await GET(request("l11404mg"))).status).toBe(503);
  });
});
