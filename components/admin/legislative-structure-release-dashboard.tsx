import type { ContinuousReadingLawStructureIntegrity } from "@/lib/legisbot/continuous-reading-structure-integrity-core";

type Row = ContinuousReadingLawStructureIntegrity["reports"][number];

const warning: Record<string, string> = {
  reference_unattributed: "bloco sem associação estrutural",
  reference_unprepared: "bloco ainda não preparado",
  reference_unassociated: "associação editorial pendente",
  reference_ambiguous: "associação estrutural ambígua",
  question_structure_mismatch: "questão e bloco em estruturas diferentes",
  article_gap_confirmed: "lacuna comprovada na sequência de artigos",
};

export function LegislativeStructureReleaseDashboard({ rows }: { rows: Row[] }) {
  return <section className="admin-card" aria-labelledby="structure-diagnostics-title">
    <h2 id="structure-diagnostics-title">Pendências e avisos por estrutura</h2>
    <p>Confira as questões sem destino legislativo e os avisos de organização. Estruturas sem questões não são pendências.</p>
    {!rows.length ? <p>Nenhuma estrutura disponível para conferência.</p> : <div className="admin-table-wrap"><table><thead><tr><th>Estrutura</th><th>Questões</th><th>Blocos</th><th>Pendências</th><th>Avisos</th></tr></thead><tbody>
      {rows.map((row) => {
        const warnings = row.reasons.flatMap((item) => warning[item] ? [warning[item]] : []);
        const gaps = row.articleContinuity?.possibleMissingArticles ?? [];
        const gapWarning = gaps.length > 0 && !row.articleContinuity?.confirmedMissingArticles.length;
        return <tr key={row.structureId}><td><strong>{row.path.join(" › ") || row.name}</strong></td><td>{row.activeQuestionCount}</td><td>{row.preparedReferenceCount}</td><td>{row.orphanQuestionCount ? `${row.orphanQuestionCount} questão(ões) sem destino seguro` : "Nenhuma"}</td><td>{warnings.join("; ")}{gapWarning ? <><small>{warnings.length ? " · " : ""}Possível salto entre artigos {gaps.join(", ")}.</small></> : null}{!warnings.length && !gapWarning ? "Nenhum" : null}</td></tr>;
      })}
    </tbody></table></div>}
  </section>;
}
