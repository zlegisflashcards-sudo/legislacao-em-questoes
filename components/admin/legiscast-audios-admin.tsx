"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  LEGISCAST_ORIGINAL_MAX_BYTES,
  formatLegiscastAudioSize,
  isAcceptedLegiscastOriginal,
} from "@/lib/legiscast-audio-processing";
import { legiscastAudioDisplayTitle } from "@/lib/legiscast-audio-title";
import { formatLegiscastTotalDuration, summarizeLegiscastAudioDuration } from "@/lib/legiscast-audio-duration";
import { filterLegiscastAdminLaws } from "@/lib/legiscast-audios-admin-form";
import { attachConfirmedLegiscastAudioCoverage, resolveLegiscastTrackForStructure } from "@/lib/legiscast-audio-coverage-core";
import {
  legiscastStructureFreshness,
  legiscastTrackFreshness,
} from "@/lib/legiscast-audio-freshness";
import { resolveLegiscastStudyUnits } from "@/lib/legiscast-study-units-core";
import { latestBlockChangesByTrack, type BlockChange, type TrackChanges } from "@/lib/legiscast-block-changes";
import { LawSearchSelect } from "@/components/law-search-select";
import { descendantsForScope } from "@/lib/law-question-scope-resolution";
import { structureForLegiscastScope } from "@/lib/legiscast-scope";

export type LegiscastAdminLaw = { id: number; slug: string; titulo: string; houve_alteracao_legislativa?: boolean; ultima_alteracao_referencia?: string | null; ultima_alteracao_data?: string | null };
type Law = LegiscastAdminLaw;
type Structure = {
  id: number;
  lei_id: number;
  parent_id: number | null;
  tipo: string;
  nome: string;
  ordem: number;
  audio_not_applicable: boolean;
};
type Audio = TrackChanges & {
  id: string;
  lei_id: number;
  structure_id: number | null;
  titulo: string | null;
  descricao?: string | null;
  duracao_segundos?: number | null;
  ordem: number;
  ativo: boolean;
  mp3_available?: boolean;
  final_size_bytes?: number | null;
  publicado_em?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  situacao_atualizacao_manual?: "atual" | "desatualizado" | null;
  situacao_atualizacao_em?: string | null;
  situacao_atualizacao_motivo?: string | null;
  situacao_atualizacao_alteracao_referencia?: string | null;
  situacao_atualizacao_alteracao_data?: string | null;
  storage_path?: string | null;
  leis?: { titulo?: string } | null;
};
type Coverage = {
  audio_id: string;
  lei_id: number;
  structure_id: number;
  created_at?: string;
  created_by?: string | null;
};
type Job = {
  id: string;
  structure_id: number | null;
  titulo: string | null;
  status: "pendente" | "processando" | "concluido" | "erro" | "cancelado";
  statusLabel: string;
  original_size_bytes: number;
  final_size_bytes?: number | null;
  duracao_segundos?: number | null;
  erro_mensagem?: string | null;
  tentativas: number;
  leis?: { titulo?: string } | null;
};
type LegiscastCoverage = {
  tracks: Audio[];
  total: number;
  withAudio: number;
  notApplicable: number;
  missing: number;
  outdated: number;
  check: number;
};
type DuplicateConflict = {
  kind: "direct-duplicate" | "coverage-overlap";
  leiId: number;
  structureId: number;
  audioIds: string[];
};
type AuthorizeResponse = {
  jobId: string;
  uploadUrl: string;
  operationToken: string;
};
async function readResponse(response: Response) {
  const text = await response.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { error: text || "Não foi possível concluir a operação." };
  }
}
function apiError(body: Record<string, unknown>, fallback: string) {
  return typeof body.error === "string" ? body.error : fallback;
}
function reduction(job: Job) {
  return job.final_size_bytes
    ? Math.max(
        0,
        Math.round((1 - job.final_size_bytes / job.original_size_bytes) * 100),
      )
    : null;
}
function formatDuration(seconds?: number | null) {
  if (!seconds) return "—";
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  return hours
    ? `${hours}h${String(minutes).padStart(2, "0")}min`
    : minutes
      ? `${minutes}min${String(remaining).padStart(2, "0")}s`
      : `${remaining}s`;
}
function formatSize(bytes?: number | null) {
  return bytes ? formatLegiscastAudioSize(bytes) : "—";
}
function formatUpdatedAt(value?: string | null) {
  return value
    ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(
        new Date(value),
      )
    : "—";
}
function formatPublicationDate(value?: string | null) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "—";
}
function storageFileName(value?: string | null) {
  return value?.split("/").filter(Boolean).at(-1) ?? "—";
}
function tracksForLaw(audios: Audio[], lawId: number) {
  return audios
    .filter((audio) => audio.lei_id === lawId)
    .sort(
      (first, second) =>
        first.ordem - second.ordem ||
        String(first.titulo ?? "").localeCompare(String(second.titulo ?? "")),
    );
}
function audioDisplayTitle(
  audio:
    | Pick<Audio, "titulo" | "structure_id">
    | Pick<Job, "titulo" | "structure_id">,
  structures: Structure[],
) {
  return legiscastAudioDisplayTitle(
    audio.titulo,
    audio.structure_id === null
      ? null
      : structures.find((structure) => structure.id === audio.structure_id)
          ?.nome,
  );
}
function summaryForLaw(audios: Audio[], lawId: number) {
  const tracks = tracksForLaw(audios, lawId);
  return {
    tracks,
    active: tracks.filter((audio) => audio.ativo).length,
    duration: tracks.reduce(
      (total, audio) => total + (audio.duracao_segundos ?? 0),
      0,
    ),
    updatedAt: tracks.reduce<string | null>(
      (latest, audio) =>
        !latest || (audio.updated_at && audio.updated_at > latest)
          ? (audio.updated_at ?? latest)
          : latest,
      null,
    ),
  };
}
function structuresForLaw(structures: Structure[], lawId: number) {
  return structures
    .filter((structure) => structure.lei_id === lawId)
    .sort(
      (first, second) =>
        first.ordem - second.ordem || first.nome.localeCompare(second.nome),
    );
}
function audioStatusForTracks(tracks: Audio[]) { return legiscastStructureFreshness(tracks); }
function audioBlockChange(audio: Audio) {
  const check = legiscastTrackFreshness(audio) === "check";
  const date = check ? audio.checkAt : audio.legalChangeAt;
  const order = check ? audio.checkOrder : audio.changedOrder;
  if (!date) return "";
  return ` · ${check ? "dispositivo cadastrado em" : "bloco alterado em"} ${formatUpdatedAt(date)}${order ? " · Ordem " + order : ""}`;
}
function manualFreshnessLabel(audio: Audio) {
  if (!audio.situacao_atualizacao_manual) return null;
  const status = audio.situacao_atualizacao_manual === "desatualizado" ? "Marcado como desatualizado" : "Revisão confirmada";
  const date = formatUpdatedAt(audio.situacao_atualizacao_em);
  const reference = audio.situacao_atualizacao_alteracao_referencia?.trim();
  const changeDate = formatPublicationDate(audio.situacao_atualizacao_alteracao_data);
  return `${status} em ${date}${reference ? ` · Última alteração da lei na revisão: ${reference}${changeDate !== "—" ? ` (${changeDate})` : ""}` : ""}`;
}
function tracksCoveringStructure(tracks: Audio[], coverages: Coverage[], structureId: number) {
  return tracks.filter((audio) => audio.structure_id === structureId || coverages.some((coverage) => coverage.audio_id === audio.id && coverage.structure_id === structureId));
}
function resolvedTracksCoveringStructure(tracks: Audio[], coverages: Coverage[], structures: Structure[], structureId: number) {
  const resolution = resolveLegiscastTrackForStructure({
    structureId,
    inheritEditorialCoverage: true,
    structures: structures.map((structure) => ({ id: structure.id, parentId: structure.parent_id })),
    tracks: attachConfirmedLegiscastAudioCoverage(
      tracks.map((audio) => ({ id: audio.id, structureId: audio.structure_id, active: audio.ativo })),
      coverages.map((coverage) => ({ audioId: coverage.audio_id, structureId: coverage.structure_id })),
    ),
  });
  if (!resolution || "pending" in resolution) return { tracks: tracksCoveringStructure(tracks, coverages, structureId), inherited: false, sourceStructureId: null };
  return { tracks: tracks.filter((audio) => audio.id === resolution.track.id), inherited: resolution.source === "ancestor", sourceStructureId: resolution.source === "ancestor" ? resolution.coveredByStructureId ?? null : null };
}
function coveredByChildStructures(structureId: number, structures: Structure[], tracks: Audio[], coverages: Coverage[]): boolean {
  const children = structures.filter((structure) => structure.parent_id === structureId);
  if (!children.length) return false;
  return children.every((child) => {
    const resolved = resolvedTracksCoveringStructure(tracks, coverages, structures, child.id);
    if (audioStatusForTracks(resolved.tracks) === "current") return true;
    return coveredByChildStructures(child.id, structures, tracks, coverages);
  });
}
function legiscastCoverageForLaw(structures: Structure[], audios: Audio[], coverages: Coverage[], law: Law, scopeIds: Set<number> | null): LegiscastCoverage {
  const lawStructures = structuresForLaw(structures, law.id);
  const lawTracks = tracksForLaw(audios, law.id);
  // A própria lei é a raiz da organização. Quando ela ainda não possui
  // estruturas filhas, uma faixa vinculada diretamente à lei cobre esse único
  // nível — não deve resultar em 0% de cobertura.
  if (!lawStructures.length && !scopeIds) {
    const status = audioStatusForTracks(
      lawTracks.filter((audio) => audio.structure_id === null),
    );
    return {
      total: 1,
      tracks: lawTracks,
      withAudio: status === "current" ? 1 : 0,
      notApplicable: 0,
      check: status === "check" ? 1 : 0,
      outdated: status === "outdated" ? 1 : 0,
      missing: status === "none" ? 1 : 0,
    };
  }
  let withAudio = 0;
  let notApplicable = 0;
  let outdated = 0;
  let check = 0;
  const trackIds = new Set<string>();
  const blocks = scopeIds ? lawStructures.filter((structure) => scopeIds.has(structure.id)) : lawStructures;
  blocks.forEach((structure) => {
    const coverage = resolvedTracksCoveringStructure(lawTracks, coverages, lawStructures, structure.id);
    coverage.tracks.forEach((track) => trackIds.add(track.id));
    const status = audioStatusForTracks(coverage.tracks);
    const coveredByChildren = status === "none" &&
      coveredByChildStructures(structure.id, lawStructures, lawTracks, coverages);
    if (status === "current" || coveredByChildren) withAudio += 1;
    else if (status === "outdated") outdated += 1;
    else if (status === "check") check += 1;
    else if (structure.audio_not_applicable) notApplicable += 1;
  });
  return { total: blocks.length, tracks: scopeIds ? lawTracks.filter((track) => trackIds.has(track.id)) : lawTracks, withAudio, notApplicable, outdated, check, missing: blocks.length - withAudio - notApplicable - outdated - check };
}
function CoverageBar({ value, total, tone }: { value: number; total: number; tone: "emerald" | "amber" | "red" | "blue" }) {
  return <span className={`h-full ${tone === "emerald" ? "bg-emerald-500" : tone === "blue" ? "bg-blue-500" : tone === "red" ? "bg-red-500" : "bg-amber-400"}`} style={{ width: `${total ? (value / total) * 100 : 0}%` }} />;
}
function structureOptions(structures: Structure[], lawId: number) {
  const lawStructures = structuresForLaw(structures, lawId);
  const byParent = new Map<number | null, Structure[]>();
  lawStructures.forEach((structure) =>
    byParent.set(structure.parent_id, [
      ...(byParent.get(structure.parent_id) ?? []),
      structure,
    ]),
  );
  const result: Array<{ structure: Structure; depth: number }> = [];
  const visit = (parentId: number | null, depth: number) =>
    (byParent.get(parentId) ?? []).forEach((structure) => {
      result.push({ structure, depth });
      visit(structure.id, depth + 1);
    });
  visit(null, 0);
  return result.length === lawStructures.length
    ? result
    : lawStructures.map((structure) => ({ structure, depth: 0 }));
}
function structureName(structures: Structure[], structureId: number | null) {
  return structureId === null
    ? "Lei completa"
    : (structures.find((structure) => structure.id === structureId)?.nome ??
        "Estrutura não encontrada");
}

