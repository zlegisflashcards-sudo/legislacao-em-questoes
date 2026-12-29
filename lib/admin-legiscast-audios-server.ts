import "server-only";

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { obterAdministrador } from "@/lib/admin-auth";
import { createLegiscastOriginalUploadUrl, getLegiscastGcpAuthClient, getLegiscastOriginalBucketName, getLegiscastOriginalMetadata, runLegiscastCloudRunJob } from "@/lib/gcp-legiscast-originals-server";
import { LEGISCAST_MAX_ATTEMPTS, LEGISCAST_ORIGINAL_MAX_BYTES, LEGISCAST_ORIGINAL_UPLOAD_TTL_MS, extensionOfLegiscastAudio, isAcceptedLegiscastOriginal } from "@/lib/legiscast-audio-processing";
import { findLegiscastAudioConflicts } from "@/lib/legiscast-audio-duplicates-core";
import { getSupabaseServerClient } from "@/lib/supabase-server";

type Operation = { jobId: string; originalPath: string; expiresAt: number };
type AuthorizeInput = { lawId: unknown; structureId?: unknown; titulo: unknown; descricao: unknown; ordem: unknown; ativo: unknown; fileName: unknown; mime: unknown; sizeBytes: unknown };
type ConfirmInput = { jobId: unknown; operationToken: unknown };
type RetryInput = { jobId: unknown };
type AudioInput = { audioId: unknown; titulo?: unknown; descricao?: unknown; ordem?: unknown; ativo?: unknown; structureId?: unknown };
type AudioFreshnessInput = { audioId: unknown; action: unknown; reason?: unknown };
type AudioCoverageInput = { audioId: unknown; structureId: unknown; action: unknown };
type StructurePdfPageInput = { structureId: unknown; lawId?: unknown; pdfPage?: unknown };
type StructureAudioNotApplicableInput = { structureId: unknown; lawId?: unknown; audioNotApplicable?: unknown };

