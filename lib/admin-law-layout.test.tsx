import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminLawLayout from "@/app/admin/leis/[slug]/layout";

const { authorize, getLaw, notFound } = vi.hoisted(() => ({
  authorize: vi.fn(),
  getLaw: vi.fn(),
  notFound: vi.fn(() => { throw new Error("not found"); }),
}));

vi.mock("@/lib/admin-auth", () => ({ exigirAdministrador: authorize }));
vi.mock("@/lib/admin-law-center-server", () => ({ getAdminLawBySlug: getLaw }));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("@/components/admin/law-context-navigation", () => ({ LawContextNavigation: () => null }));
vi.mock("@/components/admin/admin-centers-navigation", () => ({ AdminCentersNavigation: () => null }));

const slug = "l11404mg";
const renderLayout = async () => renderToStaticMarkup(await AdminLawLayout({
  children: <p>Conteúdo administrativo</p>,
  params: Promise.resolve({ slug }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  authorize.mockResolvedValue(undefined);
});

describe("Central da Lei", () => {
  it("abre o cadastro Em breve mesmo sem total de artigos para Anki", async () => {
    getLaw.mockResolvedValue({ id: 245, slug, titulo: "Lei 11.404", ativo: false, status_publicacao: "em_breve", total_artigos: null });
    const html = await renderLayout();
    expect(html).toContain("Em breve");
    expect(html).toContain("Conteúdo administrativo");
    expect(html).toContain('/admin/leis/l11404mg/questoes');
    expect(html).toContain("Total de artigos para Anki não informado");
    expect(getLaw).toHaveBeenCalledExactlyOnceWith(slug);
  });

  it("não exibe alerta quando a lei ativa já tem o total cadastrado", async () => {
    getLaw.mockResolvedValue({ id: 245, slug, titulo: "Lei 11.404", ativo: true, status_publicacao: "ativa", total_artigos: 200 });
    const html = await renderLayout();
    expect(html).toContain("Conteúdo administrativo");
    expect(html).not.toContain("Total de artigos para Anki não informado");
  });

  it("não consulta a lei sem autorização administrativa", async () => {
    authorize.mockRejectedValue(new Error("acesso negado"));
    await expect(renderLayout()).rejects.toThrow("acesso negado");
    expect(getLaw).not.toHaveBeenCalled();
  });

  it("mantém o tratamento de um cadastro inexistente", async () => {
    getLaw.mockResolvedValue(null);
    notFound.mockImplementationOnce(() => { throw new Error("não encontrado"); });
    await expect(renderLayout()).rejects.toThrow("não encontrado");
  });
});
