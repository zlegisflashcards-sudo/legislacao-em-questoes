import Link from "next/link";
import { notFound } from "next/navigation";
import LegisBotPageClient from "@/app/legisbot/legisbot-page-client";
import { exigirAdministrador } from "@/lib/admin-auth";
import { getAdministrativeLegislativePreview } from "@/lib/admin-legislative-preview";
import { sanitizeLegalHtmlCore } from "@/lib/legisbot/sanitize-legal-html-core";

export const dynamic = "force-dynamic";

export default async function AdministrativeAnkiBlockPreview({ searchParams }: { searchParams: Promise<{ lei?: string; referencia?: string }> }) {
  await exigirAdministrador();
  const { lei = "", referencia = "" } = await searchParams;
  const slug = lei.trim().toLowerCase();
  if (!/^[a-z0-9_-]{1,50}$/.test(slug) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(referencia)) notFound();
  const preview = await getAdministrativeLegislativePreview(slug);
  const block = preview?.items.find((item) => item.id === referencia && item.status === "prepared" && item.legislation?.trim());
  if (!preview || !block?.legislation) notFound();
  const legislation = sanitizeLegalHtmlCore(block.legislation);
  return <main>
    <header style={{ padding: "1rem" }}>
      <Link href={`/admin/artigos/legisbot-preview?lei=${encodeURIComponent(slug)}`}>← Voltar aos artigos</Link>
      <p>Prévia administrativa do aprofundamento · Lei Interativa — Em construção</p>
      <p>Esta simulação mostra o bloco no formato do Anki. O acesso do aluno depende das permissões da questão.</p>
    </header>
    <LegisBotPageClient slug={slug} ordem={block.ordem} dadosIniciais={{ titulo: preview.law.titulo, assunto: block.identification, legislacao: legislation }} initialCommunityCount={0} preserveAuthorizedLegislation showArticleQuestions questionsReferenceId={block.id} />
  </main>;
}