export class AdminLegiscastAudioError extends Error { constructor(public status: number, message: string) { super(message); } }
function safeAuthorizationErrorMessage(error: unknown) {
  const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message
    : error instanceof Error ? error.message : String(error ?? "Erro técnico sem mensagem.");
  return message
    .replace(/Bearer\s+[^\s]+/gi, "Bearer [redacted]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted-jwt]")
    .replace(/([?&](?:access_token|token|signature|authorization)=)[^&\s]+/gi, "$1[redacted]")
    .slice(0, 500);
}
function safeErrorField(error: unknown, field: "code" | "details" | "hint") {
  if (!error || typeof error !== "object" || !(field in error)) return undefined;
  const value = (error as Record<string, unknown>)[field];
  return value === undefined || value === null ? undefined : safeAuthorizationErrorMessage({ message: String(value) });
}
function logLegiscastJobCreationFailure(error: unknown, payload: ReturnType<typeof fields>, operationId: string) {
  console.error("[legiscast-audio-v2] job-create-failed", {
    stage: "job_create",
    operationId,
    code: safeErrorField(error, "code"),
    message: safeAuthorizationErrorMessage(error),
    details: safeErrorField(error, "details"),
    hint: safeErrorField(error, "hint"),
    lawId: payload.lawId,
    structureId: payload.structureId,
    originalMime: payload.mime,
    originalExtension: payload.extension,
    originalSizeBytes: payload.sizeBytes,
  });
}
function logLegiscastUploadAuthorizationFailure(error: unknown) {
  const details = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const response = details.response && typeof details.response === "object" ? details.response as Record<string, unknown> : {};
  const status = typeof details.code === "number" ? details.code : typeof response.status === "number" ? response.status : undefined;
  const code = typeof details.code === "string" ? details.code : undefined;
  console.error("legiscast_upload_authorization_failed", { errorName: error instanceof Error ? error.name : "UnknownError", message: safeAuthorizationErrorMessage(error), status, code });
}
async function requireAdmin() { const user = await obterAdministrador(); if (!user) throw new AdminLegiscastAudioError(401, "Autenticação administrativa obrigatória."); return user; }
function positiveInteger(value: unknown, optional = false) { if ((value === null || value === undefined || value === "") && optional) return null; const parsed = Number(value); if (!Number.isSafeInteger(parsed) || parsed < 0) throw new AdminLegiscastAudioError(400, "Número inválido."); return parsed; }
function positivePdfPage(value: unknown) { if (value === null || value === undefined || value === "") return null; const parsed = Number(value); if (!Number.isSafeInteger(parsed) || parsed < 1) throw new AdminLegiscastAudioError(400, "A página do PDF deve ser um número inteiro maior ou igual a 1."); return parsed; }
function freshnessReason(value: unknown) { const reason = String(value ?? "").trim(); if (reason.length > 2000) throw new AdminLegiscastAudioError(400, "O motivo da atualização deve ter no máximo 2.000 caracteres."); return reason || null; }
function booleanValue(value: unknown) { if (typeof value !== "boolean") throw new AdminLegiscastAudioError(400, "A marcação de áudio não se aplica é inválida."); return value; }
function signingKey() { const key = process.env.SUPABASE_SERVICE_ROLE_KEY; if (!key) throw new AdminLegiscastAudioError(500, "Configuração do servidor indisponível."); return key; }
function sign(value: string) { return createHmac("sha256", signingKey()).update(value).digest("base64url"); }
function createOperationToken(operation: Operation) { const payload = Buffer.from(JSON.stringify(operation)).toString("base64url"); return `${payload}.${sign(payload)}`; }
function readOperationToken(token: unknown) {
  const [payload, supplied, ...extra] = String(token ?? "").split("."); if (!payload || !supplied || extra.length) throw new AdminLegiscastAudioError(403, "Autorização de upload inválida.");
  const expected = sign(payload); if (supplied.length !== expected.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) throw new AdminLegiscastAudioError(403, "Autorização de upload inválida.");
  let operation: Operation; try { operation = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { throw new AdminLegiscastAudioError(403, "Autorização de upload inválida."); }
  if (!/^[0-9a-f-]{36}$/i.test(operation.jobId) || typeof operation.originalPath !== "string" || operation.expiresAt <= Date.now()) throw new AdminLegiscastAudioError(403, "Autorização de upload expirada."); return operation;
}
async function activeLaw(lawId: number) { const db = getSupabaseServerClient(); const { data, error } = await db.from("leis").select("id,slug").eq("id", lawId).eq("ativo", true).maybeSingle(); if (error || !data) throw new AdminLegiscastAudioError(400, "Lei inválida."); return { db, law: data }; }
function fields(input: AuthorizeInput) {
  const lawId = positiveInteger(input.lawId) as number; const title = String(input.titulo ?? "").trim() || null; const description = String(input.descricao ?? "").trim() || null; const order = positiveInteger(input.ordem, true) ?? 0; const active = input.ativo !== false;
  const fileName = String(input.fileName ?? "").trim(); const mime = String(input.mime ?? "").trim().toLowerCase(); const sizeBytes = positiveInteger(input.sizeBytes) as number;
  if (!fileName || !isAcceptedLegiscastOriginal(fileName, mime)) throw new AdminLegiscastAudioError(400, "Aceitamos somente arquivos MP3, M4A, WAV ou MP4.");
  if (!sizeBytes) throw new AdminLegiscastAudioError(400, "Selecione um arquivo de áudio ou vídeo com faixa de áudio."); if (sizeBytes > LEGISCAST_ORIGINAL_MAX_BYTES) throw new AdminLegiscastAudioError(400, "O arquivo original deve ter no máximo 500 MB.");
  const structureId = positiveInteger(input.structureId, true); return { lawId, structureId, title, description, order, active, mime, sizeBytes, extension: extensionOfLegiscastAudio(fileName) };
}
function statusLabel(status: string) { return ({ pendente: "Na fila", processando: "Processando", concluido: "Concluído", erro: "Erro", cancelado: "Cancelado" } as Record<string, string>)[status] ?? status; }
const adminLegiscastAudioColumns = "id,lei_id,structure_id,titulo,descricao,duracao_segundos,ordem,ativo,storage_path,publicado_em,created_at,updated_at,leis(titulo,slug)";
function isMissingLegiscastFreshnessSchema(error: { code?: string | null; message?: string | null } | null) { return error?.code === "42703" || /situacao_atualizacao_(?:manual|em|motivo|alteracao)/i.test(String(error?.message ?? "")); }
type AdminLegiscastAudioResult = { data: Array<{ id: string; lei_id: number; structure_id: number | null; ativo: boolean; storage_path: string; [key: string]: unknown }> | null; error: { code?: string | null; message?: string | null } | null };

export async function listAdminLegiscastAudios(lawSlug?: string | null) {
  await requireAdmin(); const db = getSupabaseServerClient(); const normalizedSlug = String(lawSlug ?? "").trim();
  if (normalizedSlug && !/^[a-z0-9-]{1,160}$/.test(normalizedSlug)) throw new AdminLegiscastAudioError(400, "Lei inválida.");
  let lawsRequest = db.from("leis").select("id,slug,titulo,houve_alteracao_legislativa,ultima_alteracao_referencia,ultima_alteracao_data").eq("ativo", true).order("titulo");
  if (normalizedSlug) lawsRequest = lawsRequest.eq("slug", normalizedSlug);
  const laws = await lawsRequest;
  if (laws.error) throw new AdminLegiscastAudioError(503, "Não foi possível carregar os áudios do LegisCast.");
  if (normalizedSlug && !laws.data?.length) {
    // Older Publicador versions use this administrative GET to identify the
    // law and compare its hierarchy. Keep the fallback read-only and scoped to
    // one explicitly selected draft; do not return audio or processing data.
    const drafts = await db.from("leis").select("id,slug,titulo")
      .eq("slug", normalizedSlug).eq("ativo", false).eq("status_publicacao", "em_breve").limit(1);
    if (drafts.error) throw new AdminLegiscastAudioError(503, "Não foi possível consultar a lei.");
    const draft = drafts.data?.[0];
    if (!draft) throw new AdminLegiscastAudioError(404, "Lei ativa não encontrada.");
    const draftStructure = await db.from("law_structure").select("id,lei_id,parent_id,tipo,nome,ordem")
      .eq("lei_id", Number(draft.id)).eq("ativo", true).order("ordem").order("id");
    if (draftStructure.error) throw new AdminLegiscastAudioError(503, "Não foi possível carregar a estrutura da lei.");
    return {
      laws: [{ ...draft, ativo: false, status_publicacao: "em_breve" as const }],
      structures: draftStructure.data ?? [],
      audios: [], jobs: [], coverages: [], blockChanges: [], duplicateConflicts: [],
      coverageAvailable: false, blockFreshnessAvailable: false,
      originalMaxBytes: LEGISCAST_ORIGINAL_MAX_BYTES, finalMaxBytes: 50 * 1024 * 1024,
    };
  }
  const lawId = normalizedSlug ? Number(laws.data?.[0]?.id) : null;
  const audioRequest = (withFreshness: boolean) => {
    let request = withFreshness
      ? db.from("legiscast_audios").select("id,lei_id,structure_id,titulo,descricao,duracao_segundos,ordem,ativo,storage_path,publicado_em,created_at,updated_at,situacao_atualizacao_manual,situacao_atualizacao_em,situacao_atualizacao_motivo,situacao_atualizacao_alteracao_referencia,situacao_atualizacao_alteracao_data,leis(titulo,slug)").order("created_at", { ascending: false })
      : db.from("legiscast_audios").select(adminLegiscastAudioColumns).order("created_at", { ascending: false });
    if (lawId !== null) request = request.eq("lei_id", lawId);
    return request;
  };
  const audiosRequest = audioRequest(true);
  let jobsRequest = db.from("legiscast_audio_jobs").select("id,lei_id,structure_id,titulo,status,original_size_bytes,final_path,final_size_bytes,mp3_path,mp3_size_bytes,duracao_segundos,erro_codigo,erro_mensagem,tentativas,created_at,leis(titulo,slug)").order("created_at", { ascending: false }).limit(30);
  let structuresRequest = db.from("law_structure").select("id,lei_id,parent_id,tipo,nome,ordem,pdf_page,audio_not_applicable").eq("ativo", true).order("ordem");
  if (lawId !== null) { jobsRequest = jobsRequest.eq("lei_id", lawId); structuresRequest = structuresRequest.eq("lei_id", lawId); }
  const [rawAudios, jobs, structures] = await Promise.all([audiosRequest, jobsRequest, structuresRequest]);
  let audios = rawAudios as unknown as AdminLegiscastAudioResult;
  if (audios.error && isMissingLegiscastFreshnessSchema(audios.error)) audios = await audioRequest(false) as unknown as AdminLegiscastAudioResult;
  if (audios.error || jobs.error || structures.error) throw new AdminLegiscastAudioError(503, "Não foi possível carregar os áudios do LegisCast.");
  // A migration de cobertura pode ainda não estar aplicada. Nesse intervalo a
  // administração e o LegisCast preservam exatamente a cobertura direta.
  let coverageRequest = db.from("legiscast_audio_structure_coverage").select("audio_id,lei_id,structure_id,created_at,created_by");
  if (lawId !== null) coverageRequest = coverageRequest.eq("lei_id", lawId);
  const coverage = await coverageRequest;
  // A data é armazenada no bloco, não no áudio: assim uma nova gravação volta
  // automaticamente a ser atual e uma alteração posterior volta a sinalizar a
  // faixa anterior. Em bases durante a transição da migration, preservamos o
  // cálculo anterior sem interromper o acervo administrativo.
  const blockChangeRows = [];
  let blockFreshnessAvailable = true;
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    let request = db.from("legislative_references")
      .select("lei_id,structure_id,legislacao_atualizada_em,created_at,ordem")
      .not("legislacao_atualizada_em", "is", null)
      .or("situacao.is.null,situacao.neq.arquivada")
      .order("id");
    if (lawId !== null) request = request.eq("lei_id", lawId);
    const page = await request.range(from, from + pageSize - 1);
    if (page.error) {
      if (page.error.code !== "42703") throw new AdminLegiscastAudioError(503, "Não foi possível conferir as alterações legislativas.");
      blockFreshnessAvailable = false;
      break;
    }
    blockChangeRows.push(...page.data);
    if (page.data.length < pageSize) break;
  }
  const audioPaths = (audios.data ?? []).map((audio) => audio.storage_path);
  const mp3Jobs = audioPaths.length
    ? await db.from("legiscast_audio_jobs").select("final_path").eq("status", "concluido").not("mp3_path", "is", null).in("final_path", audioPaths)
    : { data: [], error: null };
  if (mp3Jobs.error) throw new AdminLegiscastAudioError(503, "Não foi possível carregar as versões MP3 do LegisCast.");
  const mp3ByFinalPath = new Set((mp3Jobs.data ?? []).map((job) => job.final_path));
  const audioRows = audios.data ?? [];
  const coverageRows = coverage.error ? [] : coverage.data ?? [];
  const duplicateConflicts = findLegiscastAudioConflicts(audioRows.map((audio) => ({
    id: audio.id,
    leiId: audio.lei_id,
    structureId: audio.structure_id,
    order: typeof audio.ordem === "number" ? audio.ordem : null,
    active: audio.ativo,
    coveredStructureIds: coverageRows.filter((entry) => entry.audio_id === audio.id).map((entry) => entry.structure_id),
  })));
  return { laws: laws.data ?? [], audios: audioRows.map((audio) => ({ ...audio, mp3_available: mp3ByFinalPath.has(audio.storage_path) })), structures: structures.data ?? [], coverages: coverageRows, blockChanges: blockChangeRows, blockFreshnessAvailable, duplicateConflicts, coverageAvailable: !coverage.error, jobs: (jobs.data ?? []).map((job) => ({ ...job, statusLabel: statusLabel(job.status) })), originalMaxBytes: LEGISCAST_ORIGINAL_MAX_BYTES, finalMaxBytes: 50 * 1024 * 1024 };
}

