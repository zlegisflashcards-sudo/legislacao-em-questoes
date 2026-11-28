import "server-only";

import { obterAdministrador } from "@/lib/admin-auth";
import { adminLawConferenceFilter, adminLawConferenceStatus, compareAdminLaws, type AdminLawConferenceFilter } from "@/lib/admin-law-listing";
import { getSupabaseServerClient } from "@/lib/supabase-server";

export type AdminLaw = Record<string, unknown> & { id: number; slug: string; titulo: string; codigo?: unknown; ativo: boolean; status_publicacao: "ativa" | "em_breve" | "inativa"; situacao_conferencia: "para_conferir" | "conferido" | null };
export type AdminLawProductFilter = { id: string; nome: string; tipo_produto: "edital" | "combo" };
export type AdminLawCategoryFilter = { value: string; label: string };
export { ADMIN_LAW_CONFERENCE_FILTERS, adminLawConferenceFilter, type AdminLawConferenceFilter } from "@/lib/admin-law-listing";

async function requireAdmin() {
  if (!await obterAdministrador()) throw new Error("Autenticação administrativa obrigatória.");
}

export async function listAdminLawCenterLaws({ query = "", conference = "todas", productId = "", category = "", page = 1, limit = 25 }: { query?: string; conference?: string; productId?: string; category?: string; page?: number; limit?: number } = {}) {
  await requireAdmin();
  const db = getSupabaseServerClient();
  const selectedConference = adminLawConferenceFilter(conference);
  const productsResult = await db.from("produtos").select("id,nome,tipo_produto").in("tipo_produto", ["edital", "combo"]).order("tipo_produto").order("ordem").order("nome");
  if (productsResult.error) throw new Error("Não foi possível carregar os editais e combos.");
  const products = (productsResult.data ?? []) as AdminLawProductFilter[];
  const selectedProduct = products.find((product) => product.id === productId) ?? null;
  const categoriesResult = await db.from("leis").select("categoria").not("categoria", "is", null).order("categoria");
  if (categoriesResult.error) throw new Error("Não foi possível carregar os tipos de lei.");
  const categories = [...new Set((categoriesResult.data ?? []).map((row) => String(row.categoria ?? "").trim()).filter(Boolean))].map((value) => ({ value, label: value }));
  const selectedCategory = categories.some((item) => item.value === category) ? category : "";
  let request = db.from("leis").select("id,slug,titulo,nome_curto,codigo,categoria,ativo,status_publicacao,situacao_conferencia,ordem", { count: "exact" });
  const normalized = query.trim().slice(0, 120).replace(/[%_,()]/g, " ").replace(/\s+/g, " ");
  if (normalized) request = request.or(`slug.ilike.%${normalized}%,titulo.ilike.%${normalized}%,nome_curto.ilike.%${normalized}%,codigo.ilike.%${normalized}%`);
  const persistedConference = adminLawConferenceStatus(selectedConference);
  if (persistedConference) request = request.eq("situacao_conferencia", persistedConference);
  if (selectedCategory) request = request.eq("categoria", selectedCategory);
  if (selectedProduct) {
    const links = await db.from("produto_leis").select("lei_id").eq("produto_id", selectedProduct.id);
    if (links.error) throw new Error("Não foi possível carregar as leis do edital ou combo.");
    const lawIds = [...new Set((links.data ?? []).map((link) => Number(link.lei_id)).filter(Number.isInteger))];
    if (!lawIds.length) return { laws: [], total: 0, page: 1, pages: 1, conference: selectedConference, products, selectedProduct, categories, selectedCategory };
    request = request.in("id", lawIds);
  }
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 25, 1), 100);
  const rows: AdminLaw[] = [];
  const batchSize = 500;
  request = request.order("ordem").order("titulo").order("id");
  let total = 0;
  for (let offset = 0; ; offset += batchSize) {
    const result = await request.range(offset, offset + batchSize - 1);
    if (result.error) throw new Error("Não foi possível carregar as leis.");
    rows.push(...(result.data ?? []) as AdminLaw[]);
    total = result.count ?? rows.length;
    if (rows.length >= total || !result.data?.length) break;
  }
  rows.sort(compareAdminLaws);
  const pages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(Math.trunc(page) || 1, 1), pages);
  return { laws: rows.slice((safePage - 1) * safeLimit, safePage * safeLimit), total, page: safePage, pages, conference: selectedConference, products, selectedProduct, categories, selectedCategory };
}

