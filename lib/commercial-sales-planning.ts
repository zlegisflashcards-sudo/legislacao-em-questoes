export type SalesPlanningPurchase = { id: string; produto_id: string | null; adquirida_em: string; status_acesso: string | null; produtos: { nome?: string | null; tipo_produto?: string | null } | { nome?: string | null; tipo_produto?: string | null }[] | null };
export type SalesPlanningData = { months: Array<{ month: string; active: number; other: number }>; products: Array<{ id: string; name: string; count: number }>; active: number; other: number };

export function salesMonth(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}`;
}

export function summarizeSalesPlanning(rows: SalesPlanningPurchase[], months: string[], filters: { start?: string; end?: string; productIds?: string[]; productType?: string } = {}): SalesPlanningData {
  const buckets = new Map(months.map((month) => [month, { month, active: 0, other: 0 }]));
  const products = new Map<string, { id: string; name: string; count: number }>();
  let active = 0; let other = 0;
  for (const row of rows) {
    const product = Array.isArray(row.produtos) ? row.produtos[0] : row.produtos;
    if (filters.productIds?.length && !filters.productIds.includes(row.produto_id ?? "")) continue;
    if (filters.productType && product?.tipo_produto !== filters.productType) continue;
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(row.adquirida_em));
    if ((filters.start && day < filters.start) || (filters.end && day > filters.end)) continue;
    const bucket = buckets.get(salesMonth(row.adquirida_em));
    if (!bucket) continue;
    if (row.status_acesso !== "ativo") { bucket.other++; other++; continue; }
    bucket.active++; active++;
    const id = row.produto_id ?? "sem-produto";
    const item = products.get(id) ?? { id, name: product?.nome || "Produto não identificado", count: 0 };
    item.count++; products.set(id, item);
  }
  return { months: [...buckets.values()], products: [...products.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "pt-BR")), active, other };
}

export function recentSalesMonths(now: Date, length = 12) {
  const [year, month] = salesMonth(now.toISOString()).split("-").map(Number);
  return Array.from({ length }, (_, index) => {
    const date = new Date(Date.UTC(year, month - length + index, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}