export async function updateAdminLegiscastStructurePdfPage(input: StructurePdfPageInput) { await requireAdmin(); const structureId = positiveInteger(input.structureId) as number; const lawId = positiveInteger(input.lawId, true); const pdfPage = positivePdfPage(input.pdfPage); const db = getSupabaseServerClient(); let request = db.from("law_structure").update({ pdf_page: pdfPage, updated_at: new Date().toISOString() }).eq("id", structureId); if (lawId !== null) request = request.eq("lei_id", lawId); const result = await request.select("id").maybeSingle(); if (result.error) throw new AdminLegiscastAudioError(503, "Não foi possível atualizar a página da estrutura."); if (!result.data) throw new AdminLegiscastAudioError(404, "Estrutura não encontrada."); return { id: structureId, pdfPage }; }

export async function updateAdminLegiscastStructureAudioNotApplicable(input: StructureAudioNotApplicableInput) { await requireAdmin(); const structureId = positiveInteger(input.structureId) as number; const lawId = positiveInteger(input.lawId, true); const audioNotApplicable = booleanValue(input.audioNotApplicable); const db = getSupabaseServerClient(); let request = db.from("law_structure").update({ audio_not_applicable: audioNotApplicable, updated_at: new Date().toISOString() }).eq("id", structureId); if (lawId !== null) request = request.eq("lei_id", lawId); const result = await request.select("id,audio_not_applicable").maybeSingle(); if (result.error) throw new AdminLegiscastAudioError(503, "Não foi possível atualizar a marcação de áudio da estrutura."); if (!result.data) throw new AdminLegiscastAudioError(404, "Estrutura não encontrada."); return { id: structureId, audioNotApplicable: result.data.audio_not_applicable }; }

