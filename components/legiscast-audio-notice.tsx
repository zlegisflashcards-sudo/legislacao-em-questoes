type AudioReport = {
  lawTitle?: string | null;
  lawSlug?: string | null;
  track: { id: string; title: string };
  seconds: number;
};

function audioReportTime(seconds: number) {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Não inclui o endereço de reprodução, dados de sessão ou identificação pessoal. */
export function legiscastAudioReportHref({ lawTitle, lawSlug, track, seconds }: AudioReport) {
  const law = lawTitle?.trim() || lawSlug?.trim() || "Não informada";
  const body = [
    `Lei: ${law}`,
    ...(lawSlug ? [`Código da lei: ${lawSlug}`] : []),
    `Áudio: ${track.title}`,
    `ID do áudio: ${track.id}`,
    `Minuto aproximado: ${audioReportTime(seconds)}`,
    "",
    "Descrição do possível erro:",
    "",
  ].join("\n");
  return `mailto:zlegisflashcards@gmail.com?subject=${encodeURIComponent("Reportar possível erro no LegisCast")}&body=${encodeURIComponent(body)}`;
}

export function LegiscastAudioNotice({ compact = false, ...report }: AudioReport & { compact?: boolean }) {
  const text = <p>Os áudios do LegisCast são produzidos com auxílio de inteligência artificial e podem apresentar imprecisões. Para um estudo mais seguro e completo, utilize-os em conjunto com a legislação esquematizada (PDF) e as questões comentadas. Em caso de divergência, prevalece o texto oficial da legislação.</p>;
  const reportLink = <a className="inline-flex min-h-8 items-center font-bold text-blue-800 underline underline-offset-2 hover:text-blue-950" href={legiscastAudioReportHref(report)}>Reportar possível erro no áudio</a>;
  return compact
    ? <div className="mt-1 min-w-0 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-xs leading-snug text-slate-800" aria-label="Aviso do LegisCast">
        <details><summary className="cursor-pointer font-semibold">Áudio com auxílio de IA · leia o aviso</summary><div className="mt-1">{text}</div></details>
        {reportLink}
      </div>
    : <aside className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-slate-800" aria-label="Aviso do LegisCast">
        <p className="font-bold">Atenção</p>
        {text}
        {reportLink}
        <p className="text-xs text-slate-600">O e-mail será preparado com a faixa e o minuto atual. Descreva o erro antes de enviá-lo.</p>
      </aside>;
}
