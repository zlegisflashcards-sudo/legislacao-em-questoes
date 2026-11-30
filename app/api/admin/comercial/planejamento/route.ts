import { obterAdministrador } from "@/lib/admin-auth";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { recentSalesMonths, summarizeSalesPlanning, type SalesPlanningPurchase } from "@/lib/commercial-sales-planning";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store, max-age=0" };
  if (!await obterAdministrador()) return Response.json({ error: "Autenticação administrativa obrigatória." }, { status: 401, headers });
  const params = new URL(request.url).searchParams;
  const requested = Number(params.get("meses") ?? 12);
  const start = params.get("inicio") || "";
  const end = params.get("fim") || "";
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  let months: string[];
  if (start || end) {
    if (!validDate(start) || !validDate(end) || start > end) return Response.json({ error: "Informe datas válidas, com início anterior ao fim." }, { status: 400, headers });
    const [sy, sm] = start.split("-").map(Number); const [ey, em] = end.split("-").map(Number);
    const count = (ey - sy) * 12 + em - sm + 1;
    if (count > 120) return Response.json({ error: "Selecione um período de até 10 anos." }, { status: 400, headers });
    months = Array.from({ length: count }, (_, i) => { const d = new Date(Date.UTC(sy, sm - 1 + i, 1)); return d.toISOString().slice(0, 7); });
  } else {
    if (![3, 6, 12].includes(requested)) return Response.json({ error: "Período inválido." }, { status: 400, headers });
    months = recentSalesMonths(new Date(), requested);
  }
  const productIds = params.getAll("produto");
  const productType = params.get("tipo") || "";
  if (productIds.length > 100 || (productType && !["lei_avulsa", "combo", "edital", "assinatura", "outro"].includes(productType))) return Response.json({ error: "Filtro inválido." }, { status: 400, headers });
  const db = getSupabaseServerClient();
  const rows: SalesPlanningPurchase[] = [];
  const batchSize = 500;
  for (let offset = 0; ; offset += batchSize) {
    const result = await db.from("compras").select("id,produto_id,adquirida_em,status_acesso,produtos(nome,tipo_produto)")
      .eq("origem", "hotmart").gte("adquirida_em", `${months[0]}-01T00:00:00Z`)
      .order("adquirida_em").order("id").range(offset, offset + batchSize - 1);
    if (result.error) return Response.json({ error: "Não foi possível carregar os dados de vendas." }, { status: 500, headers });
    rows.push(...(result.data ?? []) as SalesPlanningPurchase[]);
    if ((result.data?.length ?? 0) < batchSize) break;
  }
  return Response.json(summarizeSalesPlanning(rows, months, { start, end, productIds, productType }), { headers });
}
