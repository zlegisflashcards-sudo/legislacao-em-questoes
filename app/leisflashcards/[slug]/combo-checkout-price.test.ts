import { renderToReadableStream } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  slug: "carreiras-policiais",
  checkout: "https://pay.hotmart.com/T108890242I",
  preco: 199,
  ativo: true,
  productFilters: {} as Record<string, unknown>,
}));

vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); },
}));
vi.mock("@/lib/legislacoes", async () => ({
  getLegislacoes: async () => [],
  encontrarLegislacaoPorSlug: () => null,
}));
vi.mock("@/lib/package-law-details", () => ({}));
vi.mock("@/lib/site-config", () => ({}));
vi.mock("@/lib/question-counts-server", () => ({
  activeQuestionCountsBySlug: async () => new Map(),
}));
vi.mock("@/lib/questions-main-server", () => ({}));
vi.mock("@/lib/legislation-question-counts-server", () => ({
  withActiveQuestionCounts: (laws: unknown) => laws,
}));
vi.mock("@/lib/public-law-content-tree-server", () => ({}));
vi.mock("@/components/public-law-content-tree", () => ({}));
vi.mock("@/components/free-study-link", () => ({}));
vi.mock("@/lib/supabase-server", () => ({
  getSupabaseServerClient: () => ({
    from: (table: string) => ({
      select: () => {
        if (table === "produto_leis") {
          return { eq: () => ({ order: () => ({ data: [], error: null }) }) };
        }
        if (table !== "produtos") throw new Error("Unexpected table");
        const filters: Record<string, unknown> = {};
        const query = {
          eq: (key: string, value: unknown) => {
            filters[key] = value;
            return query;
          },
          maybeSingle: async () => {
            fixture.productFilters = filters;
            const data = filters.slug === fixture.slug && filters.ativo === fixture.ativo
              ? { id: "test", slug: fixture.slug, nome: "Combo teste", descricao: null,
                hotmart_url: fixture.checkout, preco: fixture.preco, tipo_produto: "combo" }
              : null;
            return { data, error: null };
          },
        };
        return query;
      },
    }),
  }),
}));

import LegislacaoPage from "./page";

async function renderProductPage() {
  const view = await LegislacaoPage({ params: Promise.resolve({ slug: fixture.slug }) });
  const stream = await renderToReadableStream(view);
  return (await new Response(stream).text()).replaceAll("<!-- -->", "").replace(/\s+/g, " ");
}

describe("vitrine do Combo Carreiras Policiais", () => {
  beforeEach(() => {
    Object.assign(fixture, {
      slug: "carreiras-policiais",
      checkout: "https://pay.hotmart.com/T108890242I",
      preco: 199,
      ativo: true,
      productFilters: {},
    });
  });

  it("mostra preço à vista, parcela mensal, total a prazo e acréscimo junto ao checkout", async () => {
    const html = await renderProductPage();
    expect(html).toMatch(/R\$ 199,00<\/p>[^>]*<p[^>]+>à vista/);
    expect(html).toContain("ou até 12× de R$ 20,58 no cartão");
    expect(html).toContain("12 parcelas mensais. Total a prazo: R$ 246,96. Acréscimo total: R$ 47,96.");
    expect(html).toContain('href="https://pay.hotmart.com/T108890242I"');
    expect(html).not.toContain("Pagamento único");
  });

  it.each([
    ["slug", "outro-combo"],
    ["checkout", "https://pay.hotmart.com/OUTRO"],
    ["preco", 219],
  ] as const)("não anuncia o parcelamento se %s não for o da oferta", async (key, value) => {
    Object.assign(fixture, { [key]: value });
    const html = await renderProductPage();
    expect(html).not.toContain("20,58");
    expect(html).not.toContain("246,96");
    expect(html).toContain("Pagamento único");
  });

  it("mantém o combo inativo fora da vitrine", async () => {
    fixture.ativo = false;
    await expect(renderProductPage()).rejects.toThrow("NOT_FOUND");
    expect(fixture.productFilters).toMatchObject({ slug: fixture.slug, ativo: true });
  });
});