export async function updateAdminLegiscastAudioCoverage(input: AudioCoverageInput) {
  const actor = await requireAdmin();
  const { db, audio } = await audioForAdmin(input.audioId);
  const structureId = positiveInteger(input.structureId) as number;
  const action = String(input.action ?? "");
  if (action !== "add" && action !== "remove") throw new AdminLegiscastAudioError(400, "Ação de cobertura inválida.");
  const result = await db.rpc("admin_set_legiscast_audio_structure_coverage", {
    p_actor_user_id: actor.id,
    p_audio_id: audio.id,
    p_structure_id: structureId,
    p_action: action,
  });
  if (result.error) {
    if (result.error.code === "PGRST202" || result.error.code === "42P01" || result.error.code === "42883") {
      throw new AdminLegiscastAudioError(503, "As coberturas editoriais ainda não estão disponíveis. A migration correspondente precisa ser aplicada.");
    }
    throw new AdminLegiscastAudioError(400, action === "add" ? "Não foi possível confirmar a cobertura desta estrutura." : "Não foi possível remover a cobertura desta estrutura.");
  }
  return result.data;
}

export async function updateAdminLegiscastAudioFreshness(input: AudioFreshnessInput) {
  const actor = await requireAdmin();
  const { db, audio } = await audioForAdmin(input.audioId);
  const action = String(input.action ?? "");
  if (action !== "mark_outdated" && action !== "mark_current" && action !== "clear") {
    throw new AdminLegiscastAudioError(400, "Ação de atualização do áudio inválida.");
  }
  const result = await db.rpc("admin_set_legiscast_audio_freshness", {
    p_actor_user_id: actor.id,
    p_audio_id: audio.id,
    p_action: action,
    p_reason: freshnessReason(input.reason),
  });
  if (result.error) {
    if (result.error.code === "PGRST202" || result.error.code === "42P01" || result.error.code === "42883") {
      throw new AdminLegiscastAudioError(503, "O controle de atualização do LegisCast ainda não está disponível. A migration correspondente precisa ser aplicada.");
    }
    throw new AdminLegiscastAudioError(400, "Não foi possível registrar a situação de atualização deste áudio.");
  }
  return result.data;
}

