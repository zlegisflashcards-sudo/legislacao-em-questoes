import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("página comercial de produto", () => {
  const source = readFileSync("app/leisflashcards/[slug]/page.tsx", "utf8");

  it("consulta produto e leis vinculadas no banco", () => {
    expect(source).toContain('from("produtos")');
    expect(source).toContain('from("produto_leis")');
    expect(source).toContain('leis(id,slug,titulo,nome_curto,ativo,status_publicacao,acesso_gratuito,categoria)');
    expect(source).toContain("activeQuestionCountsBySlug");
    expect(source).not.toContain('from("materiais_leis")');
    expect(source).toContain('export const dynamic = "force-dynamic"');
    expect(source).toContain('titulo: lei?.titulo || lei?.nome_curto || "Lei não identificada"');
  });

  it("inclui slugs de produtos ativos na rota comercial sem depender do Sheets", () => {
    expect(source).toContain("let slugsProdutos: string[] = []");
    expect(source).toContain("return slugsProdutos.map");
  });

  it("usa apenas checkout cadastrado e preserva o fallback da página anterior", () => {
    expect(source).toContain("produto.hotmartUrl");
    expect(source).toContain("Link de aquisição indisponível");
    expect(source).toContain("if (produto)");
  });

  it("usa somente o vídeo próprio como vitrine e concentra a aquisição em um card", () => {
    expect(source).toContain("video_demo_url");
    expect(source).toContain("const video = produto.videoDemoUrl ? getYoutubeEmbedUrl(produto.videoDemoUrl) : null");
    expect(source).not.toContain("const selectedVideoUrl");
    expect(source).not.toContain("videoUrl={videoUrl}");
    expect(source).toContain("<PurchaseCard hotmartUrl={produto.hotmartUrl} preco={produto.preco} />");
    expect(source).toContain("Acesso completo");
    expect(source).toContain("Adquirir agora");
    expect(source).toContain("Compra segura pela Hotmart");
    expect(source).toContain("Link de aquisição indisponível no momento.");
    expect(source).toContain("formatProductPrice(preco)");
    const productPage = source.slice(source.indexOf("async function PaginaProduto"));
    expect(productPage).not.toContain("Adquirir (garantia Hotmart)");
    expect(source).toContain("Vídeo do produto:");
    expect(source).toContain('const isLeiAvulsa = produto.tipoProduto === "lei_avulsa"');
    expect(source).toContain('select("id,slug,nome,descricao,hotmart_url,preco,video_demo_url,tipo_produto,records_enabled")');
  });

  it("substitui aquisição por cadastro e CTA de estudo apenas no produto gratuito", () => {
    expect(source).toContain("produto.freeStudyHref ? <FreeProductCard");
    expect(source).toContain("Cadastre-se para acessar gratuitamente");
    expect(source).toContain("Estudar grátis");
    expect(source).toContain("<FreeStudyLink studyHref={studyHref}");
    expect(source).toContain("Ver Constituição completa");
    expect(source).toContain('produto.slug === "cf0800" && produto.freeScope && avulsa?.slug === "cf"');
  });

  it("mostra a projeção estrutural somente para vínculo avulso consistente", () => {
    expect(source).toContain('select("lei_id,ordem,recorte_id,leis(id,slug,titulo,nome_curto,ativo,status_publicacao,acesso_gratuito,categoria)")');
    expect(source).toContain('tipo_produto');
    expect(source).toContain("loadPublicLawContentTree");
    expect(source).toContain("loadPublicLawCommercialSummary");
    expect(source).toContain("recorteId: avulsa.recorteId");
    expect(source).toContain("produto.leis.length === 1");
    expect(source).toContain("Conteúdo disponível nesta lei");
    expect(source).toContain("🎧 = Possui LegisCast");
    expect(source.indexOf("Conteúdo incluído")).toBeLessThan(source.indexOf("Conteúdo disponível nesta lei"));
  });

  it("acrescenta estado e módulos apenas para a lei avulsa validada", () => {
    expect(source).toContain("<LegislationState summary={commercialSummary} />");
    expect(source).toContain("<LawModules summary={commercialSummary} />");
    expect(source).toContain("Estado da legislação");
    expect(source).toContain("Disponibilidade do conteúdo");
    expect(source).toContain('min-h-full bg-[#171a21]');
  });

  it("abre cada lei de combo ou edital na rota reutilizável da própria lei", () => {
    expect(source).toContain("isCompositeLawProduct(produto.tipoProduto)");
    expect(source).toContain("packageLawDetailHref(produto.slug, lei.slug)");
    expect(source).toContain("isProdutoComposto && lawHref");
  });

  it("a página sem venda monta a vitrine integral sem renderizar aquisição ou estudo", () => {
    const details = source.slice(source.indexOf("async function PaginaLeiNoPacote"), source.indexOf("async function PaginaProduto"));
    expect(details).toContain("Disponível no pacote do edital");
    expect(details).toContain("loadPublicLawContentTree({ lawId: details.lawId })");
    expect(details).not.toMatch(/PurchaseCard|FreeProductCard|recorteId|hotmartUrl|preco|Adquirir|download/i);
  });

  it("exibe a sala de Records apenas quando o produto a mantém habilitada", () => {
    expect(source).toContain('const recordsEnabled = "records_enabled" in produto.data && produto.data.records_enabled === true');
    expect(source).toContain('href={`/recordes/${encodeURIComponent(produto.slug)}`}');
    expect(source).toContain("🏆 Sala de Records →");
  });

  it("mantém a rota comercial disponível enquanto a coluna de vídeo não foi aplicada", () => {
    expect(source).toContain("const produtoComPreco = produtoComVideo.error");
    expect(source).toContain("const produto = produtoComPreco.error");
    expect(source).toContain('select("id,slug,nome,descricao,hotmart_url,tipo_produto")');
  });

  it("resolve produtos do banco antes do fallback de legislação", () => {
    expect(source.indexOf("const produto = await carregarProdutoCatalogo(slug)")).toBeLessThan(
      source.lastIndexOf("const legislacoes = await withActiveQuestionCounts(await getLegislacoes())"),
    );
  });
});
