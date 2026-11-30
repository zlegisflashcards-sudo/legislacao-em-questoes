import { describe, expect, it } from "vitest";
import { recentSalesMonths, salesMonth, summarizeSalesPlanning, type SalesPlanningPurchase } from "./commercial-sales-planning";

describe("planejamento de vendas", () => {
  it("considera o mês no horário de Brasília e inclui meses sem vendas", () => {
    expect(salesMonth("2026-02-01T02:00:00Z")).toBe("2026-01");
    expect(recentSalesMonths(new Date("2026-02-01T02:00:00Z"), 3)).toEqual(["2025-11", "2025-12", "2026-01"]);
  });

  it("agrupa vendas ativas e outros estados pelo mês da aquisição", () => {
    const rows: SalesPlanningPurchase[] = [
      { id: "1", produto_id: "a", adquirida_em: "2026-02-01T02:00:00Z", status_acesso: "ativo", produtos: { nome: "Edital A" } },
      { id: "2", produto_id: "a", adquirida_em: "2026-02-10T12:00:00Z", status_acesso: "ativo", produtos: { nome: "Edital A" } },
      { id: "3", produto_id: "b", adquirida_em: "2026-02-11T12:00:00Z", status_acesso: "reembolsado", produtos: { nome: "Combo B" } },
      { id: "4", produto_id: "b", adquirida_em: "2025-12-11T12:00:00Z", status_acesso: "ativo", produtos: { nome: "Combo B" } },
    ];
    expect(summarizeSalesPlanning(rows, ["2026-01", "2026-02", "2026-03"])).toEqual({
      months: [{ month: "2026-01", active: 1, other: 0 }, { month: "2026-02", active: 1, other: 1 }, { month: "2026-03", active: 0, other: 0 }],
      products: [{ id: "a", name: "Edital A", count: 2 }], active: 2, other: 1,
    });
  });

  it("combina intervalo inclusivo, produtos selecionados e tipo", () => {
    const rows: SalesPlanningPurchase[] = [
      { id: "1", produto_id: "a", adquirida_em: "2026-02-11T02:00:00Z", status_acesso: "ativo", produtos: { nome: "Edital", tipo_produto: "edital" } },
      { id: "2", produto_id: "a", adquirida_em: "2026-02-12T03:00:00Z", status_acesso: "ativo", produtos: { nome: "Edital", tipo_produto: "edital" } },
      { id: "3", produto_id: "b", adquirida_em: "2026-02-11T12:00:00Z", status_acesso: "ativo", produtos: { nome: "Combo", tipo_produto: "combo" } },
    ];
    const summary = summarizeSalesPlanning(rows, ["2026-02"], { start: "2026-02-10", end: "2026-02-11", productIds: ["a", "b"], productType: "edital" });
    expect(summary.active).toBe(1);
    expect(summary.products).toEqual([{ id: "a", name: "Edital", count: 1 }]);
  });
});
