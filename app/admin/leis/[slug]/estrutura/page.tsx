import { notFound } from "next/navigation";
import { LawStructurePageClient } from "@/components/admin/law-structure-page-client";
import type { AdminLawStructureNode } from "@/components/admin/law-structure-admin";
import { getAdminLawBySlug, getAdminLawStructure } from "@/lib/admin-law-center-server";
import { questionStructureOptions } from "@/lib/questoes-structure";

export default async function AdminLawStructurePage({ params }: { params: Promise<{ slug: string }> }) {
  const law = await getAdminLawBySlug((await params).slug);
  if (!law) notFound();
  const nodes = await getAdminLawStructure(law.id);
  if (!law.ativo) {
    const structure = questionStructureOptions(nodes);
    return <article className="commercial-card law-center-empty" data-law-area="estrutura">
      <h2>Estrutura da legislação</h2>
      <p>Você pode consultar a estrutura no painel sem ativar a lei. A edição está indisponível enquanto a lei estiver inativa.</p>
      {structure.length > 0
        ? <ol aria-label="Estrutura cadastrada">{structure.map(({ id, label }) => <li key={id}>{label}</li>)}</ol>
        : <p>Nenhuma estrutura cadastrada para esta lei.</p>}
    </article>;
  }
  return <div data-law-area="estrutura"><LawStructurePageClient lawSlug={law.slug} lawName={law.titulo} initialNodes={nodes as AdminLawStructureNode[]} /></div>;
}