export async function authorizeAdminLegiscastOriginal(input: AuthorizeInput) {
  await requireAdmin(); const payload = fields(input); const { db, law } = await activeLaw(payload.lawId); if (payload.structureId) { const structure = await db.from("law_structure").select("id").eq("id", payload.structureId).eq("lei_id", payload.lawId).maybeSingle(); if (structure.error || !structure.data) throw new AdminLegiscastAudioError(400, "Estrutura inválida para esta lei."); } const id = randomUUID(); const originalPath = `legiscast-audio-original/${id}/original.${payload.extension}`; const finalPath = `${law.slug}/${id}.m4a`; const mp3Path = `${law.slug}/${id}.mp3`;
  const created = await db.from("legiscast_audio_jobs").insert({ id, lei_id: payload.lawId, structure_id: payload.structureId, titulo: payload.title, descricao: payload.description, ordem: payload.order, ativo: payload.active, original_bucket: getLegiscastOriginalBucketName(), original_path: originalPath, original_mime: payload.mime, original_size_bytes: payload.sizeBytes, final_path: finalPath, mp3_path: mp3Path }).select("id").single();
  if (created.error) { logLegiscastJobCreationFailure(created.error, payload, id); throw new AdminLegiscastAudioError(503, "Não foi possível criar o processamento do áudio."); }
  try { const uploadUrl = await createLegiscastOriginalUploadUrl(originalPath, payload.mime, id); return { jobId: id, uploadUrl, originalPath, operationToken: createOperationToken({ jobId: id, originalPath, expiresAt: Date.now() + LEGISCAST_ORIGINAL_UPLOAD_TTL_MS }) }; }
  catch (error) { logLegiscastUploadAuthorizationFailure(error); await db.from("legiscast_audio_jobs").update({ status: "erro", erro_codigo: "upload_authorization_failed", erro_mensagem: safeAuthorizationErrorMessage(error), finished_at: new Date().toISOString() }).eq("id", id); throw new AdminLegiscastAudioError(502, "Não foi possível autorizar o envio do original."); }
}

