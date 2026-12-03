import { beforeEach, describe, expect, it, vi } from "vitest";
import { findStandaloneSlug, loadPackageLawDetails, packageLawDetailHref } from "@/lib/package-law-details";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/lib/supabase-server", () => ({ getSupabaseServerClient: () => ({ from }) }));

function query(data: unknown, error: unknown = null) {
  const result = Promise.resolve({ data, error });
  return Object.assign(result, {
    select: vi.fn(() => result), eq: vi.fn(() => result),
    maybeSingle: vi.fn(() => result), order: vi.fn(() => result),
  });
}

const edital = { id: 10, slug: "tjsp", nome: "TJSP", tipo_produto: "edital" };
const law = { id: 20, titulo: "Lei de teste", ativo: true, status_publicacao: "ativa" };
const link = (slug: string, recorte_id: string | null, hotmart_url: string | null = "https://pay.hotmart.com/test") =>
  ({ recorte_id, produtos: { slug, hotmart_url } });

describe("detalhes públicos da lei no pacote", () => {
  beforeEach(() => from.mockReset());
  it("carrega a lei vinculada sem oferta, sem depender de preço ou dados de estudo", async () => {
    const membership = query([{ recorte_id: "edital" }]);
    from.mockReturnValueOnce(query(edital)).mockReturnValueOnce(query(law))
      .mockReturnValueOnce(membership).mockReturnValueOnce(query([link("lei", null, null)]));
    expect(await loadPackageLawDetails({ packageSlug: "tjsp", lawSlug: "lei" })).toEqual({
      packageSlug: "tjsp", packageName: "TJSP", lawId: 20, lawTitle: "Lei de teste",
      showPublicContent: true, standaloneSlug: null,
    });
    expect(membership.eq.mock.calls).toEqual([["produto_id", 10], ["lei_id", 20]]);
    expect(packageLawDetailHref("tjsp", "lei")).toBe("/leisflashcards/lei?pacote=tjsp");
  });
  it("não abre detalhes de lei que não pertence ao pacote", async () => {
    from.mockReturnValueOnce(query(edital)).mockReturnValueOnce(query(law)).mockReturnValueOnce(query([]));
    expect(await loadPackageLawDetails({ packageSlug: "tjsp", lawSlug: "outra-lei" })).toBeNull();
    expect(from).toHaveBeenCalledTimes(3);
  });
  it("não expõe material de rascunho", async () => {
    from.mockReturnValueOnce(query(edital)).mockReturnValueOnce(query({ ...law, status_publicacao: "rascunho" }));
    expect(await loadPackageLawDetails({ packageSlug: "tjsp", lawSlug: "lei" })).toBeNull();
    expect(from).toHaveBeenCalledTimes(2);
  });
  it("marca lei em breve sem consultar aquisição ou material", async () => {
    from.mockReturnValueOnce(query(edital)).mockReturnValueOnce(query({ ...law, ativo: false, status_publicacao: "em_breve" }))
      .mockReturnValueOnce(query([{ recorte_id: null }]));
    expect(await loadPackageLawDetails({ packageSlug: "tjsp", lawSlug: "lei" }))
      .toMatchObject({ standaloneSlug: null, showPublicContent: false });
    expect(from).toHaveBeenCalledTimes(3);
  });
  it("mantém o checkout da oferta certa e ignora recorte alheio ou oferta sem checkout", () => {
    expect(findStandaloneSlug([link("lei", "outro"), link("lei-sem-checkout", null, null)], ["edital"], "lei")).toBeNull();
    expect(findStandaloneSlug([link("lei", "outro"), link("sku-lei", null)], ["edital"], "lei")).toBe("sku-lei");
    expect(findStandaloneSlug([link("lei", "edital"), link("sku-lei", null)], ["edital"], "lei")).toBe("lei");
  });
});
