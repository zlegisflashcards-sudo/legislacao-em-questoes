import { resolveLegiscastTrackForStructure, type LegiscastCoverageStructure, type LegiscastCoverageTrack } from "./legiscast-audio-coverage-core";

export type BlockChange = {
  lei_id: number;
  structure_id: number | null;
  legislacao_atualizada_em: string;
  created_at?: string;
  ordem?: string;
};

export type TrackChanges = { legalChangeAt?: string; checkAt?: string; changedOrder?: string; checkOrder?: string };

// Uma data gravada na criação não prova que havia redação anterior.
// Um registro novo jamais rebaixa uma mudança real, mesmo na mesma transação.
export function latestBlockChangesByTrack(
  lawId: number,
  structures: readonly LegiscastCoverageStructure[],
  tracks: readonly LegiscastCoverageTrack[],
  changes: readonly BlockChange[],
) {
  const rows = changes.filter(row => row.lei_id === lawId);
  const byTrack = new Map<string, TrackChanges>();
  const owners = new Map<number | null, string[]>();
  for (const row of rows) {
    const structureId = row.structure_id;
    let ids = owners.get(structureId);
    if (!ids) {
      const resolved = resolveLegiscastTrackForStructure({ structureId, tracks, structures, inheritEditorialCoverage: true });
      ids = !resolved ? [] : "pending" in resolved ? resolved.trackIds : [resolved.track.id];
      owners.set(structureId, ids);
    }
    const date = row.legislacao_atualizada_em;
    const check = row.created_at === date;
    const key = check ? "checkAt" : "legalChangeAt";
    for (const id of ids) {
      const entry = byTrack.get(id) ?? {};
      const previous = entry[key];
      if (!previous || Date.parse(previous) < Date.parse(date)) {
        entry[key] = date;
        entry[check ? "checkOrder" : "changedOrder"] = row.ordem;
        byTrack.set(id, entry);
      }
    }
  }
  return byTrack;
}
