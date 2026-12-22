type AudioDurationTrack = {
  id: string;
  ativo: boolean;
  storage_path?: string | null;
  duracao_segundos?: number | null;
};

/** Soma arquivos ativos, não os vínculos deles com as estruturas da lei. */
export function summarizeLegiscastAudioDuration(tracks: readonly AudioDurationTrack[]) {
  const durations = new Map<string, number | null>();
  for (const track of tracks) {
    if (!track.ativo) continue;
    const key = track.storage_path ? `path:${track.storage_path}` : `id:${track.id}`;
    const seconds = track.duracao_segundos;
    const valid = typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0;
    const previous = durations.get(key) ?? null;
    durations.set(key, valid ? Math.max(previous ?? 0, seconds) : previous);
  }
  let totalSeconds = 0;
  let unknownCount = 0;
  for (const duration of durations.values()) {
    if (duration === null) unknownCount += 1;
    else totalSeconds += duration;
  }
  return { totalSeconds, unknownCount };
}

/** Exibe a duração total sem arredondar cada faixa individualmente. */
export function formatLegiscastTotalDuration(seconds: number) {
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  if (hours) return `${hours}h ${String(minutes).padStart(2, "0")}min`;
  if (minutes) return remaining ? `${minutes}min ${String(remaining).padStart(2, "0")}s` : `${minutes}min`;
  return total ? `${remaining}s` : "0min";
}
