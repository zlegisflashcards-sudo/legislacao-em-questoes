import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { loadPackageLawDetails, packageLawDetailHref } from "@/lib/package-law-details";
import {
  encontrarLegislacaoPorSlug,
  getVadeMecumHotmartUrl,
  getLegislacoes,
  getYoutubeEmbedUrl,
  isVadeMecum,
  type StatusAtualizacao,
} from "@/lib/legislacoes";
import { siteConfig } from "@/lib/site-config";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { activeQuestionCountsBySlug } from "@/lib/question-counts-server";
import { mainQuestions, mainStructure } from "@/lib/questions-main-server";
import { descendantsForScope } from "@/lib/law-question-scope-resolution";
import { studyQuestionsInScope } from "@/lib/tjsp-question-article-filter";
import { withActiveQuestionCounts } from "@/lib/legislation-question-counts-server";
import { PublicLawContentTree } from "@/components/public-law-content-tree";
import { loadPublicLawCommercialSummary, loadPublicLawContentTree, type PublicLawCommercialSummary } from "@/lib/public-law-content-tree-server";
import { isCompositeLawProduct } from "@/lib/product-types";
import { formatProductPrice } from "@/lib/product-price";

import { FreeStudyLink } from "@/components/free-study-link";
import { freeProductDetailHref, validProductScopeId, type FreeProductLaw } from "@/lib/free-product-detail";

// As quantidades comerciais dos materiais podem ser atualizadas pelo painel.
// A página deve consultar o estado atual, em vez do snapshot do build.
export const dynamic = "force-dynamic";

type LegislacaoPageProps = {
  params: Promise<{
    slug: string;
  }>;
  searchParams?: Promise<{ pacote?: string | string[] }>;
};

const siteUrl = new URL(
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.legisflashcards.com.br",
);

type ProdutoCatalogo = {
  slug: string;
  tipoProduto: string;
  nome: string;
  descricao: string | null;
  hotmartUrl: string | null;
  preco: number | null;
  videoDemoUrl: string | null;
  recordsEnabled: boolean;
  freeStudyHref: string | null;
  freeScope: boolean;
  leis: Array<{ id: number; slug: string | null; titulo: string; flashcards: number | null; recorteId: string | null; emBreve: boolean }>;
  totalFlashcards: number | null;
  upsells: Array<{ slug: string; nome: string; tipo: string; preco: number | null }>;
};

