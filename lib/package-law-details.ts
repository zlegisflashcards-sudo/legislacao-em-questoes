import { isCompositeLawProduct } from "@/lib/product-types";
import { getSupabaseServerClient } from "@/lib/supabase-server";

type PackageLawDetails = {
  packageSlug: string;
  packageName: string;
  lawId: number;
  lawTitle: string;
  showPublicContent: boolean;
  standaloneSlug: string | null;
};

type ProductLink = {
  recorte_id: string | null;
  produtos: { slug: string; hotmart_url: string | null } | { slug: string; hotmart_url: string | null }[] | null;
};

function validSlug(value: string) {
  return /^[a-z0-9][a-z0-9_-]{0,159}$/i.test(value);
}

export function packageLawDetailHref(packageSlug: string, lawSlug: string) {
  return `/leisflashcards/${encodeURIComponent(lawSlug)}?pacote=${encodeURIComponent(packageSlug)}`;
}

export function findStandaloneSlug(links: ProductLink[], packageScopes: (string | null)[], lawSlug: string) {
  const eligible = links.flatMap(({ produtos, recorte_id }) => {
    const product = Array.isArray(produtos) ? produtos[0] : produtos;
    if (!product || !validSlug(product.slug) || !/^https?:\/\//i.test(product.hotmart_url?.trim() ?? "")) return [];
    if (recorte_id !== null && !packageScopes.includes(recorte_id)) return [];
    return [{ slug: product.slug, fullLaw: recorte_id === null }];
  });
  return eligible.find((item) => item.slug === lawSlug)?.slug
    ?? eligible.find((item) => item.fullLaw)?.slug
    ?? eligible[0]?.slug
    ?? null;
}

export async function loadPackageLawDetails({
  packageSlug,
  lawSlug,
}: {
  packageSlug: string;
  lawSlug: string;
}): Promise<PackageLawDetails | null> {
  if (!validSlug(packageSlug) || !validSlug(lawSlug) || packageSlug === lawSlug) return null;
  const db = getSupabaseServerClient();
  const [product, law] = await Promise.all([
    db.from("produtos").select("id,slug,nome,tipo_produto").eq("slug", packageSlug).eq("ativo", true).maybeSingle(),
    db.from("leis").select("id,titulo,nome_curto,ativo,status_publicacao").eq("slug", lawSlug).maybeSingle(),
  ]);
  if (product.error || law.error) throw new Error("Não foi possível carregar os detalhes do pacote.");
  if (!product.data || !law.data || !isCompositeLawProduct(product.data.tipo_produto)) return null;

  const showPublicContent = law.data.ativo === true && law.data.status_publicacao === "ativa";
  if (!showPublicContent && law.data.status_publicacao !== "em_breve") return null;

  const lawId = Number(law.data.id);
  if (!Number.isSafeInteger(lawId) || lawId <= 0) return null;
  const membership = await db.from("produto_leis").select("recorte_id").eq("produto_id", product.data.id).eq("lei_id", lawId);
  if (membership.error) throw new Error("Não foi possível confirmar o vínculo com o pacote.");
  if (!membership.data?.length) return null;

  const offers = showPublicContent ? await db.from("produto_leis").select("recorte_id,produtos!inner(slug,hotmart_url)")
    .eq("lei_id", lawId).eq("produtos.ativo", true).eq("produtos.tipo_produto", "lei_avulsa").order("produto_id") : { data: [], error: null };
  if (offers.error) throw new Error("Não foi possível conferir a venda avulsa.");
  return {
    packageSlug: product.data.slug,
    packageName: product.data.nome,
    lawId,
    lawTitle: law.data.titulo || law.data.nome_curto || "Lei não identificada",
    showPublicContent,
    standaloneSlug: findStandaloneSlug(offers.data, membership.data.map((link) => link.recorte_id), lawSlug),
  };
}
