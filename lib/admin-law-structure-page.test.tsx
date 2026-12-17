import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminLawStructurePage from "@/app/admin/leis/[slug]/estrutura/page";

const { getLaw, getStructure } = vi.hoisted(() => ({ getLaw: vi.fn(), getStructure: vi.fn() }));
vi.mock("@/lib/admin-law-center-server", () => ({ getAdminLawBySlug: getLaw, getAdminLawStructure: getStructure }));
vi.mock("@/components/admin/law-structure-page-client", () => ({ LawStructurePageClient: () => <button>Editar estrutura</button> }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("não encontrado"); } }));

const slug = "l11404mg";
const renderPage = async () => renderToStaticMarkup(await AdminLawStructurePage({ params: Promise.resolve({ slug }) }));
beforeEach(() => {
  vi.resetAllMocks();
  getLaw.mockResolvedValue({ id: 245, slug, titulo: "Lei 11.404", ativo: false, status_publicacao: "em_breve" });
  getStructure.mockResolvedValue([]);
});

describe("Estrutura da Central da Lei", () => {
  it("mostra a hierarquia cadastrada de uma lei Em breve, sem controles de edição", async () => {
    getStructure.mockResolvedValue([
      { id: 3, parent_id: null, ordem: 2, nome: "Título 02" },
      { id: 2, parent_id: 1, ordem: 1, nome: "Capítulo 01" },
      { id: 1, parent_id: null, ordem: 1, nome: "Título 01" },
    ]);
    const html = await renderPage();
    expect(html).toContain("Título 01 › Capítulo 01");
    expect(html.indexOf("Título 01")).toBeLessThan(html.indexOf("Título 02"));
    expect(html).not.toContain("<button");
    expect(getStructure).toHaveBeenCalledExactlyOnceWith(245);
  });

  it("avisa quando não existe estrutura cadastrada", async () => {
    expect(await renderPage()).toContain("Nenhuma estrutura cadastrada");
  });

  it("preserva o editor de leis ativas", async () => {
    getLaw.mockResolvedValue({ id: 245, slug, titulo: "Lei 11.404", ativo: true });
    expect(await renderPage()).toContain("Editar estrutura");
  });

  it("não consulta estruturas de leis não encontradas ou sem autorização", async () => {
    getLaw.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("acesso negado"));
    await expect(renderPage()).rejects.toThrow("não encontrado");
    await expect(renderPage()).rejects.toThrow("acesso negado");
    expect(getStructure).not.toHaveBeenCalled();
  });
});