async function carregarProdutoCatalogo(slug: string): Promise<ProdutoCatalogo | null> {
  try {
    const supabase = getSupabaseServerClient();
    const produtoComVideo = await supabase
      .from("produtos")
      .select("id,slug,nome,descricao,hotmart_url,preco,video_demo_url,tipo_produto,records_enabled")
      .eq("slug", slug)
      .eq("ativo", true)
      .maybeSingle();
    const produtoComPreco = produtoComVideo.error
      ? await supabase
          .from("produtos")
          .select("id,slug,nome,descricao,hotmart_url,preco,tipo_produto,records_enabled")
          .eq("slug", slug)
          .eq("ativo", true)
          .maybeSingle()
      : produtoComVideo;
    const produto = produtoComPreco.error
      ? await supabase
          .from("produtos")
          .select("id,slug,nome,descricao,hotmart_url,tipo_produto")
          .eq("slug", slug)
          .eq("ativo", true)
          .maybeSingle()
      : produtoComPreco;
    if (produto.error || !produto.data) return null;

    const vinculos = await supabase
      .from("produto_leis")
      .select("lei_id,ordem,recorte_id,leis(id,slug,titulo,nome_curto,ativo,status_publicacao,acesso_gratuito,categoria)")
      .eq("produto_id", produto.data.id)
      .order("ordem");
    if (vinculos.error) return null;
    const accessLinks: FreeProductLaw[] = (vinculos.data ?? []).map((link) => {
      const law = Array.isArray(link.leis) ? link.leis[0] : link.leis;
      return { lawId: Number(link.lei_id), slug: typeof law?.slug === "string" ? law.slug : "",
        recorteId: link.recorte_id, published: law?.ativo === true && law.status_publicacao === "ativa",
        lawFree: law?.acesso_gratuito === true };
    });
    const activeAccessLinks = accessLinks.filter((link) => link.published && link.slug);
    const accessLaw = produto.data.tipo_produto === "lei_avulsa" && activeAccessLinks.length === 1 ? activeAccessLinks[0] : null;
    const scope = accessLaw && validProductScopeId(accessLaw.recorteId)
      ? await supabase.from("recortes_leis").select("id,lei_id,ativo,status_publicacao,acesso_gratuito")
        .eq("id", accessLaw.recorteId).eq("lei_id", accessLaw.lawId).eq("ativo", true)
        .eq("status_publicacao", "ativa").eq("acesso_gratuito", true).maybeSingle()
      : null;
    const freeStudyHref = freeProductDetailHref(produto.data.tipo_produto, accessLinks, scope?.error ? null : scope?.data ?? null);
    const freeScope = Boolean(freeStudyHref && accessLaw?.recorteId !== null);
    const lawSlugById = new Map<number, string>();
    for (const vinculo of vinculos.data ?? []) {
      const lei = Array.isArray(vinculo.leis) ? vinculo.leis[0] : vinculo.leis;
      if (lei?.slug) lawSlugById.set(Number(vinculo.lei_id), lei.slug);
    }
    const countsBySlug = await activeQuestionCountsBySlug([...lawSlugById.values()]);
    const recorteIds = [...new Set((vinculos.data ?? []).flatMap((vinculo) => typeof vinculo.recorte_id === "string" ? [vinculo.recorte_id] : []))];
    const scopeStatuses = recorteIds.length
      ? await supabase.from("recortes_leis").select("id,status_publicacao,artigos_filtro").in("id", recorteIds)
      : { data: [], error: null };
    const soonScopeIds = new Set((scopeStatuses.data ?? []).filter((item) => item.status_publicacao === "em_breve").map((item) => String(item.id)));
    const articleFilterByScopeId = new Map((scopeStatuses.data ?? []).map((item) => [String(item.id), item.artigos_filtro]));
    const flashcardsByRecorteId = new Map<string, number>();
    if (recorteIds.length) {
      const recorteLinks = await supabase
        .from("recortes_leis_estrutura")
        .select("recorte_id,structure_id,lei_id")
        .in("recorte_id", recorteIds);
      if (!recorteLinks.error) {
        const recortesByLawId = new Map<number, string[]>();
        const structureIdsByRecorteId = new Map<string, number[]>();
        for (const link of recorteLinks.data ?? []) {
          const recorteId = String(link.recorte_id);
          const lawId = Number(link.lei_id);
          recortesByLawId.set(lawId, [...(recortesByLawId.get(lawId) ?? []), recorteId]);
          structureIdsByRecorteId.set(recorteId, [...(structureIdsByRecorteId.get(recorteId) ?? []), Number(link.structure_id)]);
        }
        const scopedLaws = await Promise.all([...recortesByLawId.keys()].map(async (lawId) => {
          const [questions, structure] = await Promise.all([mainQuestions(lawId), mainStructure(lawId)]);
          return { lawId, questions, structure };
        }));
        for (const { lawId, questions, structure } of scopedLaws) {
          for (const recorteId of new Set(recortesByLawId.get(lawId) ?? [])) {
            const structureIds = descendantsForScope(structure, structureIdsByRecorteId.get(recorteId) ?? []);
            flashcardsByRecorteId.set(recorteId, studyQuestionsInScope(questions, structureIds, lawId, recorteId, articleFilterByScopeId.get(recorteId)).length);
          }
        }
      }
    }
    const leis = (vinculos.data ?? []).map((vinculo) => {
      const lei = Array.isArray(vinculo.leis) ? vinculo.leis[0] : vinculo.leis;
      const leiId = Number(vinculo.lei_id);
      const recorteId = vinculo.recorte_id == null ? null : String(vinculo.recorte_id);
      return {
        id: leiId,
        slug: typeof lei?.slug === "string" ? lei.slug : null,
        titulo: lei?.titulo || lei?.nome_curto || "Lei não identificada",
        flashcards: recorteId ? flashcardsByRecorteId.get(recorteId) ?? null : countsBySlug.get(lawSlugById.get(leiId) ?? "") ?? 0,
        recorteId,
        emBreve: lei?.status_publicacao === "em_breve" || (recorteId !== null && soonScopeIds.has(recorteId)),
      };
    });
    const totalFlashcards = leis.length
      ? leis.reduce((total, lei) => total + (lei.flashcards ?? 0), 0)
      : null;
    const videoDemoUrl =
      "video_demo_url" in produto.data && typeof produto.data.video_demo_url === "string"
        ? produto.data.video_demo_url
        : null;
    const rawPrice = "preco" in produto.data ? produto.data.preco : null;
    const preco = typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : typeof rawPrice === "string" && /^\d+(?:\.\d{1,2})?$/.test(rawPrice) ? Number(rawPrice) : null;
    const recordsEnabled = "records_enabled" in produto.data && produto.data.records_enabled === true;
    let upsells: ProdutoCatalogo["upsells"] = [];
    if (produto.data.tipo_produto === "lei_avulsa") {
      const saved = await supabase.from("produto_upsells").select("recomendado_id,ordem").eq("produto_id", produto.data.id).order("ordem");
      const ids = (saved.data ?? []).map((item) => String(item.recomendado_id));
      if (!saved.error && ids.length) {
        const recommended = await supabase.from("produtos").select("id,slug,nome,tipo_produto,preco").in("id", ids).eq("ativo", true).in("tipo_produto", ["edital", "combo"]);
        const byId = new Map((recommended.data ?? []).map((item) => [String(item.id), item]));
        upsells = ids.flatMap((id) => { const item = byId.get(id); if (!item?.slug || !item.nome) return []; const price = Number(item.preco); return [{ slug: String(item.slug), nome: String(item.nome), tipo: String(item.tipo_produto), preco: item.preco != null && Number.isFinite(price) && price >= 0 ? price : null }]; });
      }
    }
    return {
      slug: typeof produto.data.slug === "string" ? produto.data.slug : slug,
      tipoProduto: produto.data.tipo_produto,
      nome: produto.data.nome,
      descricao: produto.data.descricao,
      hotmartUrl: produto.data.hotmart_url,
      preco,
      videoDemoUrl,
      recordsEnabled,
      freeStudyHref,
      freeScope,
      leis,
      totalFlashcards,
      upsells,
    };
  } catch {
    return null;
  }
}