/** Leis adjacentes no recorte fixado para a conferência editorial. */
export async function getAdminLawContextNavigation({ lawId, query = "", conference = "todas", productId = "", category = "" }: { lawId: number; query?: string; conference?: string; productId?: string; category?: string }) {
  await requireAdmin();
  const result = await listAdminLawCenterLaws({ query, conference, productId, category, limit: 100 });
  const remaining = await Promise.all(Array.from({ length: result.pages - 1 }, (_, index) => listAdminLawCenterLaws({ query, conference, productId, category, limit: 100, page: index + 2 })));
  const laws = [result, ...remaining].flatMap((page) => page.laws);
  const position = laws.findIndex((law) => law.id === lawId);
  return {
    previous: position > 0 ? laws[position - 1] : null,
    next: position >= 0 && position < laws.length - 1 ? laws[position + 1] : null,
    total: result.total,
    selectedProduct: result.selectedProduct,
    selectedCategory: result.selectedCategory,
  };
}

export async function getAdminLawBySlug(slug: string) {
  await requireAdmin();
  if (!/^[a-z0-9-]{1,160}$/.test(slug)) return null;
  const result = await getSupabaseServerClient().from("leis").select("*").eq("slug", slug).maybeSingle();
  if (result.error) throw new Error("Não foi possível carregar a lei.");
  return result.data as AdminLaw | null;
}

export async function getAdminLawOverview(lawId: number) {
  await requireAdmin();
  const db = getSupabaseServerClient();
  const resources = [
    ["structure", db.from("law_structure").select("id", { count: "exact", head: true }).eq("lei_id", lawId).eq("ativo", true)],
    ["questions", db.from("questions").select("id", { count: "exact", head: true }).eq("lei_id", lawId).eq("ativo", true)],
    ["scopes", db.from("recortes_leis").select("id", { count: "exact", head: true }).eq("lei_id", lawId).eq("ativo", true)],
    ["audios", db.from("legiscast_audios").select("id", { count: "exact", head: true }).eq("lei_id", lawId).eq("ativo", true)],
    ["materials", db.from("materiais_leis").select("id", { count: "exact", head: true }).eq("lei_id", lawId).eq("ativo", true)],
  ] as const;
  const results = await Promise.all(resources.map(([, request]) => request));
  if (results.some((result) => result.error)) throw new Error("Não foi possível carregar o resumo da lei.");
  return Object.fromEntries(resources.map(([key], index) => [key, results[index].count ?? 0])) as Record<(typeof resources)[number][0], number>;
}

export async function getAdminLawOverviewChecks(lawId: number) {
  await requireAdmin();
  const result = await getSupabaseServerClient().from("admin_law_overview_checks").select("item").eq("lei_id", lawId);
  if (result.error) throw new Error("Não foi possível carregar as marcações administrativas.");
  return (result.data ?? []).map((row) => String(row.item)).filter((item): item is "estrutura" | "materiais" | "legiscast" | "anki" | "questoes" => ["estrutura", "materiais", "legiscast", "anki", "questoes"].includes(item));
}

export async function getAdminLawStructure(lawId: number) {
  await requireAdmin();
  const result = await getSupabaseServerClient().from("law_structure").select("id,lei_id,parent_id,tipo,nome,ordem,pdf_page,ativo").eq("lei_id", lawId).eq("ativo", true).order("ordem").order("id");
  if (result.error) throw new Error("Não foi possível carregar a estrutura da lei.");
  return result.data ?? [];
}
