export type LegiscastFreshnessTrack = {
  ativo: boolean;
  legalChangeAt?: string | null;
  checkAt?: string | null;
  publicado_em?: string | null;
  created_at?: string | null;
  situacao_atualizacao_manual?: "atual" | "desatualizado" | null;
  situacao_atualizacao_em?: string | null;
  situacao_atualizacao_alteracao_data?: string | null;
};

export type LegiscastTrackFreshness = "current" | "check" | "outdated" | "inactive";
export type LegiscastStructureFreshness = "current" | "check" | "outdated" | "none";

function isoDate(value: string | null | undefined) {
  const normalized = String(value ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null;
}

// Com datas sem hora, conserva a comparação por dia. Quando as duas
// datas têm horário (incluindo offset), respeita a ordem real das edições.
function occurredAtOrAfter(value: string | null | undefined, change: string | null | undefined) {
  const valueDate = isoDate(value);
  const changeDate = isoDate(change);
  if (!changeDate) return true;
  if (!valueDate) return false;
  if (String(value).length > 10 && String(change).length > 10) {
    const first = Date.parse(String(value));
    const second = Date.parse(String(change));
    if (Number.isFinite(first) && Number.isFinite(second)) return first >= second;
  }
  return valueDate >= changeDate;
}

/**
 * A atualização global da lei é informativa: só a alteração explícita do
 * bloco/artigo coberto pode deixar seu áudio automaticamente desatualizado.
 */
export function legiscastTrackFreshness(
  track: LegiscastFreshnessTrack,
  blockChangedAt: string | null | undefined = track.legalChangeAt,
): LegiscastTrackFreshness {
  if (!track.ativo) return "inactive";
  if (track.situacao_atualizacao_manual === "desatualizado") return "outdated";

  const insertedAt = isoDate(track.created_at) ? track.created_at : track.publicado_em;
  const covered = (date?: string | null) =>
    occurredAtOrAfter(insertedAt, date) ||
    (track.situacao_atualizacao_manual === "atual" && occurredAtOrAfter(track.situacao_atualizacao_em, date));
  if (!covered(blockChangedAt)) return "outdated";
  return covered(track.checkAt) ? "current" : "check";
}

export function legiscastStructureFreshness(
  tracks: readonly LegiscastFreshnessTrack[],
  blockChangedAt?: string | null,
): LegiscastStructureFreshness {
  const activeTracks = tracks.filter((track) => track.ativo);
  if (!activeTracks.length) return "none";
  const statuses = activeTracks.map((track) => legiscastTrackFreshness(track, blockChangedAt));
  if (statuses.includes("outdated")) return "outdated";
  return statuses.includes("check") ? "check" : "current";
}