function getStatusAtualizacaoVisual(status: StatusAtualizacao) {
  const visuals = {
    Atualizado: {
      label: "Atualizado",
      valuePrefix: "",
      cardClass:
        "rounded-lg border border-[#ABEFC6] bg-[#ECFDF3] p-5 text-[#067647] shadow-[0_18px_45px_rgba(0,0,0,0.18)]",
    },
    "Em produção": {
      label: "Em produção",
      valuePrefix: "Previsão: ",
      cardClass:
        "rounded-lg border border-[#B2DDFF] bg-[#EFF8FF] p-5 text-[#175CD3] shadow-[0_18px_45px_rgba(0,0,0,0.18)]",
    },
    "Em atualização": {
      label: "Em atualização",
      valuePrefix: "Previsão: ",
      cardClass:
        "rounded-lg border border-[#FEDF89] bg-[#FFFAEB] p-5 text-[#B54708] shadow-[0_18px_45px_rgba(0,0,0,0.18)]",
    },
    Indisponível: {
      label: "Produção planejada",
      valuePrefix: "Previsão: ",
      cardClass:
        "rounded-lg border border-[#EAECF0] bg-[#F9FAFB] p-5 text-[#344054] shadow-[0_18px_45px_rgba(0,0,0,0.18)]",
    },
  } satisfies Record<
    StatusAtualizacao,
    {
      label: string;
      valuePrefix: string;
      cardClass: string;
    }
  >;

  return visuals[status];
}

export async function generateStaticParams() {
  let slugsProdutos: string[] = [];

  try {
    const { data } = await getSupabaseServerClient()
      .from("produtos")
      .select("slug")
      .eq("ativo", true)
      .not("slug", "is", null);
    slugsProdutos = (data ?? [])
      .map((produto) => produto.slug)
      .filter((slug): slug is string => Boolean(slug));
  } catch {
    // A página continua disponível para as leis já conhecidas quando o catálogo não está acessível no build.
  }

  return slugsProdutos.map((slug) => ({ slug }));
}

function criarMetadataComercial({
  slug,
  nome,
  descricao,
}: {
  slug: string;
  nome: string;
  descricao: string;
}): Metadata {
  const title = `${nome} | LegisFlashcards`;
  const url = new URL(`/leisflashcards/${slug}`, siteUrl).toString();

  return {
    title,
    description: descricao,
    openGraph: {
      title,
      description: descricao,
      url,
      siteName: "LegisFlashcards",
      type: "website",
    },
    twitter: {
      card: "summary",
      title,
      description: descricao,
    },
  };
}

export async function generateMetadata({
  params,
}: LegislacaoPageProps): Promise<Metadata> {
  const { slug } = await params;
  const produto = await carregarProdutoCatalogo(slug);

  if (produto) {
    return criarMetadataComercial({
      slug,
      nome: produto.nome,
      descricao:
        produto.descricao ||
        "Material de legislação em flashcards para concursos.",
    });
  }

  const legislacao = encontrarLegislacaoPorSlug(await getLegislacoes(), slug);

  if (!legislacao) {
    return {
      title: "LegisFlashcards",
      description: "Materiais de legislação organizados para concursos.",
    };
  }

  return criarMetadataComercial({
    slug: legislacao.slug,
    nome: legislacao.nome,
    descricao:
      legislacao.descricaoCurta ||
      "Material de legislação em flashcards para concursos.",
  });
}