export async function confirmAdminLegiscastOriginal(input: ConfirmInput) {
  await requireAdmin(); const jobId = String(input.jobId ?? ""); const operation = readOperationToken(input.operationToken); if (operation.jobId !== jobId) throw new AdminLegiscastAudioError(403, "Autorização de upload inválida."); const db = getSupabaseServerClient();
  const { data: job, error } = await db.from("legiscast_audio_jobs").select("id,status,original_bucket,original_path,original_mime,original_size_bytes").eq("id", jobId).maybeSingle();
  if (error || !job || job.original_path !== operation.originalPath || job.original_bucket !== getLegiscastOriginalBucketName()) throw new AdminLegiscastAudioError(404, "Processamento não encontrado."); if (job.status === "cancelado") throw new AdminLegiscastAudioError(409, "Este processamento foi cancelado e não pode ser retomado."); if (job.status === "concluido" || job.status === "processando") return { jobId, status: job.status };
  let metadata: { size?: string | number | null; contentType?: string | null }; try { metadata = await getLegiscastOriginalMetadata(job.original_path, { auth: getLegiscastGcpAuthClient(), bucket: job.original_bucket, jobId }); } catch { throw new AdminLegiscastAudioError(400, "O arquivo original não foi encontrado no armazenamento temporário."); }
  const size = Number(metadata.size); const mime = String(metadata.contentType ?? "").toLowerCase();
  if (!Number.isSafeInteger(size) || size < 1 || size > LEGISCAST_ORIGINAL_MAX_BYTES || size !== Number(job.original_size_bytes) || mime !== job.original_mime) { await db.from("legiscast_audio_jobs").update({ status: "erro", erro_codigo: "invalid_original", erro_mensagem: "Metadados do arquivo original não conferem.", finished_at: new Date().toISOString() }).eq("id", jobId); throw new AdminLegiscastAudioError(400, "O arquivo enviado não passou na validação."); }
  const queued = await db.from("legiscast_audio_jobs").update({ status: "pendente", updated_at: new Date().toISOString() }).eq("id", jobId).in("status", ["pendente", "erro"]).select("id").maybeSingle(); if (queued.error || !queued.data) throw new AdminLegiscastAudioError(409, "O processamento não está disponível para iniciar.");
  try { await runLegiscastCloudRunJob(jobId); } catch (error) { await db.from("legiscast_audio_jobs").update({ status: "erro", erro_codigo: "dispatch_failed", erro_mensagem: error instanceof Error ? error.message.slice(0, 500) : "Falha ao iniciar worker.", finished_at: new Date().toISOString() }).eq("id", jobId); throw new AdminLegiscastAudioError(502, "O original foi enviado, mas não foi possível iniciar o processamento."); }
  return { jobId, status: "pendente" };
}

export async function retryAdminLegiscastAudioJob(input: RetryInput) {
  await requireAdmin(); const jobId = String(input.jobId ?? ""); const db = getSupabaseServerClient(); const { data: job, error } = await db.from("legiscast_audio_jobs").select("id,status,tentativas").eq("id", jobId).maybeSingle();
  if (error || !job) throw new AdminLegiscastAudioError(404, "Processamento não encontrado."); if (job.status === "concluido") return { jobId, status: "concluido" }; if (job.status !== "erro" || job.tentativas >= LEGISCAST_MAX_ATTEMPTS) throw new AdminLegiscastAudioError(400, "Este processamento não pode mais ser repetido.");
  await db.from("legiscast_audio_jobs").update({ status: "pendente", erro_codigo: null, erro_mensagem: null, finished_at: null, updated_at: new Date().toISOString() }).eq("id", jobId).eq("status", "erro");
  try { await runLegiscastCloudRunJob(jobId); } catch { await db.from("legiscast_audio_jobs").update({ status: "erro", erro_codigo: "dispatch_failed", erro_mensagem: "Falha ao iniciar worker.", finished_at: new Date().toISOString() }).eq("id", jobId); throw new AdminLegiscastAudioError(502, "Não foi possível iniciar nova tentativa."); }
  return { jobId, status: "pendente" };
}