function lawRootLabel(law: Pick<Law, "titulo"> | null | undefined) {
  return law?.titulo ? `${law.titulo} · Lei completa` : "Lei completa";
}

function DeleteAudioConfirmation({
  title,
  busy,
  onCancel,
  onConfirm,
}: {
  title: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-end bg-slate-950/40 p-3 sm:place-items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legiscast-delete-audio-title"
    >
      <div className="w-full max-w-md rounded-lg bg-white p-4 shadow-xl">
        <strong id="legiscast-delete-audio-title">
          Excluir definitivamente a faixa “{title}”?
        </strong>
        <p className="mt-2 text-sm text-slate-600">
          O áudio publicado será removido. O histórico de processamento será
          preservado.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="admin-button" onClick={onCancel}>
            Cancelar
          </button>
          <button
            type="button"
            className="admin-button"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "Excluindo…" : "Excluir áudio"}
          </button>
        </div>
      </div>
    </div>
  );
}

function FreshnessConfirmation({
  audio,
  law,
  action,
  busy,
  onCancel,
  onConfirm,
  onClear,
}: {
  audio: Audio;
  law: Law;
  action: "mark_outdated" | "mark_current";
  busy: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
  onClear: () => void;
}) {
  const markingOutdated = action === "mark_outdated";
  return <div className="fixed inset-0 z-[60] grid place-items-end bg-slate-950/40 p-3 sm:place-items-center" role="dialog" aria-modal="true" aria-labelledby="legiscast-freshness-title">
    <form className="grid w-full max-w-lg gap-3 rounded-lg bg-white p-4 shadow-xl" onSubmit={(event) => { event.preventDefault(); onConfirm(String(new FormData(event.currentTarget).get("reason") ?? "")); }}>
      <div>
        <h3 id="legiscast-freshness-title" className="font-black">{markingOutdated ? "Marcar áudio como desatualizado" : "Confirmar revisão do áudio"}</h3>
        <p className="mt-1 text-sm text-slate-600">A marcação não desativa, substitui ou exclui a faixa. Ela só controla a situação editorial da cobertura.</p>
      </div>
      <dl className="grid gap-2 rounded-lg bg-slate-50 p-3 text-sm">
        <div><dt className="font-bold text-slate-700">Incluído em</dt><dd>{formatUpdatedAt(audio.created_at)}</dd></div>
        <div><dt className="font-bold text-slate-700">Publicado em</dt><dd>{formatPublicationDate(audio.publicado_em)}</dd></div>
        <div><dt className="font-bold text-slate-700">Critério automático</dt><dd>Alteração de conteúdo jurídico registrada no bloco coberto, após inclusão ou revisão do áudio.</dd></div>
        {law.ultima_alteracao_referencia ? <div><dt className="font-bold text-slate-700">Última alteração da lei (informativa)</dt><dd>{law.ultima_alteracao_referencia} ({formatPublicationDate(law.ultima_alteracao_data)})</dd><dd>Não implica alteração nesta faixa.</dd></div> : null}
      </dl>
      <label className="grid gap-1 text-sm font-bold">Motivo ou observação (opcional)<textarea name="reason" maxLength={2000} defaultValue={audio.situacao_atualizacao_motivo ?? ""} placeholder={markingOutdated ? "Ex.: alteração ainda não gravada nesta faixa." : "Ex.: áudio revisado conforme a alteração indicada."} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="admin-button" onClick={onCancel}>Cancelar</button>
        {audio.situacao_atualizacao_manual ? <button type="button" className="admin-button" disabled={busy} onClick={onClear}>Usar cálculo automático</button> : null}
        <button className="admin-button primary" disabled={busy}>{busy ? "Salvando…" : markingOutdated ? "Marcar desatualizado" : "Confirmar revisão"}</button>
      </div>
    </form>
  </div>;
}

type ScopeFilter = { id: string; nome: string; nome_exibicao: string | null; structure_ids: number[] };