export default async function LegislacaoPage({ params, searchParams }: LegislacaoPageProps) {
  const { slug } = await params;
  const pacote = (await searchParams)?.pacote;
  if (pacote !== undefined) {
    if (typeof pacote !== "string") notFound();

    const details = await loadPackageLawDetails({ packageSlug: pacote, lawSlug: slug });
    if (!details) notFound();

    // Only a confirmed offer for this law can override the details-only page.
    if (details.standaloneSlug) {
      redirect(`/leisflashcards/${encodeURIComponent(details.standaloneSlug)}`);
    }
    return <PaginaLeiNoPacote details={details} />;
  }

  const produto = await carregarProdutoCatalogo(slug);

  if (produto) {
    return <PaginaProduto produto={produto} />;
  }

  const legislacoes = await withActiveQuestionCounts(await getLegislacoes());
  const legislacao = encontrarLegislacaoPorSlug(legislacoes, slug);

  if (!legislacao) {
    notFound();
  }

  if (isVadeMecum(legislacao)) {
    const hotmartUrl = getVadeMecumHotmartUrl(legislacao);

    if (hotmartUrl) {
      redirect(hotmartUrl);
    }

    notFound();
  }

  const youtubeEmbedUrl = getYoutubeEmbedUrl(legislacao.youtubeUrl);
  const statusAtualizacaoVisual = getStatusAtualizacaoVisual(
    legislacao.statusAtualizacao,
  );
  const nomeLegislacao = legislacao.nome || "Legislação não identificada";
  const slugLegislacao = legislacao.slug || "sem-slug";
  const reportarAtualizacaoSubject = encodeURIComponent(
    `Atualização reportada — ${nomeLegislacao} | ${slugLegislacao}`,
  );
  const reportarAtualizacaoBody = encodeURIComponent(
    "Alteração legislativa identificada:\n\nFonte ou link oficial:\n\nObservações:\n",
  );
  const reportarAtualizacaoUrl = `mailto:zlegisflashcards@gmail.com?subject=${reportarAtualizacaoSubject}&body=${reportarAtualizacaoBody}`;

  return (
    <div className="bg-[#171a21]">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-5 py-10 sm:px-6 sm:py-14">
        <div className="space-y-4">
          <a
            href="/"
            className="text-sm font-semibold text-slate-300 hover:text-blue-300"
          >
            ← Voltar para a Home
          </a>

          <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
            <div className="space-y-3">
              <p className="text-sm font-semibold uppercase tracking-wide text-blue-300">
                {legislacao.categoria}
              </p>
              <h1 className="text-4xl font-bold leading-tight text-white sm:text-5xl">
                {legislacao.nome}
              </h1>
              <p className="max-w-2xl text-lg leading-8 text-slate-200">
                {legislacao.descricaoCurta}
              </p>
            </div>

            <div className="rounded-lg border border-blue-200/30 bg-white p-6 shadow-[0_22px_55px_rgba(0,0,0,0.32)]">
              <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                {legislacao.unidade}
              </p>
              <p className="mt-3 text-4xl font-black text-[#062a5f] sm:text-5xl">
                + de {legislacao.quantidadeFlashcards}
              </p>
            </div>
          </div>
        </div>

        <section>
          <div className="overflow-hidden rounded-lg border border-slate-700 bg-black shadow-[0_18px_45px_rgba(0,0,0,0.28)]">
            <iframe
              className="aspect-video w-full bg-black"
              src={youtubeEmbedUrl}
              title={`Vídeo: ${legislacao.nome}`}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
            />
          </div>
        </section>

        <section className="flex flex-col items-center rounded-lg bg-[#062a5f] p-6 text-center text-white shadow-[0_18px_45px_rgba(0,0,0,0.28)]">
          <a
            href={legislacao.hotmartUrl}
            className="inline-flex w-fit items-center justify-center rounded-lg bg-gradient-to-r from-[#062a5f] to-blue-600 px-8 py-5 text-base font-black text-white shadow-[0_18px_40px_rgba(37,99,235,0.42)] ring-1 ring-white/20 transition hover:scale-[1.02] hover:from-[#041d42] hover:to-blue-500 hover:shadow-[0_22px_50px_rgba(37,99,235,0.52)] sm:px-10 sm:text-lg"
          >
            Adquirir (garantia Hotmart)
          </a>
          <p className="mt-3 text-xs font-semibold text-blue-100">
            ✓ Pagamento seguro via Hotmart
          </p>
        </section>

        <section className="space-y-3">
          <p className="text-sm font-semibold uppercase tracking-wide text-blue-300">
            Última Alteração Legislativa
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className={`flex-1 ${statusAtualizacaoVisual.cardClass}`}>
              <p className="text-xs font-bold uppercase tracking-wide">
                {statusAtualizacaoVisual.label}
              </p>
              <p className="mt-2 text-base font-bold">
                {statusAtualizacaoVisual.valuePrefix}
                {legislacao.ultimaAlteracaoLegislativa}
              </p>
            </div>
            <a
              href={reportarAtualizacaoUrl}
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-orange-300 bg-orange-50 px-5 py-3 text-sm font-bold text-orange-700 shadow-sm transition hover:border-orange-400 hover:bg-orange-100 hover:text-orange-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 sm:self-stretch"
            >
              🚨 Reportar atualização
            </a>
          </div>

          <details className="group mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800 shadow-[0_14px_34px_rgba(0,0,0,0.2)] transition open:border-blue-200 open:shadow-[0_20px_48px_rgba(0,0,0,0.28)]">
            <summary className="flex cursor-pointer list-none items-center gap-4 px-5 py-5 transition hover:bg-blue-50/80 marker:hidden sm:px-6">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#062a5f] text-lg font-black text-white shadow-sm">
                ?
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-black leading-snug text-[#062a5f] sm:text-lg">
                  Como saber se meus flashcards estão atualizados?
                </span>
              </span>
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-xl font-bold text-[#062a5f] transition group-open:bg-[#062a5f] group-open:text-white">
                <span className="group-open:hidden" aria-hidden="true">
                  +
                </span>
                <span className="hidden group-open:inline" aria-hidden="true">
                  −
                </span>
              </span>
            </summary>

            <div className="space-y-7 border-t border-slate-200 bg-slate-50/70 px-5 py-6 sm:px-6 sm:py-7">
              <div className="space-y-3">
              <p className="leading-7 text-slate-700">
                Compare a alteração legislativa exibida no topo do seu
                flashcard com a Última Alteração Legislativa informada nesta
                página.
              </p>
              <p className="font-bold leading-7 text-slate-900">
                Se ambas forem iguais, seus flashcards já estão atualizados.
              </p>
            </div>

            <div className="space-y-4">
              <h2 className="text-xl font-black text-[#062a5f] sm:text-2xl">
                Meu flashcard está desatualizado. Como atualizar?
              </h2>
              <p className="leading-7 text-slate-700">
                Se o seu flashcard indicar uma alteração legislativa diferente
                da exibida acima, siga estes passos:
              </p>
              <ol className="list-decimal space-y-3 pl-6 leading-7 text-slate-700 marker:font-bold marker:text-[#062a5f]">
                <li>Exclua o deck desatualizado do Anki.</li>
                <li>
                  Acesse &quot;Legis Questões&quot; no site da
                  LegisFlashcards.
                </li>
                <li>Baixe a versão mais recente dos flashcards.</li>
                <li>
                  Importe o novo arquivo no Anki conforme o passo a passo
                  ensinado no curso.
                </li>
              </ol>
            </div>

            <div className="rounded-lg border border-amber-300 bg-amber-50 p-5 text-amber-900">
              <p className="font-black">Importante:</p>
              <p className="mt-2 leading-7">
                Para evitar conflitos e manter seu material sincronizado com a
                versão mais recente, sempre remova a versão antiga antes de
                importar a nova.
              </p>
            </div>

            <a
              href={siteConfig.links.minhasLeis}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[#062a5f] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#041d42] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 sm:w-auto"
            >
              Acessar Legis Questões
            </a>
            </div>
          </details>
        </section>

      </div>
    </div>
  );
}

async function PaginaLeiNoPacote({ details }: { details: NonNullable<Awaited<ReturnType<typeof loadPackageLawDetails>>> }) {
  // The catalog shows the whole law's public structure, not any paid study material.
  const [contentTree, commercialSummary] = details.showPublicContent ? await Promise.all([
    loadPublicLawContentTree({ lawId: details.lawId }),
    loadPublicLawCommercialSummary({ lawId: details.lawId }),
  ]) : [null, null];
  return <div className="min-h-full bg-[#171a21] text-white">
    <div className="mx-auto flex max-w-6xl flex-col gap-8 px-5 py-10 sm:px-6 sm:py-14">
      <a href={`/leisflashcards/${encodeURIComponent(details.packageSlug)}`} className="text-sm font-semibold text-slate-300 hover:text-blue-300">← Voltar para {details.packageName}</a>
      <div className="space-y-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-blue-300">Legis Flashcards</p>
        <h1 className="text-4xl font-bold leading-tight sm:text-5xl">{details.lawTitle}</h1>
        <p className="font-semibold text-blue-200">{details.showPublicContent ? "Disponível no pacote do edital" : "Em breve no pacote do edital"}</p>
      </div>
      {commercialSummary ? <><LegislationState summary={commercialSummary} /><LawModules summary={commercialSummary} /></> : null}
      {contentTree ? <PublicLawContentTree tree={contentTree} /> : null}
    </div>
  </div>;
}

async function PaginaProduto({ produto }: { produto: ProdutoCatalogo }) {
  const video = produto.videoDemoUrl ? getYoutubeEmbedUrl(produto.videoDemoUrl) : null;
  const isLeiAvulsa = produto.tipoProduto === "lei_avulsa";
  const isProdutoComposto = isCompositeLawProduct(produto.tipoProduto);
  const avulsa = isLeiAvulsa && produto.leis.length === 1 && produto.leis[0].slug ? produto.leis[0] : null;
  const [contentTree, commercialSummary] = avulsa ? await Promise.all([
    loadPublicLawContentTree({ lawId: avulsa.id, recorteId: avulsa.recorteId }),
    loadPublicLawCommercialSummary({ lawId: avulsa.id, recorteId: avulsa.recorteId }),
  ]) : [null, null];
  const resumoLeis = produto.leis.length > 1
    ? `${produto.leis.length} leis${produto.totalFlashcards !== null ? ` · ${produto.totalFlashcards.toLocaleString("pt-BR")} flashcards` : ""}`
    : null;
  return <div className="min-h-full bg-[#171a21] text-white">
    <div className="mx-auto flex max-w-6xl flex-col gap-8 px-5 py-10 sm:px-6 sm:py-14">
      <a href="/" className="text-sm font-semibold text-slate-300 hover:text-blue-300">← Voltar para a Home</a>
      <section className="space-y-5">
        <div className="space-y-5">
          {produto.recordsEnabled ? (
            <a
              href={`/recordes/${encodeURIComponent(produto.slug)}`}
              className="inline-flex text-sm font-semibold uppercase tracking-wide text-blue-300 transition hover:text-blue-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300"
            >
              🏆 Sala de Records →
            </a>
          ) : (
            <p className="text-sm font-semibold uppercase tracking-wide text-blue-300">Legis Flashcards</p>
          )}
          <h1 className="text-4xl font-bold leading-tight sm:text-5xl">{produto.nome}</h1>
          {avulsa && commercialSummary ? <LegislationState summary={commercialSummary} /> : null}
          {produto.descricao ? <p className="max-w-2xl text-lg leading-8 text-slate-200">{produto.descricao}</p> : null}
          {video ? <div className="overflow-hidden rounded-lg border border-slate-700 bg-black shadow-[0_18px_45px_rgba(0,0,0,0.28)]"><iframe className="aspect-video w-full" src={video} title={`Vídeo do produto: ${produto.nome}`} allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen /></div> : null}
          {produto.freeStudyHref ? <FreeProductCard studyHref={produto.freeStudyHref} fullCf={produto.slug === "cf0800" && produto.freeScope && avulsa?.slug === "cf"} /> : <PurchaseCard slug={produto.slug} hotmartUrl={produto.hotmartUrl} preco={produto.preco} />}
        </div>
      </section>
      {avulsa && commercialSummary && !produto.freeScope ? <LawModules summary={commercialSummary} /> : null}
      <section className="space-y-5"><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm font-semibold uppercase tracking-wide text-blue-300">Conteúdo incluído</p><h2 className="mt-1 text-2xl font-black">Leis do produto</h2></div>{!isLeiAvulsa && resumoLeis ? <p className="font-black text-slate-200">{resumoLeis}</p> : null}</div>
        {produto.leis.length ? <div className="grid gap-3 sm:grid-cols-2">{produto.leis.map((lei) => {
          const lawHref = lei.slug ? packageLawDetailHref(produto.slug, lei.slug) : null;
          const content = <><div className="min-w-0"><h3 className="font-black">{lei.titulo}</h3>{lei.recorteId ? <span className="mt-2 inline-flex rounded-full bg-blue-100 px-2.5 py-1 text-xs font-black uppercase tracking-wide text-blue-900">{produto.freeScope ? "Recorte gratuito" : "Recorte de acordo com edital"}</span> : null}</div><span className="flex shrink-0 items-center gap-3">{lei.emBreve ? <span className="text-sm font-bold text-[#062a5f]">Em breve</span> : lei.flashcards !== null ? <span className="text-sm font-bold text-[#062a5f]">{lei.flashcards.toLocaleString("pt-BR")} flashcards</span> : null}{isProdutoComposto && lawHref ? <span className="text-xl font-black text-blue-700" aria-hidden="true">→</span> : null}</span></>;
          return isProdutoComposto && lawHref ? <a key={lei.id} href={lawHref} className="flex items-center justify-between gap-4 rounded-lg border border-slate-700 bg-white p-5 text-slate-950 transition hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300">{content}</a> : <article key={lei.id} className="flex items-center justify-between gap-4 rounded-lg border border-slate-700 bg-white p-5 text-slate-950">{content}</article>;
        })}</div> : <p className="rounded-lg border border-slate-700 bg-slate-900/70 p-5 text-slate-200">Este produto ainda não possui leis vinculadas.</p>}</section>
      {avulsa && contentTree ? <section className="space-y-4"><div><p className="text-sm font-semibold uppercase tracking-wide text-blue-300">Conteúdo disponível nesta lei</p><p className="mt-2 text-sm text-slate-300">🎧 = Possui LegisCast</p></div><PublicLawContentTree tree={contentTree} /></section> : null}
      {produto.upsells.length ? <section className="space-y-4"><div><p className="text-sm font-semibold uppercase tracking-wide text-blue-300">Amplie seus estudos</p><h2 className="mt-1 text-2xl font-black">Combos sugeridos</h2></div><div className="grid gap-3 sm:grid-cols-2">{produto.upsells.map((item) => <a key={item.slug} href={`/leisflashcards/${encodeURIComponent(item.slug)}`} className="flex items-center justify-between gap-4 rounded-lg border border-slate-700 bg-white p-5 text-slate-950 transition hover:border-blue-400 hover:bg-blue-50"><span><span className="text-xs font-bold uppercase text-blue-700">{item.tipo === "edital" ? "Edital" : "Combo"}</span><strong className="mt-1 block">{item.nome}</strong>{item.preco !== null ? <span className="mt-2 block text-sm text-slate-600">{formatProductPrice(item.preco)}</span> : null}</span><span aria-hidden="true" className="text-xl font-black text-blue-700">→</span></a>)}</div></section> : null}
    </div>
  </div>;
}

function LegislationState({ summary }: { summary: PublicLawCommercialSummary }) {
  const updated = summary.legislation.status === "updated";
  return <section className={`rounded-2xl border p-5 shadow-[0_14px_34px_rgba(0,0,0,0.18)] ${updated ? "border-emerald-300/40 bg-emerald-500/10" : "border-amber-300/40 bg-amber-500/10"}`} aria-labelledby="law-update-title">
    <p className="text-sm font-semibold uppercase tracking-wide text-blue-200">Estado da legislação</p>
    <h2 id="law-update-title" className={`mt-2 text-xl font-black ${updated ? "text-emerald-200" : "text-amber-200"}`}>{updated ? "✓ Legislação atualizada" : "⚠ Atualização pendente"}</h2>
    {summary.legislation.reference ? <p className="mt-2 text-sm text-slate-100">Última alteração: {summary.legislation.reference}</p> : null}
  </section>;
}

function FreeProductCard({ studyHref, fullCf }: { studyHref: string; fullCf: boolean }) {
  return <section className="rounded-2xl border border-emerald-400/40 bg-emerald-950/40 p-5 sm:p-6" aria-label="Acesso gratuito">
    <p className="text-lg font-black text-white">Cadastre-se para acessar gratuitamente</p>
    <p className="mt-2 text-sm text-emerald-50">Já tem conta? Entre para começar a estudar.</p>
    <FreeStudyLink studyHref={studyHref} className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-emerald-700 px-6 py-3 text-center font-black text-white transition hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 sm:w-auto">Estudar grátis</FreeStudyLink>
    {fullCf ? <p className="mt-4"><a href="/leisflashcards/cf" className="text-sm font-semibold text-emerald-100 underline underline-offset-4 hover:text-white">Ver Constituição completa</a></p> : null}
  </section>;
}

const carreirasPoliciaisOffer = {
  slug: "carreiras-policiais",
  checkoutUrl: "https://pay.hotmart.com/A108568604K",
  cashCents: 19_900,
  monthlyCents: 2_058,
  months: 12,
} as const;

function PurchaseCard({ slug, hotmartUrl, preco }: Pick<ProdutoCatalogo, "slug" | "hotmartUrl" | "preco">) {
  const formattedPrice = formatProductPrice(preco);
  const offer = carreirasPoliciaisOffer;
  // Não exibir parcela antiga se o preço ou o link comercial tiver mudado.
  const showInstallments =
    slug === offer.slug && preco === offer.cashCents / 100 && hotmartUrl === offer.checkoutUrl;
  const totalCents = offer.monthlyCents * offer.months;
  return <section className="rounded-2xl border border-slate-700 bg-slate-900/90 p-5 shadow-[0_18px_45px_rgba(0,0,0,0.28)] sm:p-6" aria-label="Aquisição do produto">
    <p className="text-xs font-bold uppercase tracking-wide text-blue-300">Acesso completo</p>
    {formattedPrice && showInstallments ? <div className="mt-3 space-y-2 border-b border-slate-700 pb-5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <p className="text-3xl font-black text-white sm:text-4xl">{formattedPrice}</p>
        <p className="text-sm font-semibold text-slate-300">à vista</p>
      </div>
      <div className="space-y-1 leading-6">
        <p className="text-base font-bold text-white">ou até {offer.months}× de {formatProductPrice(offer.monthlyCents / 100)} no cartão</p>
        <p className="text-sm text-slate-300">{offer.months} parcelas mensais. Total a prazo: {formatProductPrice(totalCents / 100)}. Acréscimo total: {formatProductPrice((totalCents - offer.cashCents) / 100)}.</p>
      </div>
    </div> : formattedPrice ? <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-slate-700 pb-5"><p className="text-3xl font-black text-white sm:text-4xl">{formattedPrice}</p><p className="text-sm font-semibold text-slate-300">Pagamento único</p></div> : null}
    <ul className="mt-5 grid gap-3 text-sm font-bold text-slate-100"><li className="flex items-center gap-3"><span className="text-emerald-400" aria-hidden="true">✓</span>Acesso vitalício</li><li className="flex items-center gap-3"><span className="text-emerald-400" aria-hidden="true">✓</span>Acesso ilimitado</li><li className="flex items-center gap-3"><span className="text-emerald-400" aria-hidden="true">✓</span>Material atualizado</li></ul>
    <div className="mt-5 rounded-xl bg-blue-950/70 p-4 text-sm text-blue-50"><p className="font-black">📩 Liberação do acesso</p><p className="mt-2 leading-6">Após a confirmação da compra, você receberá no e-mail cadastrado um link para liberar seu acesso à plataforma.</p></div>
    {hotmartUrl ? <><a href={hotmartUrl} className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-gradient-to-r from-blue-600 to-[#3567e8] px-6 py-3 text-center text-base font-black text-white shadow-[0_14px_30px_rgba(37,99,235,0.32)] transition hover:from-blue-500 hover:to-blue-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300">Adquirir agora <span className="ml-2" aria-hidden="true">→</span></a><p className="mt-4 text-center text-xs font-semibold text-slate-300">🛡️ Compra segura pela Hotmart</p></> : <p className="mt-4 text-sm font-semibold text-slate-300">Link de aquisição indisponível no momento.</p>}
  </section>;
}

function LawModules({ summary }: { summary: PublicLawCommercialSummary }) {
  const modules = [
    ["materiais", "PDF"],
    ["anki", "Anki"],
    ["legiscast", "LegisCast"],
    ["questoes", "Legis Questões"],
  ] as const;
  return <section className="rounded-2xl border border-blue-300/30 bg-slate-950/35 p-5 shadow-[0_14px_34px_rgba(0,0,0,0.18)]" aria-labelledby="law-modules-title">
      <p className="text-sm font-semibold uppercase tracking-wide text-blue-200">Módulos</p>
      <h2 id="law-modules-title" className="mt-2 text-xl font-black text-white">Disponibilidade do conteúdo</h2>
      <ul className="mt-4 grid gap-2 text-sm font-bold">{modules.map(([module, label]) => <li key={module} className="flex items-center gap-2"><span className={summary.modules[module] ? "text-emerald-300" : "text-blue-300"} aria-hidden="true">{summary.modules[module] ? "✓" : "◷"}</span><span>{label}{summary.modules[module] ? null : <span className="text-slate-300"> · Em produção</span>}</span></li>)}</ul>
  </section>;
}