function downloadFileName(lawTitle: string, title: string | null, path: string) { const extension = path.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "m4a"; const clean = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "LegisCast"; return `${clean(lawTitle)}-${clean(title || "LegisCast")}.${extension}`; }
async function audioForAdmin(audioId: unknown) { const id = String(audioId ?? ""); if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AdminLegiscastAudioError(400, "Áudio inválido."); const db = getSupabaseServerClient(); const result = await db.from("legiscast_audios").select("id,lei_id,titulo,storage_path").eq("id", id).maybeSingle(); if (result.error || !result.data) throw new AdminLegiscastAudioError(404, "Áudio não encontrado."); const law = await db.from("leis").select("titulo").eq("id", result.data.lei_id).maybeSingle(); if (law.error || !law.data) throw new AdminLegiscastAudioError(404, "Lei do áudio não encontrada."); return { db, audio: result.data, law: law.data }; }
export async function updateAdminLegiscastAudio(input: AudioInput) { await requireAdmin(); const { db, audio } = await audioForAdmin(input.audioId); const patch: Record<string, unknown> = {}; if (input.titulo !== undefined) patch.titulo = String(input.titulo ?? "").trim() || null; if (input.descricao !== undefined) patch.descricao = String(input.descricao).trim() || null; if (input.ordem !== undefined) patch.ordem = positiveInteger(input.ordem); if (input.ativo !== undefined) patch.ativo = input.ativo === true; if (input.structureId !== undefined) { const structureId = positiveInteger(input.structureId, true); if (structureId) { const structure = await db.from("law_structure").select("id").eq("id", structureId).eq("lei_id", audio.lei_id).maybeSingle(); if (structure.error || !structure.data) throw new AdminLegiscastAudioError(400, "Estrutura inválida para esta lei."); } patch.structure_id = structureId; } patch.updated_at = new Date().toISOString(); const result = await db.from("legiscast_audios").update(patch).eq("id", audio.id); if (result.error) throw new AdminLegiscastAudioError(503, "Não foi possível atualizar o áudio."); return { id: audio.id }; }
export async function previewAdminLegiscastAudio(input: AudioInput) { await requireAdmin(); const { db, audio } = await audioForAdmin(input.audioId); const signed = await db.storage.from("legiscast-audio").createSignedUrl(audio.storage_path, 600); if (signed.error || !signed.data?.signedUrl) throw new AdminLegiscastAudioError(503, "Não foi possível criar a prévia."); return { url: signed.data.signedUrl }; }
export async function downloadAdminLegiscastAudio(input: AudioInput) { await requireAdmin(); const { db, audio, law } = await audioForAdmin(input.audioId); const signed = await db.storage.from("legiscast-audio").createSignedUrl(audio.storage_path, 120, { download: downloadFileName(law.titulo, audio.titulo, audio.storage_path) }); if (signed.error || !signed.data?.signedUrl) throw new AdminLegiscastAudioError(503, "Não foi possível preparar o download."); return { url: signed.data.signedUrl }; }
export async function downloadAdminLegiscastMp3(input: AudioInput) { await requireAdmin(); const { db, audio, law } = await audioForAdmin(input.audioId); const job = await db.from("legiscast_audio_jobs").select("mp3_path").eq("final_path", audio.storage_path).eq("status", "concluido").not("mp3_path", "is", null).maybeSingle(); if (job.error || !job.data?.mp3_path) throw new AdminLegiscastAudioError(404, "A versão MP3 ainda não está disponível para este áudio."); const signed = await db.storage.from("legiscast-audio").createSignedUrl(job.data.mp3_path, 120, { download: downloadFileName(law.titulo, audio.titulo, job.data.mp3_path) }); if (signed.error || !signed.data?.signedUrl) throw new AdminLegiscastAudioError(503, "Não foi possível preparar o download MP3."); return { url: signed.data.signedUrl }; }
export async function deleteAdminLegiscastAudio(input: AudioInput) { await requireAdmin(); const { db, audio } = await audioForAdmin(input.audioId); const removed = await db.storage.from("legiscast-audio").remove([audio.storage_path]); if (removed.error) throw new AdminLegiscastAudioError(503, "Não foi possível remover o arquivo do áudio."); const deleted = await db.from("legiscast_audios").delete().eq("id", audio.id); if (deleted.error) throw new AdminLegiscastAudioError(503, "Arquivo removido, mas o registro não pôde ser excluído."); return { id: audio.id }; }