export function LegiscastAudiosAdmin({ lawContext = null, scopeFilters = [] }: { lawContext?: LegiscastAdminLaw | null; scopeFilters?: ScopeFilter[] } = {}) {
  const [scopeId, setScopeId] = useState("");
  const [laws, setLaws] = useState<Law[]>(lawContext ? [lawContext] : []);
  const [audios, setAudios] = useState<Audio[]>([]);
  const [coverages, setCoverages] = useState<Coverage[]>([]);
  const [blockChanges, setBlockChanges] = useState<BlockChange[]>([]);
  const [duplicateConflicts, setDuplicateConflicts] = useState<DuplicateConflict[]>([]);
  const [coverageAvailable, setCoverageAvailable] = useState(false);
  const [structures, setStructures] = useState<Structure[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [uploadLawId, setUploadLawId] = useState(lawContext ? String(lawContext.id) : "");
  const [uploadStructureId, setUploadStructureId] = useState("");
  const [lawSearch, setLawSearch] = useState("");
  const [selectedLawId, setSelectedLawId] = useState<number | null>(lawContext?.id ?? null);
  const [editingAudio, setEditingAudio] = useState<Audio | null>(null);
  const [previewAudioId, setPreviewAudioId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [expandedAudioGroup, setExpandedAudioGroup] = useState<string | null>(null);
  const [structureFilter, setStructureFilter] = useState<"all" | "duplicates">("all");
  const [deletingAudio, setDeletingAudio] = useState<Audio | null>(null);
  const [coverageAudio, setCoverageAudio] = useState<Audio | null>(null);
  const [freshnessAudio, setFreshnessAudio] = useState<Audio | null>(null);
  const [freshnessAction, setFreshnessAction] = useState<"mark_outdated" | "mark_current">("mark_outdated");
  const [actionId, setActionId] = useState<string | null>(null);
  async function load() {
    const endpoint = lawContext ? `/api/admin/legiscast-audios?law_slug=${encodeURIComponent(lawContext.slug)}` : "/api/admin/legiscast-audios";
    const response = await fetch(endpoint, {
      cache: "no-store",
    });
    const body = await readResponse(response);
    if (!response.ok)
      throw new Error(apiError(body, "Não foi possível carregar os áudios."));
    setLaws(Array.isArray(body.laws) ? (body.laws as Law[]) : []);
    setAudios(Array.isArray(body.audios) ? (body.audios as Audio[]) : []);
    setCoverages(Array.isArray(body.coverages) ? (body.coverages as Coverage[]) : []);
    setBlockChanges(Array.isArray(body.blockChanges) ? (body.blockChanges as BlockChange[]) : []);
    setDuplicateConflicts(Array.isArray(body.duplicateConflicts) ? (body.duplicateConflicts as DuplicateConflict[]) : []);
    setCoverageAvailable(body.coverageAvailable === true);
    setStructures(
      Array.isArray(body.structures) ? (body.structures as Structure[]) : [],
    );
    setJobs(Array.isArray(body.jobs) ? (body.jobs as Job[]) : []);
  }
  useEffect(() => {
    void load().catch((caught) =>
      setError(
        caught instanceof Error
          ? caught.message
          : "Não foi possível carregar os áudios.",
      ),
    );
  }, [lawContext?.slug]);
  useEffect(() => {
    if (
      !jobs.some(
        (job) => job.status === "pendente" || job.status === "processando",
      )
    )
      return;
    const interval = window.setInterval(
      () => void load().catch(() => undefined),
      10_000,
    );
    return () => window.clearInterval(interval);
  }, [jobs]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const file = values.get("file");
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (!uploadLawId) throw new Error("Selecione uma lei.");
      if (!(file instanceof File) || !file.size)
        throw new Error("Selecione um arquivo MP3, M4A, WAV ou MP4 com faixa de áudio.");
      if (!isAcceptedLegiscastOriginal(file.name, file.type))
        throw new Error("Aceitamos somente arquivos MP3, M4A, WAV ou MP4.");
      if (file.size > LEGISCAST_ORIGINAL_MAX_BYTES)
        throw new Error(
          `O original possui ${formatLegiscastAudioSize(file.size)} e ultrapassa o limite de 500 MB.`,
        );
      if (uploadStructureId) {
        const currentStructure = structures.find(
          (structure) =>
            String(structure.id) === uploadStructureId &&
            String(structure.lei_id) === uploadLawId,
        );
        if (!currentStructure)
          throw new Error("Selecione uma estrutura válida para esta lei.");
      }
      const authorizeResponse = await fetch("/api/admin/legiscast-audios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "authorize-original",
          lawId: values.get("lei_id"),
          structureId: values.get("structure_id") || null,
          titulo: values.get("titulo"),
          descricao: values.get("descricao"),
          ordem: values.get("ordem"),
          ativo: values.get("ativo") === "true",
          fileName: file.name,
          mime: file.type,
          sizeBytes: file.size,
        }),
      });
      const authorizeBody = await readResponse(authorizeResponse);
      if (!authorizeResponse.ok)
        throw new Error(
          apiError(authorizeBody, "Não foi possível autorizar o original."),
        );
      const authorization = authorizeBody as unknown as AuthorizeResponse;
      if (
        !authorization.jobId ||
        !authorization.uploadUrl ||
        !authorization.operationToken
      )
        throw new Error("Autorização de upload inválida.");
      setMessage("Enviando original para o armazenamento temporário…");
      const upload = await fetch(authorization.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!upload.ok)
        throw new Error("Não foi possível enviar o arquivo original.");
      setMessage("Original enviado. Colocando o áudio na fila…");
      const confirmResponse = await fetch("/api/admin/legiscast-audios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "confirm-original",
          jobId: authorization.jobId,
          operationToken: authorization.operationToken,
        }),
      });
      const confirmBody = await readResponse(confirmResponse);
      if (!confirmResponse.ok)
        throw new Error(
          apiError(confirmBody, "Não foi possível iniciar o processamento."),
        );
      form.reset();
      setUploadLawId(lawContext ? String(lawContext.id) : "");
      setUploadStructureId("");
      setMessage("Áudio na fila de processamento.");
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Não foi possível enviar o áudio.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function retry(jobId: string) {
    setError("");
    try {
      const response = await fetch("/api/admin/legiscast-audios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation: "retry", jobId }),
      });
      const body = await readResponse(response);
      if (!response.ok)
        throw new Error(
          apiError(body, "Não foi possível repetir o processamento."),
        );
      setMessage("Nova tentativa colocada na fila.");
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Não foi possível repetir o processamento.",
      );
    }
  }
  async function audioOperation(
    operation: "update" | "preview" | "download" | "download-mp3" | "delete",
    audioId: string,
    payload: Record<string, unknown> = {},
  ) {
    setActionId(audioId);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/legiscast-audios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation, audioId, ...payload }),
      });
      const body = await readResponse(response);
      if (!response.ok)
        throw new Error(apiError(body, "Não foi possível atualizar o áudio."));
      if (operation === "preview") {
        const url = typeof body.url === "string" ? body.url : "";
        if (!url) throw new Error("Não foi possível gerar a prévia do áudio.");
        setPreviewAudioId(audioId);
        setPreviewUrl(url);
        return;
      }
      if (operation === "download" || operation === "download-mp3") {
        const url = typeof body.url === "string" ? body.url : "";
        if (!url) throw new Error("Não foi possível preparar o download do áudio.");
        const link = document.createElement("a");
        link.href = url;
        link.download = "";
        link.click();
        setMessage(operation === "download-mp3" ? "Download MP3 iniciado." : "Download do áudio iniciado.");
        return;
      }
      setPreviewAudioId(null);
      setPreviewUrl("");
      setEditingAudio(null);
      setDeletingAudio(null);
      setMessage(
        operation === "delete" ? "Áudio excluído." : "Áudio atualizado.",
      );
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Não foi possível atualizar o áudio.",
      );
    } finally {
      setActionId(null);
    }
  }
  async function setStructureAudioNotApplicable(structure: Structure, audioNotApplicable: boolean) {
    const actionKey = `structure-audio:${structure.id}`;
    setActionId(actionKey);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/legiscast-audios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation: "update-structure-audio-not-applicable", structureId: structure.id, lawId: structure.lei_id, audioNotApplicable }),
      });
      const body = await readResponse(response);
      if (!response.ok) throw new Error(apiError(body, "Não foi possível atualizar a marcação de áudio da estrutura."));
      setMessage(audioNotApplicable ? "Estrutura marcada como áudio não se aplica." : "Estrutura voltou a exigir avaliação de áudio.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível atualizar a marcação de áudio da estrutura.");
    } finally {
      setActionId(null);
    }
  }
  async function setAudioCoverage(audio: Audio, structure: Structure, action: "add" | "remove") {
    const actionKey = `coverage:${audio.id}:${structure.id}`;
    setActionId(actionKey);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/legiscast-audios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation: "update-coverage", audioId: audio.id, structureId: structure.id, action }),
      });
      const body = await readResponse(response);
      if (!response.ok) throw new Error(apiError(body, "Não foi possível atualizar a cobertura editorial."));
      setMessage(action === "add" ? "Cobertura editorial confirmada." : "Cobertura editorial removida.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível atualizar a cobertura editorial.");
    } finally {
      setActionId(null);
    }
  }
  function openFreshness(audio: Audio, action: "mark_outdated" | "mark_current") {
    setFreshnessAudio(audio);
    setFreshnessAction(action);
  }
  async function setAudioFreshness(audio: Audio, action: "mark_outdated" | "mark_current" | "clear", reason = "") {
    const actionKey = `freshness:${audio.id}`;
    setActionId(actionKey);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/legiscast-audios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation: "update-freshness", audioId: audio.id, action, reason }),
      });
      const body = await readResponse(response);
      if (!response.ok) throw new Error(apiError(body, "Não foi possível atualizar a situação deste áudio."));
      setFreshnessAudio(null);
      setMessage(action === "mark_outdated" ? "Áudio marcado como desatualizado." : action === "mark_current" ? "Revisão do áudio confirmada." : "Controle manual removido; a situação voltou ao cálculo automático.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível atualizar a situação deste áudio.");
    } finally {
      setActionId(null);
    }
  }
  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingAudio) return;
    const values = new FormData(event.currentTarget);
    await audioOperation("update", editingAudio.id, {
      titulo: values.get("titulo"),
      descricao: values.get("descricao"),
      ordem: values.get("ordem"),
      structureId: values.get("structure_id") || null,
      ativo: values.get("ativo") === "true",
    });
  }
  const selectedLaw = laws.find((law) => law.id === selectedLawId) ?? null;
  const uploadLaw = laws.find((law) => String(law.id) === uploadLawId) ?? lawContext ?? null;
  const visibleLaws = laws.filter((law) =>
    law.titulo
      .toLocaleLowerCase("pt-BR")
      .includes(lawSearch.toLocaleLowerCase("pt-BR")),
  );
  const lawTracks = useMemo(
    () => selectedLaw ? tracksForLaw(audios, selectedLaw.id) : [],
    [audios, selectedLaw],
  );

  const coverageForAudio = (audioId: string) => coverages.filter((coverage) => coverage.audio_id === audioId);
  const scope = scopeFilters.find((item) => item.id === scopeId);
  const scopeIds = useMemo(() => scope ? new Set(descendantsForScope(structures, scope.structure_ids)) : null, [scope, structures]);
  const selectedStudyPlan = useMemo(() => {
    if (!selectedLaw) return null;
    const lawStructures = structuresForLaw(structures, selectedLaw.id).map((structure) => ({ id: structure.id, parentId: structure.parent_id, ordem: structure.ordem, name: structure.nome }));
    const tracks = attachConfirmedLegiscastAudioCoverage(
      lawTracks.map((audio) => ({ id: audio.id, structureId: audio.structure_id, active: audio.ativo })),
      coverages.filter((coverage) => coverage.lei_id === selectedLaw.id).map((coverage) => ({ audioId: coverage.audio_id, structureId: coverage.structure_id })),
    );
    const changes = latestBlockChangesByTrack(selectedLaw.id, lawStructures, tracks, blockChanges);
    const plan = resolveLegiscastStudyUnits({ structures: lawStructures, tracks, notApplicableStructureIds: structuresForLaw(structures, selectedLaw.id).filter((structure) => structure.audio_not_applicable).map((structure) => structure.id) });
    return { ...plan, changes };
  }, [coverages, selectedLaw, lawTracks, structures, blockChanges]);
  const selectedTracks = useMemo(() => lawTracks.map(audio => ({
    ...audio, ...selectedStudyPlan?.changes.get(audio.id),
  })), [lawTracks, selectedStudyPlan]);
  const coverageConflictsByStructure = useMemo(() => new Map((selectedStudyPlan?.conflicts ?? []).map((conflict) => [conflict.structureId, conflict])), [selectedStudyPlan]);
  const duplicateConflictsForLaw = useMemo(
    () => selectedLaw ? duplicateConflicts.filter((conflict) => conflict.leiId === selectedLaw.id && (!scopeIds || scopeIds.has(conflict.structureId))) : [],
    [duplicateConflicts, selectedLaw, scopeIds],
  );
  const duplicateConflictsByStructure = useMemo(() => {
    const conflicts = new Map<number, DuplicateConflict[]>();
    for (const conflict of duplicateConflictsForLaw) {
      conflicts.set(conflict.structureId, [...(conflicts.get(conflict.structureId) ?? []), conflict]);
    }
    return conflicts;
  }, [duplicateConflictsForLaw]);
  const selectedCoverage = useMemo(() => {
    if (!selectedLaw) return null;
    const filteredIds = structureFilter === "duplicates" ? new Set(duplicateConflictsByStructure.keys()) : scopeIds;
    return legiscastCoverageForLaw(structures, selectedTracks, coverages, selectedLaw, filteredIds);
  }, [selectedTracks, coverages, selectedLaw, structures, scopeIds, structureFilter, duplicateConflictsByStructure]);
  const selectedAudioDuration = useMemo(() => summarizeLegiscastAudioDuration(selectedCoverage?.tracks ?? []), [selectedCoverage]);
  const visibleStructureOptions = useMemo(() => {
    if (!selectedLaw) return [];
    const visible = structureForLegiscastScope(structures, scopeIds ? [...scopeIds] : null);
    return structureOptions(visible, selectedLaw.id).filter(({ structure }) =>
      structureFilter === "all" || duplicateConflictsByStructure.has(structure.id),
    );
  }, [duplicateConflictsByStructure, selectedLaw, structureFilter, structures, scopeIds]);
  const toggleAudioGroup = (groupId: string) => {
    setExpandedAudioGroup((current) => current === groupId ? null : groupId);
    setPreviewAudioId(null);
    setPreviewUrl("");
  };
  const uploadStructure = structures.find(
    (structure) => String(structure.id) === uploadStructureId,
  );
  return (
    <section className="commercial-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <p className="law-center-kicker">LegisCast</p>
          <h2 className="mb-1">Adicionar áudio</h2>
          <p className="max-w-3xl text-sm text-slate-600">
        Envie MP3, M4A, WAV ou MP4 com faixa de áudio (até 500 MB). O envio é
        direto ao armazenamento temporário; o processamento gera M4A para o
        player e MP3 para download administrativo.
          </p>
        </div>
        <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-800">Até 500 MB</span>
      </div>
      <form
        className="mt-5 grid min-w-0 gap-4"
        onSubmit={(event) => void submit(event)}
      >
        <fieldset className="grid gap-4 rounded-xl border border-blue-100 bg-blue-50/50 p-4 lg:grid-cols-2">
          <legend className="px-1 text-sm font-black text-[#062a5f]">1. Vincular ao trecho da lei</legend>
          {lawContext ? <label className="grid min-w-0 gap-1 font-bold">Lei<input value={lawContext.titulo} readOnly aria-readonly="true" /><input type="hidden" name="lei_id" value={uploadLawId} /></label> : <label className="grid min-w-0 gap-1 font-bold">Lei<LawSearchSelect name="lei_id" options={laws} value={uploadLawId} onChange={(lawId) => { setUploadLawId(lawId); setUploadStructureId(""); }} emptyLabel="Selecionar lei do áudio" placeholder="Pesquisar lei por título ou slug…" /></label>}
          <label className="grid min-w-0 gap-1 font-bold">
            Trecho da estrutura
            <select name="structure_id" value={uploadStructureId} disabled={!uploadLawId} onChange={(event) => setUploadStructureId(event.target.value)}>
              <option value="">{uploadLawId ? lawRootLabel(uploadLaw) : "Selecione uma lei primeiro"}</option>
              {uploadLawId ? structureOptions(structures, Number(uploadLawId)).map(({ structure, depth }) => <option key={structure.id} value={structure.id}>{"— ".repeat(depth)}{structure.tipo}: {structure.nome}</option>) : null}
            </select>
          </label>
          <aside className="rounded-lg border border-blue-200 bg-white px-3 py-3 text-sm" aria-live="polite">
            <p className="font-black text-[#062a5f]">Destino do áudio</p>
            <p className="mt-1 font-semibold text-slate-700">{uploadStructure ? `${uploadStructure.tipo}: ${uploadStructure.nome}` : lawRootLabel(uploadLaw)}</p>
            <p className="mt-1 text-slate-500">{uploadStructure ? "O áudio será vinculado somente ao trecho selecionado." : "O áudio será organizado na raiz desta lei, sem criar uma estrutura cadastrada."}</p>
          </aside>
        </fieldset>
        <fieldset className="grid gap-4 rounded-xl border border-slate-200 p-4 lg:grid-cols-2">
          <legend className="px-1 text-sm font-black text-[#062a5f]">2. Arquivo e publicação</legend>
          <label className="grid min-w-0 gap-1 font-bold">
            Arquivo original
            <input name="file" type="file" accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,video/mp4,application/mp4,.mp3,.m4a,.wav,.mp4" required />
            <small className="font-normal text-slate-500">MP3, M4A, WAV ou MP4 com faixa de áudio.</small>
          </label>
          <label className="grid min-w-0 gap-1 font-bold">Publicação<select name="ativo" defaultValue="true"><option value="true">Publicar ao concluir</option><option value="false">Manter inativo ao concluir</option></select></label>
          <label className="grid min-w-0 gap-1 font-bold">
            Título
            <input name="titulo" placeholder="Título da faixa" />
            <small className="font-normal text-slate-500">Opcional. Usa o nome do trecho se ficar vazio.</small>
          </label>
          <label className="grid min-w-0 gap-1 font-bold">Ordem<input name="ordem" type="number" min="0" defaultValue="0" /></label>
          <label className="grid min-w-0 gap-1 font-bold lg:col-span-2">Descrição<textarea name="descricao" placeholder="Descrição opcional" /></label>
          <button className="admin-button primary min-h-12 lg:col-span-2" disabled={busy}>{busy ? "Enviando…" : "Enviar e processar áudio"}</button>
        </fieldset>
      </form>
      {lawContext && !structures.length ? <p className="admin-alert mt-4">Esta lei ainda não possui subdivisões estruturais. Você pode cadastrar o áudio na raiz <strong>{lawContext.titulo}</strong> ou <a className="font-bold underline" href={`/admin/leis/${encodeURIComponent(lawContext.slug)}/estrutura`}>criar subdivisões da lei</a>.</p> : null}
      {error ? (
        <p className="admin-alert error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="admin-alert success" role="status">
          {message}
        </p>
      ) : null}
      {!coverageAvailable ? <p className="admin-alert mt-4">A cobertura editorial adicional estará disponível após a aplicação da migration. Os vínculos diretos dos áudios continuam funcionando normalmente.</p> : null}
      {jobs[0] ? (
        <div className="mt-6 grid gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="font-black">Último processamento</h3>
            {jobs.length > 1 ? <span className="text-xs text-slate-500">O histórico completo fica no acervo abaixo.</span> : null}
          </div>
          <article
            className="rounded-lg border border-slate-200 px-3 py-3"
          >
            <strong>{audioDisplayTitle(jobs[0], structures)}</strong> ·{" "}
            {jobs[0].leis?.titulo ?? "Lei"}
            <p className="text-sm">
              {jobs[0].statusLabel} · original{" "}
              {formatLegiscastAudioSize(jobs[0].original_size_bytes)}
              {jobs[0].final_size_bytes ? (
                <>
                  {" "}
                  · final {formatLegiscastAudioSize(jobs[0].final_size_bytes)} ·
                  redução {reduction(jobs[0])}%
                  {jobs[0].duracao_segundos ? ` · ${jobs[0].duracao_segundos}s` : ""}
                </>
              ) : null}
            </p>
            {jobs[0].status === "erro" ? (
              <>
                <p className="text-sm text-red-700">
                  {jobs[0].erro_mensagem || "Não foi possível processar este arquivo."}
                </p>
                {jobs[0].tentativas < 3 ? (
                  <button
                    type="button"
                    className="admin-button"
                    onClick={() => void retry(jobs[0].id)}
                  >
                    Tentar novamente ({3 - jobs[0].tentativas})
                  </button>
                ) : null}
              </>
            ) : null}
          </article>
        </div>
      ) : null}
      <div className="mt-8 grid gap-4">
        <h3 className="font-black">Acervo do LegisCast</h3>
        {selectedLaw ? (
          <div className="grid gap-4">
            {!lawContext ? <button
              type="button"
              className="admin-button w-fit"
              onClick={() => {
                setSelectedLawId(null);
                setPreviewAudioId(null);
                setPreviewUrl("");
              }}
            >
              ← Voltar para leis
            </button> : null}
            <div>
              <h4 className="text-lg font-black">{selectedLaw.titulo}</h4>
              <p className="text-sm text-slate-600">
                {selectedCoverage?.tracks.length} {selectedCoverage?.tracks.length === 1 ? "faixa" : "faixas"}
              </p>
            </div>
            <label className="grid min-w-0 gap-2 text-sm font-bold text-slate-700">
              <span>Recorte</span>
              <select className="min-h-10 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 font-normal text-slate-900" value={scopeId} onChange={(event) => {
                setScopeId(event.target.value);
                setExpandedAudioGroup(null);
                setPreviewAudioId(null);
                setPreviewUrl("");
              }}>
                <option value="">Lei completa</option>
                {scopeFilters.map((item) => <option key={item.id} value={item.id}>{item.nome_exibicao || item.nome}</option>)}
              </select>
            </label>
            {selectedCoverage ? <section className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4" aria-label="Cobertura do LegisCast" aria-live="polite">
              {scope || structureFilter === "duplicates" ? (
                <p className="text-sm font-bold text-blue-800">
                  {scope ? scope.nome_exibicao || scope.nome : "Lei completa"}
                  {structureFilter === "duplicates" ? " · Com duplicidade" : null}
                </p>
              ) : null}
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h5 className="font-black text-slate-800">Cobertura do LegisCast · {selectedCoverage.total ? Math.round(((selectedCoverage.withAudio + selectedCoverage.notApplicable) / selectedCoverage.total) * 100) : 0}%</h5>
                  <p className="text-sm text-slate-600">{selectedCoverage.withAudio + selectedCoverage.notApplicable} de {selectedCoverage.total} {selectedCoverage.total === 1 ? "bloco coberto por áudio ou dispensa" : "blocos cobertos por áudio ou dispensa"}.</p>
                </div>
                <div className="grid gap-1 text-sm text-slate-600 sm:text-right">
                  <strong data-testid="legiscast-total-duration" className="text-slate-800">
                    Total de áudio: {selectedAudioDuration.totalSeconds || !selectedAudioDuration.unknownCount ? formatLegiscastTotalDuration(selectedAudioDuration.totalSeconds) : "—"}
                  </strong>
                  {selectedAudioDuration.unknownCount ? <span className="text-xs text-amber-800">Duração pendente de {selectedAudioDuration.unknownCount} {selectedAudioDuration.unknownCount === 1 ? "faixa" : "faixas"}</span> : null}
                  <strong>{selectedCoverage.withAudio} com áudio · {selectedCoverage.notApplicable} não se aplica</strong>
                </div>
              </div>
              <div className="flex h-3 overflow-hidden rounded-full bg-slate-200" aria-label={`${selectedCoverage.withAudio + selectedCoverage.notApplicable} cobertos, ${selectedCoverage.missing} sem áudio e ${selectedCoverage.outdated} desatualizados${selectedCoverage.check ? ` e ${selectedCoverage.check} para conferir` : ""}`}><CoverageBar value={selectedCoverage.withAudio + selectedCoverage.notApplicable} total={selectedCoverage.total} tone="emerald" /><CoverageBar value={selectedCoverage.missing} total={selectedCoverage.total} tone="amber" /><CoverageBar value={selectedCoverage.outdated} total={selectedCoverage.total} tone="red" /><CoverageBar value={selectedCoverage.check} total={selectedCoverage.total} tone="blue" /></div>
              {selectedCoverage.check ? <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900"><strong>Conferir · {selectedCoverage.check} bloco(s)</strong> — A data de cadastro de um dispositivo não comprova alteração jurídica. Confira os dispositivos antes de confirmar a revisão ou marcar o áudio como desatualizado.</p> : null}
              <div className="grid gap-2 text-sm sm:grid-cols-3"><span className="rounded-lg bg-emerald-100 px-3 py-2 font-bold text-emerald-800">Cobertura · {selectedCoverage.total ? Math.round(((selectedCoverage.withAudio + selectedCoverage.notApplicable) / selectedCoverage.total) * 100) : 0}% · {selectedCoverage.withAudio + selectedCoverage.notApplicable}</span><span className="rounded-lg bg-amber-100 px-3 py-2 font-bold text-amber-800">Faltam · {selectedCoverage.total ? Math.round((selectedCoverage.missing / selectedCoverage.total) * 100) : 0}% · {selectedCoverage.missing}</span><span className="rounded-lg bg-red-100 px-3 py-2 font-bold text-red-800">Desatualizados · {selectedCoverage.total ? Math.round((selectedCoverage.outdated / selectedCoverage.total) * 100) : 0}% · {selectedCoverage.outdated}</span></div>
            </section> : null}
            {duplicateConflictsForLaw.length ? <section className="grid gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4" role="alert" aria-label="Avisos de duplicidade de áudio">
              <div>
                <h5 className="font-black text-amber-950">⚠ Avisos de cobertura do LegisCast</h5>
                <p className="mt-1 text-sm text-amber-950">{duplicateConflictsForLaw.filter((conflict) => conflict.kind === "direct-duplicate").length} possível(is) duplicidade(s) direta(s) e {duplicateConflictsForLaw.filter((conflict) => conflict.kind === "coverage-overlap").length} sobreposição(ões) editorial(is) encontradas. Nenhum áudio foi alterado.</p>
              </div>
              <details className="rounded-lg border border-amber-200 bg-white p-3">
                <summary className="cursor-pointer font-bold text-amber-950">Ver detalhes dos conflitos</summary>
                <div className="mt-3 grid gap-3">
                  {duplicateConflictsForLaw.map((conflict) => {
                    const structure = structures.find((item) => item.id === conflict.structureId);
                    return <article key={`${conflict.kind}:${conflict.structureId}`} className="grid gap-2 rounded-lg border border-amber-200 p-3 text-sm">
                      <div><strong>{conflict.kind === "direct-duplicate" ? "Possível duplicidade" : "Sobreposição de cobertura"}</strong><p>{selectedLaw.titulo} · {structure ? `${structure.tipo}: ${structure.nome}` : "Estrutura não encontrada"} · {conflict.audioIds.length} áudios ativos</p></div>
                      {conflict.audioIds.map((audioId) => {
                        const audio = selectedTracks.find((item) => item.id === audioId);
                        return <div key={audioId} className="rounded border border-slate-200 bg-slate-50 p-2">
                          <strong>{audio ? audioDisplayTitle(audio, structures) : "Áudio não encontrado"}</strong>
                          <p className="text-xs text-slate-600">Arquivo: {storageFileName(audio?.storage_path)} · ID: {audioId} · {formatDuration(audio?.duracao_segundos)} · {audio?.ativo ? "Ativo" : "Inativo"} · criado em {formatUpdatedAt(audio?.created_at)}</p>
                          {audio ? <div className="mt-2 flex flex-wrap gap-2"><button type="button" className="admin-button" disabled={actionId === audio.id} onClick={() => void audioOperation("preview", audio.id)}>Ouvir</button><button type="button" className="admin-button text-red-700" onClick={() => setDeletingAudio(audio)}>Excluir</button></div> : null}
                          {previewAudioId === audioId && previewUrl ? <audio className="mt-2 w-full" controls src={previewUrl} /> : null}
                        </div>;
                      })}
                    </article>;
                  })}
                </div>
              </details>
            </section> : null}
            <label className="grid w-fit gap-1 text-sm font-bold text-slate-700">Filtrar estruturas<select value={structureFilter} onChange={(event) => setStructureFilter(event.target.value === "duplicates" ? "duplicates" : "all")}><option value="all">Todos</option><option value="duplicates">Com duplicidade</option></select><small className="font-normal text-slate-500">Inclui sobreposições editoriais explícitas.</small></label>
            {!visibleStructureOptions.length && (scope || structureFilter === "duplicates") ? (
              <p className="text-sm text-slate-600">{structureFilter === "duplicates" ? "Nenhuma estrutura com duplicidade para os filtros selecionados." : "Nenhuma estrutura neste recorte."}</p>
            ) : null}
            {visibleStructureOptions.map(
              ({ structure, depth }) => {
                if (scopeIds && !scopeIds.has(structure.id)) {
                  return <p key={structure.id} className="text-sm font-bold text-slate-500" style={{ marginLeft: `${depth * 12}px` }}>{structure.tipo}: {structure.nome}</p>;
                }
                const resolvedCoverage = resolvedTracksCoveringStructure(selectedTracks, coverages, structuresForLaw(structures, selectedLaw.id), structure.id);
                const tracks = resolvedCoverage.tracks;
                const coverageSourceName = resolvedCoverage.sourceStructureId === null ? null : structures.find((candidate) => candidate.id === resolvedCoverage.sourceStructureId)?.nome ?? "estrutura superior";
                const audioStatus = audioStatusForTracks(tracks);
                const coveredByChildren = audioStatus === "none" && coveredByChildStructures(structure.id, structuresForLaw(structures, selectedLaw.id), selectedTracks, coverages);
                const indirectlyCovered = audioStatus === "current" && resolvedCoverage.inherited || coveredByChildren;
                const groupId = `structure:${structure.id}`;
                const conflicts = duplicateConflictsByStructure.get(structure.id) ?? [];
                const directConflict = conflicts.find((conflict) => conflict.kind === "direct-duplicate");
                const coverageConflict = conflicts.find((conflict) => conflict.kind === "coverage-overlap");
                return (
                  <div
                    key={structure.id}
                    className="grid gap-2"
                    style={{ marginLeft: `${depth * 12}px` }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <button type="button" className="min-w-0 text-left" aria-expanded={expandedAudioGroup === groupId} aria-controls={`legiscast-${structure.id}`} onClick={() => toggleAudioGroup(groupId)}>
                        <h5 className="font-bold text-slate-800">
                          {structure.tipo}: {structure.nome}
                        </h5>
                        <div className="mt-2 flex flex-wrap gap-2 text-xs font-bold">
                          <span className={indirectlyCovered ? "rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-800" : audioStatus === "current" ? "rounded-full bg-emerald-100 px-2 py-1 text-emerald-800" : audioStatus === "outdated" ? "rounded-full bg-red-100 px-2 py-1 text-red-800" : structure.audio_not_applicable ? "rounded-full bg-slate-200 px-2 py-1 text-slate-600" : "rounded-full bg-amber-100 px-2 py-1 text-amber-800"}>
                            {coveredByChildren ? "🎧 Coberto pelos blocos filhos" : audioStatus === "current" ? `🎧 ${tracks.length} ${tracks.length === 1 ? "áudio" : "áudios"} · ${resolvedCoverage.inherited ? `Coberto por ${coverageSourceName}` : "Com áudio"}` : audioStatus === "check" ? "Conferir cadastro" : audioStatus === "outdated" ? `⚠ ${tracks.length} ${tracks.length === 1 ? "áudio" : "áudios"} · Desatualizado` : structure.audio_not_applicable ? "Áudio não se aplica" : "Sem áudio"}
                          </span>
                          {directConflict ? <span className="rounded-full bg-amber-200 px-2 py-1 text-amber-950">⚠ {directConflict.audioIds.length} áudios diretos</span> : null}
                          {coverageConflict ? <span className="rounded-full bg-orange-200 px-2 py-1 text-orange-950">⚠ Sobreposição editorial · {coverageConflict.audioIds.length} áudios</span> : null}
                        </div>
                        {directConflict ? <p className="mt-2 text-xs font-bold text-amber-900">⚠ Possível duplicidade: esta estrutura possui {directConflict.audioIds.length} áudios ativos vinculados.</p> : null}
                        {tracks.length ? <span className="mt-2 block text-xs font-bold text-blue-700">{resolvedCoverage.inherited ? `Coberto pelo áudio de ${coverageSourceName}` : expandedAudioGroup === groupId ? "Ocultar áudio" : tracks.length === 1 ? "Ver áudio" : `Ver ${tracks.length} áudios`}</span> : null}
                      </button>
                      {audioStatus === "current" || coveredByChildren ? <span className="flex items-center gap-2 text-xs font-bold text-emerald-800" role="status"><span aria-hidden="true">✓</span> {indirectlyCovered ? "Coberto" : "Com áudio"}</span> : audioStatus === "check" ? <span role="status" className="text-xs font-bold text-blue-800">Conferir dispositivos</span> : audioStatus === "outdated" ? <span className="flex items-center gap-2 text-xs font-bold text-red-800" role="status"><span aria-hidden="true">⚠</span> Áudio desatualizado</span> : <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                        <input
                          type="checkbox"
                          checked={structure.audio_not_applicable}
                          disabled={actionId === `structure-audio:${structure.id}`}
                          onChange={(event) => void setStructureAudioNotApplicable(structure, event.target.checked)}
                        />
                        Áudio não se aplica
                      </label>}
                    </div>
                    {expandedAudioGroup === groupId ? <div id={`legiscast-${structure.id}`} className="grid gap-2">
                    {tracks.map((audio) => {
                      const changeLabel = audioBlockChange(audio);
                      const freshness = legiscastTrackFreshness(audio);
                      const manualLabel = manualFreshnessLabel(audio);
                      return <article
                        key={audio.id}
                        className="grid gap-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-blue-700 px-2 py-1 text-xs font-black text-white">Áudio {audio.ordem}</span>
                            <strong>{audioDisplayTitle(audio, structures)}</strong>
                          </div>
                          <p className="text-sm text-slate-600">
                            {audio.descricao || "Sem descrição"}
                          </p>
                          <p className="text-xs text-slate-500">
                            {formatDuration(audio.duracao_segundos)} ·{" "}
                            {formatSize(audio.final_size_bytes)} ·{" "}
                            {audio.ativo ? "Ativo" : "Inativo"} · incluído em {" "}
                            {formatUpdatedAt(audio.created_at)} · publicado em {" "}
                            {formatPublicationDate(audio.publicado_em)} · atualizado em{" "}
                            {formatUpdatedAt(audio.updated_at)}
                          </p>
                          <p className={freshness === "check" ? "mt-1 text-xs font-bold text-blue-800" : freshness === "outdated" ? "mt-1 text-xs font-bold text-red-700" : freshness === "inactive" ? "mt-1 text-xs font-bold text-slate-600" : "mt-1 text-xs font-bold text-emerald-700"}>
                            {freshness === "check" ? "Conferir dispositivos" : freshness === "outdated" ? "⚠ Áudio desatualizado" : freshness === "inactive" ? "Áudio inativo" : "✓ Áudio atual"}
                            {manualLabel ? ` · ${manualLabel}` : ""}
                            {changeLabel}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="admin-button"
                            disabled={actionId === audio.id}
                            onClick={() =>
                              void audioOperation("preview", audio.id)
                            }
                          >
                            Ouvir
                          </button>
                          <button
                            type="button"
                            className="admin-button"
                            disabled={actionId === audio.id}
                            onClick={() => void audioOperation("download", audio.id)}
                          >
                            Baixar áudio
                          </button>
                          {audio.mp3_available ? <button
                            type="button"
                            className="admin-button"
                            disabled={actionId === audio.id}
                            onClick={() => void audioOperation("download-mp3", audio.id)}
                          >
                            Baixar MP3
                          </button> : null}
                          <button
                            type="button"
                            className="admin-button"
                            onClick={() => setEditingAudio(audio)}
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            className="admin-button"
                            disabled={!coverageAvailable}
                            onClick={() => setCoverageAudio(audio)}
                          >
                            Cobertura{coverageForAudio(audio.id).length ? ` (${coverageForAudio(audio.id).length})` : ""}
                          </button>
                          <button
                            type="button"
                            className="admin-button"
                            disabled={actionId === audio.id}
                            onClick={() =>
                              void audioOperation("update", audio.id, {
                                ativo: !audio.ativo,
                              })
                            }
                          >
                            {audio.ativo ? "Desativar" : "Ativar"}
                          </button>
                          <button
                            type="button"
                            className="admin-button"
                            disabled={actionId === `freshness:${audio.id}`}
                            onClick={() => openFreshness(audio, freshness === "outdated" || freshness === "check" ? "mark_current" : "mark_outdated")}
                          >
                            {freshness === "outdated" || freshness === "check" ? "Confirmar revisão" : "Marcar desatualizado"}
                          </button>
                          {freshness === "check" ? <button type="button" className="admin-button secondary" disabled={actionId === `freshness:${audio.id}`} onClick={() => openFreshness(audio, "mark_outdated")}>Marcar desatualizado</button> : null}
                          <button
                            type="button"
                            className="admin-button"
                            onClick={() => setDeletingAudio(audio)}
                          >
                            Excluir
                          </button>
                        </div>
                        {previewAudioId === audio.id && previewUrl ? (
                          <div className="grid gap-2">
                            <audio
                              className="w-full"
                              controls
                              src={previewUrl}
                            />
                            <button
                              type="button"
                              className="admin-button w-fit"
                              onClick={() => {
                                setPreviewAudioId(null);
                                setPreviewUrl("");
                              }}
                            >
                              Fechar prévia
                            </button>
                          </div>
                        ) : null}
                      </article>;
                    })}
                    </div> : null}
                  </div>
                );
              },
            )}
            {!scope && structureFilter === "all" && selectedTracks.filter((audio) => audio.structure_id === null)
              .length ? (
              <div className="grid gap-2">
                <button type="button" className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-left" aria-expanded={expandedAudioGroup === "law-root"} aria-controls="legiscast-law-root" onClick={() => toggleAudioGroup("law-root")}>
                  <h5 className="font-bold text-slate-700">{lawRootLabel(selectedLaw)}</h5>
                  <span className="mt-2 block text-xs font-bold text-blue-700">{expandedAudioGroup === "law-root" ? "Ocultar áudio" : selectedTracks.filter((audio) => audio.structure_id === null).length === 1 ? "Ver áudio" : `Ver ${selectedTracks.filter((audio) => audio.structure_id === null).length} áudios`}</span>
                </button>
                {expandedAudioGroup === "law-root" ? <div id="legiscast-law-root" className="grid gap-2">{selectedTracks
                  .filter((audio) => audio.structure_id === null)
                  .map((audio) => {
                    const changeLabel = audioBlockChange(audio);
                    const freshness = legiscastTrackFreshness(audio);
                    const manualLabel = manualFreshnessLabel(audio);
                    return <article
                      key={audio.id}
                      className="rounded-lg border border-slate-200 p-3"
                    >
                      <strong>
                        {audio.ordem}. {audioDisplayTitle(audio, structures)}
                      </strong>
                      <p className="text-sm text-slate-600">
                        {audio.descricao || "Sem descrição"} ·{" "}
                        {formatDuration(audio.duracao_segundos)} ·{" "}
                        {formatSize(audio.final_size_bytes)} ·{" "}
                        {audio.ativo ? "Ativo" : "Inativo"} · incluído em {formatUpdatedAt(audio.created_at)} · publicado em {formatPublicationDate(audio.publicado_em)}
                      </p>
                      <p className={freshness === "check" ? "mt-1 text-xs font-bold text-blue-800" : freshness === "outdated" ? "mt-1 text-xs font-bold text-red-700" : freshness === "inactive" ? "mt-1 text-xs font-bold text-slate-600" : "mt-1 text-xs font-bold text-emerald-700"}>{freshness === "check" ? "Conferir dispositivos" : freshness === "outdated" ? "⚠ Áudio desatualizado" : freshness === "inactive" ? "Áudio inativo" : "✓ Áudio atual"}{manualLabel ? ` · ${manualLabel}` : ""}{changeLabel}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="admin-button"
                          onClick={() =>
                            void audioOperation("preview", audio.id)
                          }
                        >
                          Ouvir
                        </button>
                        <button
                          type="button"
                          className="admin-button"
                          disabled={actionId === audio.id}
                          onClick={() => void audioOperation("download", audio.id)}
                        >
                          Baixar áudio
                        </button>
                        {audio.mp3_available ? <button
                          type="button"
                          className="admin-button"
                          disabled={actionId === audio.id}
                          onClick={() => void audioOperation("download-mp3", audio.id)}
                        >
                          Baixar MP3
                        </button> : null}
                        <button
                          type="button"
                          className="admin-button"
                          onClick={() => setEditingAudio(audio)}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className="admin-button"
                          disabled={!coverageAvailable}
                          onClick={() => setCoverageAudio(audio)}
                        >
                          Cobertura{coverageForAudio(audio.id).length ? ` (${coverageForAudio(audio.id).length})` : ""}
                        </button>
                        <button
                          type="button"
                          className="admin-button"
                          onClick={() =>
                            void audioOperation("update", audio.id, {
                              ativo: !audio.ativo,
                            })
                          }
                        >
                          {audio.ativo ? "Desativar" : "Ativar"}
                        </button>
                        <button
                          type="button"
                          className="admin-button"
                          disabled={actionId === `freshness:${audio.id}`}
                          onClick={() => openFreshness(audio, freshness === "outdated" || freshness === "check" ? "mark_current" : "mark_outdated")}
                        >
                          {freshness === "outdated" || freshness === "check" ? "Confirmar revisão" : "Marcar desatualizado"}
                        </button>
                          {freshness === "check" ? <button type="button" className="admin-button secondary" disabled={actionId === `freshness:${audio.id}`} onClick={() => openFreshness(audio, "mark_outdated")}>Marcar desatualizado</button> : null}
                        <button
                          type="button"
                          className="admin-button"
                          onClick={() => setDeletingAudio(audio)}
                        >
                          Excluir
                        </button>
                      </div>
                      {previewAudioId === audio.id && previewUrl ? (
                        <audio
                          className="mt-2 w-full"
                          controls
                          src={previewUrl}
                        />
                      ) : null}
                    </article>;
                  })}</div> : null}
              </div>
            ) : null}
            {!selectedTracks.length ? <div className="law-center-empty rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5"><h3>Nenhuma faixa cadastrada</h3><p className="text-sm text-slate-500">Use o formulário desta página para enviar o primeiro áudio da lei. A estrutura pode ser vinculada agora ou depois.</p></div> : null}
          </div>
        ) : (
          <>
            <input
              aria-label="Buscar lei"
              placeholder="Buscar lei..."
              value={lawSearch}
              onChange={(event) => setLawSearch(event.target.value)}
            />
            {visibleLaws.map((law) => {
              const summary = summaryForLaw(audios, law.id);
              return (
                <article
                  key={law.id}
                  className="grid gap-2 rounded-lg border border-slate-200 p-4"
                >
                  <strong>{law.titulo}</strong>
                  <p className="text-sm text-slate-600">
                    {summary.tracks.length} faixas · {summary.active} ativas ·{" "}
                    {formatDuration(summary.duration)}
                    <br />
                    Atualizado em {formatUpdatedAt(summary.updatedAt)}
                  </p>
                  <button
                    type="button"
                    className="admin-button w-fit"
                    onClick={() => setSelectedLawId(law.id)}
                  >
                    Gerenciar áudios
                  </button>
                </article>
              );
            })}
          </>
        )}
      </div>
      {editingAudio ? (
        <div className="fixed inset-0 z-50 grid place-items-end bg-slate-950/40 p-3 sm:place-items-center">
          <form
            className="grid w-full max-w-lg gap-3 rounded-lg bg-white p-4 shadow-xl"
            onSubmit={(event) => void saveEdit(event)}
          >
            <h3 className="font-black">Editar faixa</h3>
            <label>
              Título
              <input name="titulo" defaultValue={editingAudio.titulo ?? ""} />
              <small>
                Opcional. Se ficar vazio, será usado o nome da estrutura
                vinculada.
              </small>
            </label>
            <textarea
              name="descricao"
              defaultValue={editingAudio.descricao ?? ""}
            />
            <input
              name="ordem"
              type="number"
              min="0"
              defaultValue={editingAudio.ordem}
            />
            <select
              name="structure_id"
              defaultValue={editingAudio.structure_id ?? ""}
            >
              <option value="">{lawRootLabel(laws.find((law) => law.id === editingAudio.lei_id))}</option>
              {structureOptions(structures, editingAudio.lei_id).map(
                ({ structure, depth }) => (
                  <option key={structure.id} value={structure.id}>
                    {"— ".repeat(depth)}
                    {structure.tipo}: {structure.nome}
                  </option>
                ),
              )}
            </select>
            <select name="ativo" defaultValue={String(editingAudio.ativo)}>
              <option value="true">Ativo</option>
              <option value="false">Inativo</option>
            </select>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="admin-button"
                onClick={() => setEditingAudio(null)}
              >
                Cancelar
              </button>
              <button
                className="admin-button primary"
                disabled={actionId === editingAudio.id}
              >
                {actionId === editingAudio.id ? "Salvando…" : "Salvar"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
      {coverageAudio ? (
        <div className="fixed inset-0 z-[60] grid place-items-end bg-slate-950/40 p-3 sm:place-items-center" role="dialog" aria-modal="true" aria-labelledby="legiscast-coverage-title">
          <section className="grid max-h-[85vh] w-full max-w-2xl gap-3 overflow-y-auto rounded-lg bg-white p-4 shadow-xl">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 id="legiscast-coverage-title" className="font-black">Cobertura editorial</h3>
                <p className="text-sm text-slate-600">Selecione somente as estruturas que esta faixa efetivamente cobre. A hierarquia não cria cobertura automática.</p>
              </div>
              <button type="button" className="admin-button" onClick={() => setCoverageAudio(null)}>Fechar</button>
            </div>
            <p className="rounded-lg bg-slate-50 p-3 text-sm"><strong>Estrutura principal:</strong> {structureName(structures, coverageAudio.structure_id)}.</p>
            {selectedStudyPlan ? <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm"><strong>Unidade de estudo resultante:</strong> {selectedStudyPlan.units.find((unit) => unit.audioId === coverageAudio.id)?.structureIds.length ?? 0} estrutura(s) nesta única faixa. Coberturas de outros áudios não podem se sobrepor.</p> : null}
            <div className="grid gap-2">
              {structureOptions(structures, coverageAudio.lei_id).map(({ structure, depth }) => {
                const direct = coverageAudio.structure_id === structure.id;
                const selected = coverageForAudio(coverageAudio.id).some((coverage) => coverage.structure_id === structure.id);
                const conflict = coverageConflictsByStructure.get(structure.id);
                const actionKey = `coverage:${coverageAudio.id}:${structure.id}`;
                return <label key={structure.id} className="flex items-start gap-2 rounded border border-slate-200 p-3" style={{ marginLeft: `${depth * 12}px` }}>
                  <input type="checkbox" checked={direct || selected} disabled={direct || actionId === actionKey} onChange={(event) => void setAudioCoverage(coverageAudio, structure, event.target.checked ? "add" : "remove")} />
                  <span><strong>{structure.tipo}: {structure.nome}</strong>{direct ? <small className="ml-2 text-slate-500">vínculo direto</small> : null}{conflict ? <small className="ml-2 text-red-700">conflito com {conflict.audioIds.filter((id) => id !== coverageAudio.id).join(", ")}</small> : null}</span>
                </label>;
              })}
            </div>
          </section>
        </div>
      ) : null}
      {freshnessAudio && selectedLaw ? (
        <FreshnessConfirmation
          audio={freshnessAudio}
          law={selectedLaw}
          action={freshnessAction}
          busy={actionId === `freshness:${freshnessAudio.id}`}
          onCancel={() => setFreshnessAudio(null)}
          onConfirm={(reason) => void setAudioFreshness(freshnessAudio, freshnessAction, reason)}
          onClear={() => void setAudioFreshness(freshnessAudio, "clear")}
        />
      ) : null}
      {deletingAudio ? (
        <DeleteAudioConfirmation
          title={audioDisplayTitle(deletingAudio, structures)}
          busy={actionId === deletingAudio.id}
          onCancel={() => setDeletingAudio(null)}
          onConfirm={() => void audioOperation("delete", deletingAudio.id)}
        />
      ) : null}
    </section>
  );
}
