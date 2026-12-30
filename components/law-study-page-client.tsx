"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { StudentAreaTabs } from "@/components/student-area-tabs";
import { CampaignPerformanceDonut } from "@/components/campaign-performance-donut";
import { getAnkiYoutubeEmbedUrl } from "@/lib/anki-study";
import { resolveLawStudyPlatformTutorials, type AnkiTutorialSettings } from "@/lib/anki-tutorial-settings";
import { LAW_STUDY_PLATFORMS, type LawStudyData, type LawStudyMaterial } from "@/lib/law-study";
import { compareQuestionStructureNames } from "@/lib/questoes-structure";
import { competitiveCampaignPerformance } from "@/lib/law-campaign-attempt-performance";
import { questionsForLawStudyContext, selectLawStudyContext, shouldShowLawStudyContextSelector } from "@/lib/law-study-context-selection";

type CampaignLevel = { chave: string; concluido: boolean };
type Campaign = { status: "nao_iniciada" | "em_andamento" | "concluida"; progress: number; lawProgress?: { total: number; answered: number; unanswered: number; progress: number; completed: boolean }; bestScore?: number | null; score?: number; correct?: number; errors?: number; record?: { score: number; correct: number; errors: number } | null; result?: { score?: number; correct?: number; errors?: number; position?: number | null }; levels?: CampaignLevel[] };
type StructureQuestion = { id: string; structure_id: number | null };
type StructureNode = { id: number; parent_id: number | null; nome: string; ordem: number };
type QuestionSourceLaw = { slug: string; questions: StructureQuestion[]; structure?: StructureNode[] };
type StudyContext = { recorteId: string | null; nome: string; questionCount: number; structureIds: number[] | null; questionIds?: string[]; availability?: "ready" | "coming_soon" };
type ReviewCounts = { errors: number; favorites: number; unanswered: number };
// Mantém o componente renderizável com o requester de fixture, sem inicializar
// credenciais do cliente até que um fluxo autenticado realmente as solicite.
const supabase = { auth: { getSession: async () => (await import("@/lib/supabase")).supabase.auth.getSession() } };

export function LawStudyPageClient({ slug, ankiTutorialSettings, publicStudy, embedded = false, compact = false, recorteId: embeddedRecorteId, requester }: { slug: string; ankiTutorialSettings: AnkiTutorialSettings | null; publicStudy?: LawStudyData; embedded?: boolean; compact?: boolean; recorteId?: string | null; requester?: (path: string, method?: string) => Promise<unknown> }) {
  const searchParams = useSearchParams();
  const recorteId = embedded ? embeddedRecorteId ?? null : searchParams.get("recorte_id");
  const [study, setStudy] = useState<LawStudyData | null>(publicStudy ?? null);
  const [campaign, setCampaign] = useState<Campaign | null>(publicStudy ? { status: "nao_iniciada", progress: 0 } : null);
  const [sourceLaw, setSourceLaw] = useState<QuestionSourceLaw | null>(null);
  const [contexts, setContexts] = useState<StudyContext[]>([]);
  const [newQuestionsByStructure, setNewQuestionsByStructure] = useState<Record<string, number>>({});
  const [contextsLoaded, setContextsLoaded] = useState(Boolean(publicStudy));
  const [error, setError] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [reviewCounts, setReviewCounts] = useState<ReviewCounts | null>(null);
  const [pdfDownloading, setPdfDownloading] = useState(false);
  const [pdfError, setPdfError] = useState("");

  const request = useCallback(async (path: string, method = "GET") => {
    if (requester) return requester(path, method) as Promise<Record<string, unknown>>;
    const { supabase } = await import("@/lib/supabase");
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) { window.location.replace(`/conta?modo=login&retorno=${encodeURIComponent(window.location.pathname + window.location.search)}`); return null; }
    const response = await fetch(path, { method, headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || "Não foi possível carregar esta lei.");
    return result;
  }, [requester, slug]);

  useEffect(() => {
    if (publicStudy) return;
    let active = true;
    void (async () => {
      try {
        const scopeQuery = recorteId ? `?recorte_id=${encodeURIComponent(recorteId)}` : "";
        // The law, campaign and structure are required to open the page. The
        // badge counts below are supplementary, so they must not keep the
        // whole study surface in a loading state when their requests are slow.
        const [law, state, structure, availableContexts] = await Promise.all([
          request(`/api/aluno/estudar/lei/${encodeURIComponent(slug)}${scopeQuery}`),
          request(`/api/aluno/estudar/lei/${encodeURIComponent(slug)}/campanha?resumo=1${recorteId ? `&recorte_id=${encodeURIComponent(recorteId)}` : ""}`),
          request(`/api/questoes/estrutura?slug=${encodeURIComponent(slug)}${recorteId ? `&recorte_id=${encodeURIComponent(recorteId)}` : ""}`),
          request(`/api/aluno/estudar/lei/${encodeURIComponent(slug)}/contextos`),
        ]);
        if (!active) return;
        if (law?.study) setStudy(law.study);
        if (state) setCampaign(state);
        const found = Array.isArray(structure?.laws) ? structure.laws.find((item: QuestionSourceLaw) => item.slug === slug.toLowerCase()) : null;
        if (!found) throw new Error("Não foi possível carregar a estrutura desta lei.");
        setSourceLaw(found);
        setContexts(Array.isArray(availableContexts?.contexts) ? availableContexts.contexts : []);
        setContextsLoaded(true);
        void Promise.all([
          request(`/api/aluno/estudar/lei/${encodeURIComponent(slug)}/novas-por-bloco${recorteId ? `?recorte_id=${encodeURIComponent(recorteId)}` : ""}`),
          request(`/api/aluno/estudar/lei/${encodeURIComponent(slug)}/revisao${recorteId ? `?recorte_id=${encodeURIComponent(recorteId)}` : ""}`),
        ]).then(([newQuestions, reviews]) => {
          if (!active) return;
          setNewQuestionsByStructure(newQuestions?.counts && typeof newQuestions.counts === "object" ? newQuestions.counts : {});
          if (reviews?.counts) setReviewCounts(reviews.counts);
        }).catch(() => {
          // The core study page is already available. Counts can remain in
          // their neutral state and be refreshed on the next visit.
        });
      } catch (caught) { if (active) setError(caught instanceof Error ? caught.message : "Não foi possível carregar esta lei."); }
    })();
    return () => { active = false; };
  }, [slug, publicStudy, recorteId, request]);

  async function reset() {
    setResetting(true);
    try { await request(`/api/aluno/estudar/lei/${encodeURIComponent(slug)}/campanha${recorteId ? `?recorte_id=${encodeURIComponent(recorteId)}` : ""}`, "DELETE"); setCampaign((current) => ({ status: "nao_iniciada", progress: 0, levels: [], bestScore: current?.bestScore, record: current?.record })); setResetOpen(false); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível resetar o Estudo Ativo da Lei."); }
    finally { setResetting(false); }
  }

  if (error) return <Frame publicMode={Boolean(publicStudy)} embedded={embedded}><p className="rounded-2xl border border-red-200 bg-white p-6 text-red-700">{error}</p></Frame>;
  if (!study || !campaign || (!publicStudy && (!sourceLaw || !contextsLoaded))) return <Frame publicMode={Boolean(publicStudy)} embedded={embedded}><p className="rounded-2xl border bg-white p-6 text-slate-600">Carregando sua lei…</p></Frame>;
  if (!publicStudy && contexts.length === 0) return <Frame publicMode={false} embedded={embedded}><p className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">O conteúdo liberado para esta lei está indisponível no momento.</p></Frame>;
  const completed = campaign.lawProgress?.completed ?? campaign.status === "concluida";
  const activeCampaign = !publicStudy && campaign.status === "em_andamento";
  const hasCampaignSummary = completed || activeCampaign || Boolean(campaign.record);
  const statusLabel = completed ? "Concluída" : campaign.status === "em_andamento" ? "Em andamento" : campaign.lawProgress?.answered ? "Em andamento" : "Não iniciada";
  const modeLabel = "Estudo Livre";
  const progress = campaign.lawProgress?.progress ?? (completed ? 100 : campaign.progress);
  const currentAttempt = completed
    ? typeof campaign.result?.correct === "number" && typeof campaign.result.errors === "number" ? { correct: campaign.result.correct, errors: campaign.result.errors } : null
    : typeof campaign.correct === "number" && typeof campaign.errors === "number" ? { correct: campaign.correct, errors: campaign.errors } : null;
  const requestedScopeId = recorteId;
  const requestedFullContext = searchParams.get("contexto") === "completo";
  const openAnki = searchParams.get("anki") === "1";
  const selectedContext = selectLawStudyContext(contexts, requestedScopeId, requestedFullContext);
  const showContextSelector = shouldShowLawStudyContextSelector(contexts, requestedScopeId, requestedFullContext);
  const contextQuery = selectedContext?.recorteId ? `&recorte_id=${encodeURIComponent(selectedContext.recorteId)}` : "";
  const ankiHref = `/estudar/lei/${encodeURIComponent(slug)}/anki${selectedContext?.recorteId ? `?recorte_id=${encodeURIComponent(selectedContext.recorteId)}` : ""}`;
  const visibleQuestions = questionsForLawStudyContext(sourceLaw?.questions ?? [], selectedContext);
  const visibleStructure = sourceLaw ? structureForStudyScope(sourceLaw.structure ?? [], selectedContext?.structureIds ?? null) : [];
  const tree = sourceLaw ? buildTree(visibleStructure, visibleQuestions, newQuestionsByStructure) : [];
  async function downloadStudyPdf() {
    setPdfDownloading(true);
    setPdfError("");
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) throw new Error("Sua sessão expirou. Entre novamente para baixar o PDF.");
      const response = await fetch(`/api/questoes/${encodeURIComponent(slug)}/pdf${selectedContext?.recorteId ? `?recorte_id=${encodeURIComponent(selectedContext.recorteId)}` : ""}`, {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        cache: "no-store",
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.message || "Não foi possível baixar o PDF.");
      }
      const blob = await response.blob();
      const prefix = await blob.slice(0, 5).text();
      if (prefix !== "%PDF-") throw new Error("O arquivo recebido não é um PDF válido.");
      const url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${slug}-questoes.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (caught) {
      setPdfError(caught instanceof Error ? caught.message : "Não foi possível baixar o PDF.");
    } finally {
      setPdfDownloading(false);
    }
  }
  const pdfOnlyMaterial = !publicStudy && !recorteId && selectedContext && !selectedContext.recorteId && selectedContext.questionCount === 0
    ? study.materials.find((material) => material.type === "pdf" && material.accessAvailable)
    : undefined;
  if (pdfOnlyMaterial) return <Frame publicMode={false} embedded={embedded}><PdfOnlyStudyCard study={study} material={pdfOnlyMaterial} /></Frame>;
  if (compact) return <CompactStudyCard study={study} campaign={campaign} slug={slug} recorteId={selectedContext?.recorteId ?? recorteId} />;
  return <Frame publicMode={Boolean(publicStudy)} embedded={embedded}><div className="law-study-layout grid min-w-0 gap-5 sm:gap-6">
    <header className="min-w-0 rounded-3xl border border-blue-100 bg-white p-4 shadow-sm sm:p-7 law-study-hero">
      {study.law.code ? <p className="text-xs font-black uppercase tracking-wide text-blue-700">{study.law.code}</p> : null}
      <h1 className="mt-2 break-words text-3xl font-black tracking-tight text-[#062a5f] sm:text-4xl">{study.law.title}</h1>
      <Link href={ankiHref} className="mt-3 inline-flex min-h-10 items-center rounded-xl border border-blue-700 px-3 py-2 text-sm font-black text-blue-700 transition hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"><span aria-hidden="true" className="mr-2">📥</span>Baixar questões para Anki</Link>
      {!publicStudy && selectedContext ? <button type="button" disabled={pdfDownloading} onClick={() => void downloadStudyPdf()} className="ml-0 mt-3 inline-flex min-h-10 items-center rounded-xl border border-blue-700 px-3 py-2 text-sm font-black text-blue-700 hover:bg-blue-50 disabled:opacity-60 sm:ml-2">{pdfDownloading ? "Gerando PDF…" : "Baixar PDF das questões"}</button> : null}
      {pdfError ? <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{pdfError}</p> : null}
      <section className="law-study-toolbar mt-5 grid min-w-0 gap-4 rounded-2xl bg-blue-50 p-4 sm:mt-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:p-5" aria-label="Estudo ativo"><div className="min-w-0"><p className="text-sm font-black uppercase tracking-wide text-[#062a5f]">Estudo ativo</p>{selectedContext ? <p className="mt-1 text-sm font-semibold text-slate-600">{selectedContext.recorteId ? `Estudo: ${selectedContext.nome}` : "Modo campanha com ranking e desempenho"}</p> : null}<p className="mt-1 text-sm text-slate-600">Status: {statusLabel}</p><div className="mt-4 h-2 overflow-hidden rounded-full bg-blue-100"><span className="block h-full rounded-full bg-blue-700" style={{ width: `${progress}%` }} /></div><p className="mt-2 text-sm font-bold text-slate-700">{progress}% concluído</p>{completed ? <p className="mt-3 text-xs text-slate-600">Novas questões podem ser adicionadas a esta lei ao longo do tempo. Se quiser estudar apenas o conteúdo que ainda não respondeu, use o filtro {`"Não respondidas"`} no modo Teste.</p> : null}{selectedContext?.recorteId ? <p className="mt-3 text-xs font-semibold text-slate-600">Este recorte delimita o conteúdo e o contexto do edital; campanha, score e progresso pertencem à lei.</p> : null}</div>{!completed ? <Link href={`/questoes/${encodeURIComponent(slug)}/estudar${selectedContext?.recorteId ? `?recorte_id=${encodeURIComponent(selectedContext.recorteId)}` : ""}`} className="law-study-button-primary inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-blue-700 px-5 py-3 font-black text-white hover:bg-blue-600 sm:w-auto">{campaign.status === "em_andamento" ? "Continuar estudo" : "Começar estudo"}</Link> : null}</section>
      {hasCampaignSummary ? <section className="mt-5 border-t border-slate-200 pt-5"><div className="grid min-w-0 gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-stretch"><div className="min-w-0 text-center"><p className="text-sm font-black uppercase tracking-wide text-[#062a5f]"><span aria-hidden="true">🏅 </span>Desempenho desta tentativa</p><p className="mt-1 text-left text-sm text-slate-600">{completed ? "Seu Estudo Ativo da Lei foi concluído. O estudo livre não altera score, ranking ou progresso histórico." : "Acompanhe o desempenho da tentativa em andamento."}</p>{currentAttempt ? <CampaignPerformanceDonut compact {...competitiveCampaignPerformance(currentAttempt.correct, currentAttempt.errors)} /> : null}</div>{!publicStudy && completed && campaign.record ? <div className="flex min-w-0 self-stretch sm:justify-end"><div className="flex min-w-[11rem] flex-col rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-center"><p className="text-xs font-black uppercase tracking-wide text-amber-900">Recorde pessoal</p><p className="mt-1 text-2xl font-black text-[#062a5f]">{campaign.record.score.toLocaleString("pt-BR")}</p><p className="mt-1 text-xs font-semibold text-slate-600">Maior pontuação entre campanhas concluídas</p><p className="mt-1 text-[11px] text-slate-500">Permanece após reiniciar o estudo.</p><div className="mt-auto pt-4"><p className="text-xs text-slate-600">Resete a tentativa para tentar bater seu recorde.</p><button type="button" onClick={() => setResetOpen(true)} className="mt-2 min-h-10 w-full rounded-xl border border-blue-700 px-3 py-2 text-xs font-black text-blue-700 hover:bg-blue-50">Resetar tentativa</button></div></div></div> : null}</div></section> : null}
      {!publicStudy ? <ReviewHub slug={slug} counts={reviewCounts} recorteId={recorteId} /> : null}
      {!publicStudy && hasCampaignSummary && (!completed || !campaign.record) ? <footer className="mt-5 border-t border-slate-200 pt-4"><p className="text-sm text-slate-600">Você pode resetar a tentativa atual quando quiser recomeçar.</p><button type="button" onClick={() => setResetOpen(true)} className="mt-2 text-sm font-bold text-blue-700 underline underline-offset-4">Resetar Estudo Ativo da Lei</button></footer> : null}
    </header>
    {!publicStudy && showContextSelector && !activeCampaign ? <StudyContextSelector slug={slug} contexts={contexts} selected={selectedContext} /> : null}
    {selectedContext ? <section className="law-study-surface min-w-0 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-7"><div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div className="min-w-0"><p className="text-sm font-black uppercase tracking-wide text-blue-700">{modeLabel}</p><h2 className="mt-1 text-2xl font-black text-[#062a5f]">Estrutura da lei</h2><p className="mt-2 text-sm text-slate-600">Escolha livremente o conteúdo e estude no seu ritmo.</p></div><div className="grid w-full gap-3 sm:flex sm:w-auto sm:flex-wrap"><Link href={`/questoes/${encodeURIComponent(slug)}/estudar?teste=1${contextQuery}`} className="law-study-button-primary inline-flex min-h-11 items-center justify-center rounded-xl bg-blue-700 px-4 py-2 font-black text-white hover:bg-blue-600">🎯 Criar teste</Link>{tree.length > 0 ? <Link href={`/questoes/${encodeURIComponent(slug)}/estudar?livre=1${contextQuery}`} className="law-study-button-secondary inline-flex min-h-11 items-center justify-center rounded-xl border border-blue-700 px-4 py-2 font-black text-blue-700 hover:bg-blue-50">{selectedContext.recorteId ? "Estudar recorte inteiro" : "Estudar lei inteira"}</Link> : null}</div></div><div className="law-study-list mt-5 min-w-0 overflow-hidden rounded-2xl border border-slate-200"><div className="hidden items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs font-black uppercase tracking-wide text-slate-500 sm:flex"><span className="flex-1">Nível</span><span>Questões</span></div>{tree.length ? tree.map((node) => <StructureTreeNode key={node.id} node={node} slug={slug} recorteId={selectedContext.recorteId} allowedStructureIds={selectedContext.structureIds} />) : <RootDeck study={study} slug={slug} count={selectedContext.questionCount} recorteId={selectedContext.recorteId} />}</div></section> : null}
  </div>{resetOpen ? <ResetModal saving={resetting} onCancel={() => setResetOpen(false)} onConfirm={() => void reset()} /> : null}</Frame>;
}

function PdfOnlyStudyCard({ study, material }: { study: LawStudyData; material: LawStudyMaterial }) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  async function download() {
    setDownloading(true);
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) throw new Error("Sua sessão expirou. Entre novamente para baixar o PDF.");
      const response = await fetch(`/api/aluno/estudar/lei/${encodeURIComponent(study.law.slug)}/materiais/${material.id}/download`, {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        cache: "no-store",
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.message || "Não foi possível baixar a legislação.");
      }
      const blob = await response.blob();
      if (await blob.slice(0, 5).text() !== "%PDF-") throw new Error("O arquivo recebido não é um PDF válido.");
      const url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${study.law.slug}-legislacao-esquematizada.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível baixar a legislação.");
    } finally {
      setDownloading(false);
    }
  }
  return <section className="min-w-0 rounded-3xl border border-blue-100 bg-white p-4 shadow-sm sm:p-7">
    {study.law.code ? <p className="text-xs font-black uppercase tracking-wide text-blue-700">{study.law.code}</p> : null}
    <h1 className="mt-2 break-words text-3xl font-black tracking-tight text-[#062a5f] sm:text-4xl">{study.law.title}</h1>
    <p className="mt-3 text-slate-600">Material complementar de legislação esquematizada em PDF.</p>
    <button type="button" disabled={downloading} onClick={() => void download()} className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-blue-700 px-4 py-2 font-black text-white hover:bg-blue-600 disabled:opacity-60">{downloading ? "Baixando…" : "Baixar PDF da legislação esquematizada"}</button>
    {error ? <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{error}</p> : null}
  </section>;
}

function CompactStudyCard({ study, campaign, slug, recorteId }: { study: LawStudyData; campaign: Campaign; slug: string; recorteId: string | null }) {
  const contextQuery = recorteId ? `?recorte_id=${encodeURIComponent(recorteId)}` : "?contexto=completo";
  const continueHref = `/questoes/${encodeURIComponent(slug)}/estudar${recorteId ? `?recorte_id=${encodeURIComponent(recorteId)}` : ""}`;
  const completed = campaign.lawProgress?.completed ?? campaign.status === "concluida";
  const performanceHref = `/questoes/${encodeURIComponent(slug)}/estudar${recorteId ? `?recorte_id=${encodeURIComponent(recorteId)}` : ""}`;
  const progressKnown = typeof campaign.lawProgress?.progress === "number";
  const progress = progressKnown ? Math.max(0, Math.min(100, campaign.lawProgress!.progress)) : null;
  const noResponses = progressKnown && progress !== 100 && campaign.lawProgress?.answered === 0;
  const ringStyle = progress === null ? undefined : { background: progress === 100 ? "#2563eb" : noResponses ? "#e2e8f0" : `conic-gradient(#2563eb ${progress}%, #e2e8f0 ${progress}% 100%)` };
  return <section className="px-4 py-5 sm:px-6 sm:py-6" aria-label="Estudo ativo">
    <div className="flex items-start justify-between gap-4"><h2 className="min-w-0 break-words text-2xl font-black text-[#062a5f] sm:text-3xl">{study.law.title}</h2><Link href={`/estudar/lei/${encodeURIComponent(slug)}${contextQuery}`} aria-label="Expandir estudo em página completa" title="Expandir estudo" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-xl font-black text-blue-700 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"><span aria-hidden="true">↗</span></Link></div>
    <div className="mt-5 flex flex-col gap-5 rounded-2xl bg-blue-50/70 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-4"><div role="img" aria-label={progress === null ? "Progresso indisponível" : `${progress}% concluído`} className="grid h-24 w-24 shrink-0 place-items-center rounded-full" style={ringStyle}><span className="grid h-[5.25rem] w-[5.25rem] place-items-center rounded-full bg-white text-lg font-black text-[#062a5f]">{progress === null ? "—" : `${progress}%`}</span></div><div><h3 className="font-black text-[#062a5f]">Progresso</h3><p className="mt-1 text-sm text-slate-600">{progress === null ? "Ainda não há um resumo de progresso disponível." : progress === 100 ? "Lei concluída. Confira seu desempenho final." : noResponses ? "Você ainda não respondeu questões desta lei." : `${campaign.lawProgress?.answered ?? 0} respostas registradas.`}</p></div></div><Link href={completed ? performanceHref : continueHref} className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-blue-700 px-4 py-2 font-black text-white hover:bg-blue-600 sm:w-52">{completed ? "Ver desempenho final" : campaign.status === "em_andamento" ? "Continuar campanha" : "Iniciar campanha"}</Link></div>
  </section>;
}

function Frame({ children, publicMode, embedded = false }: { children: React.ReactNode; publicMode: boolean; embedded?: boolean }) { return <main className={embedded ? "law-study-page w-full overflow-x-hidden" : "law-study-page mx-auto w-full max-w-6xl overflow-x-hidden px-3 py-5 sm:px-6 sm:py-8"}>{!publicMode && !embedded ? <StudentAreaTabs activeTab="leis" minhasLeisHref="/minhas-leis" /> : null}{children}</main>; }
function ReviewHub({ slug, counts, recorteId }: { slug: string; counts: ReviewCounts | null; recorteId: string | null }) {
  const router = useRouter();
  const reviews = [
    { kind: "errors", icon: "⚠", title: "Caderno de erros", description: "Questões erradas na campanha atual.", count: counts?.errors ?? 0, tone: "bg-red-50 text-red-600", countTone: "bg-red-50 text-red-700" },
    { kind: "favorites", icon: "★", title: "Caderno de favoritos", description: "Questões salvas para revisar depois.", count: counts?.favorites ?? 0, tone: "bg-amber-50 text-amber-500", countTone: "bg-amber-50 text-amber-700" },
    { kind: "unanswered", icon: "▣", title: "Caderno de pendências", description: "Questões adicionadas aos níveis anteriores ao seu progresso atual.", count: counts?.unanswered ?? 0, tone: "bg-blue-50 text-blue-700", countTone: "bg-blue-50 text-blue-800" },
  ] as const;
  return <section className="mt-5 rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50 to-[#f6f9ff] p-4 sm:p-5" aria-labelledby="review-hub-title"><h2 id="review-hub-title" className="text-sm font-black text-[#062a5f]">Meus cadernos</h2><p className="mt-2 text-sm text-slate-600">Organize sua revisão com base no seu desempenho. Aqui você encontra as questões que precisam de mais atenção.</p><div className="mt-4 grid gap-2 sm:gap-3">{reviews.map((review) => {
    const available = review.count > 0;
    const href = `/questoes/${encodeURIComponent(slug)}/estudar?livre=1&revisao=${review.kind}${recorteId ? `&recorte_id=${encodeURIComponent(recorteId)}` : ""}`;
    const statusId = `review-${review.kind}-status`;
    return <article key={review.kind} className="min-w-0"><button type="button" disabled={!available} onClick={() => router.push(href)} aria-describedby={statusId} className="group grid min-h-20 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-blue-100 bg-white p-3 text-left shadow-sm transition hover:-translate-y-px hover:border-blue-300 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:translate-y-0 disabled:hover:border-blue-100 disabled:hover:bg-white sm:min-h-0 sm:p-3.5"><span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-2xl ${review.tone}`} aria-hidden="true">{review.icon}</span><span className="min-w-0"><span className="flex min-w-0 items-center gap-2"><span className="truncate font-black text-[#062a5f]">{review.title}</span><span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-black ${review.countTone}`}>{review.count}</span></span><span id={statusId} className="mt-0.5 block text-sm text-slate-600">{review.description}{!available ? <span className="ml-1 text-xs text-slate-500">Sem questões disponíveis.</span> : null}</span></span><span className="text-2xl leading-none text-blue-700 transition-transform group-hover:translate-x-0.5 group-disabled:text-slate-400 group-disabled:group-hover:translate-x-0" aria-hidden="true">›</span></button></article>;
  })}</div></section>;
}
type TreeNode = { id: number; nome: string; count: number; newCount: number; children: TreeNode[] };
function StudyContextSelector({ slug, contexts, selected }: { slug: string; contexts: StudyContext[]; selected: StudyContext | null }) {
  const hrefFor = (context: StudyContext) => context.recorteId ? `/estudar/lei/${encodeURIComponent(slug)}?recorte_id=${encodeURIComponent(context.recorteId)}` : `/estudar/lei/${encodeURIComponent(slug)}?contexto=completo`;
  return <section className="law-study-surface min-w-0 rounded-3xl border border-blue-100 bg-white p-4 shadow-sm sm:p-7"><p className="text-sm font-black uppercase tracking-wide text-blue-700">Como estudar</p><h2 className="mt-1 text-2xl font-black text-[#062a5f]">{contexts.length > 1 ? "Escolha como estudar" : selected?.recorteId ? `Estudo conforme ${selected.nome}` : "Lei completa"}</h2><p className="mt-2 text-sm text-slate-600">Lei completa e recortes são contextos do mesmo conteúdo; seu histórico permanece na conta.</p>{contexts.length > 1 ? <div className="mt-5 grid gap-3">{contexts.map((context) => { const comingSoon = context.availability === "coming_soon"; return <div key={context.recorteId ?? "completa"} className={`law-study-choice flex min-w-0 flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${comingSoon ? "border-slate-200 bg-slate-50" : "border-slate-200"}`}><div className="min-w-0"><p className="break-words font-black text-[#062a5f]">{context.nome}</p><p className="mt-1 text-sm text-slate-600">{comingSoon ? "Em breve" : `${context.questionCount} ${context.questionCount === 1 ? "questão" : "questões"}`}</p></div>{comingSoon ? <span className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 px-4 py-2 text-sm font-black text-slate-500">Em breve</span> : <Link href={hrefFor(context)} className="law-study-button-primary inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-blue-700 px-4 py-2 font-black text-white hover:bg-blue-600">Estudar</Link>}</div>; })}</div> : selected ? <Link href={hrefFor(selected)} className="law-study-button-secondary mt-5 inline-flex min-h-11 items-center justify-center rounded-xl border border-blue-700 px-4 py-2 font-black text-blue-700 hover:bg-blue-50">{selected.recorteId ? "Ver estrutura do recorte" : "Estudar lei completa"}</Link> : null}</section>;
}
function buildTree(structure: StructureNode[], questions: StructureQuestion[], newQuestionsByStructure: Record<string, number>): TreeNode[] { const byParent = new Map<number | null, StructureNode[]>(); for (const node of structure) byParent.set(node.parent_id, [...(byParent.get(node.parent_id) ?? []), node]); const descendants = (node: StructureNode): number[] => [node.id, ...(byParent.get(node.id) ?? []).flatMap(descendants)]; const toNode = (node: StructureNode): TreeNode => { const ids = new Set(descendants(node)); return { id: node.id, nome: node.nome, count: questions.filter((question) => question.structure_id !== null && ids.has(question.structure_id)).length, newCount: Number(newQuestionsByStructure[node.id]) || 0, children: [...(byParent.get(node.id) ?? [])].sort(compareQuestionStructureNames).map(toNode) }; }; return [...(byParent.get(null) ?? [])].sort(compareQuestionStructureNames).map(toNode); }
function structureForStudyScope(structure: StructureNode[], structureIds: number[] | null) { if (structureIds === null) return structure; const byId = new Map(structure.map((node) => [node.id, node])); const visible = new Set(structureIds); for (const id of structureIds) for (let parentId = byId.get(id)?.parent_id ?? null; parentId !== null; parentId = byId.get(parentId)?.parent_id ?? null) visible.add(parentId); return structure.filter((node) => visible.has(node.id)); }
type ProgressionPhase = "concluida" | "atual" | "futura";
function progressionPhase(related: CampaignLevel[], levels: CampaignLevel[], completed: boolean): ProgressionPhase { if (completed || (related.length > 0 && related.every((item) => item.concluido))) return "concluida"; const current = levels.find((item) => !item.concluido); return current && related.some((item) => item.chave === current.chave) ? "atual" : "futura"; }
function ProgressionLabel({ name, count, phase }: { name: string; count: number; phase: ProgressionPhase }) { const visual = phase === "concluida" ? { icon: "✓", row: "bg-emerald-50/70", iconClass: "text-emerald-700", nameClass: "text-emerald-900" } : phase === "atual" ? { icon: "▶", row: "bg-blue-50 ring-1 ring-inset ring-blue-200", iconClass: "text-blue-700", nameClass: "text-[#062a5f]" } : { icon: "🔒", row: "bg-slate-50 opacity-65", iconClass: "text-slate-400", nameClass: "text-slate-500" }; return <div className={`flex min-h-12 min-w-0 flex-1 items-start gap-2 rounded-xl px-2 py-2 sm:items-center ${visual.row}`}><span className={`mt-0.5 shrink-0 text-base font-black sm:mt-0 ${visual.iconClass}`} aria-hidden="true">{visual.icon}</span><span className={`min-w-0 flex-1 break-words font-bold leading-5 ${visual.nameClass}`}>{name}</span><span className="mt-1 shrink-0 self-start text-sm font-bold text-slate-500 sm:mt-0 sm:self-center">{count} {count === 1 ? "questão" : "questões"}</span></div>; }
function FreeStudyLabel({ name, count, newCount = 0, framed = true }: { name: string; count: number; newCount?: number; framed?: boolean }) { return <div className={`flex min-h-12 min-w-0 flex-1 items-start gap-2 px-3 py-2 sm:items-center ${framed ? "rounded-xl border border-blue-100 bg-white transition-colors group-hover:border-blue-300 group-hover:bg-blue-50" : ""}`}><span className="min-w-0 flex-1 break-words font-bold leading-5 text-[#075bc1] group-hover:text-[#062a5f]">{name}</span><span className="mt-1 shrink-0 self-start text-sm font-bold text-blue-700 sm:mt-0 sm:self-center">{count} {count === 1 ? "questão" : "questões"}</span>{newCount > 0 ? <span className="mt-1 shrink-0 self-start rounded-full bg-blue-100 px-2 py-0.5 text-xs font-black text-blue-700 sm:mt-0 sm:self-center">{newCount} {newCount === 1 ? "nova" : "novas"}</span> : null}</div>; }
function StructureTreeNode({ node, slug, recorteId, allowedStructureIds, depth = 0 }: { node: TreeNode; slug: string; recorteId: string | null; allowedStructureIds: number[] | null; depth?: number }) { const [open, setOpen] = useState(false); const href = `/questoes/${encodeURIComponent(slug)}/estudar?livre=1&structure_id=${node.id}${recorteId ? `&recorte_id=${encodeURIComponent(recorteId)}` : ""}`; const selectable = allowedStructureIds === null || allowedStructureIds.includes(node.id); const label = <FreeStudyLabel name={node.nome} count={node.count} newCount={node.newCount} framed={false} />; return <div className="border-b border-slate-100 last:border-b-0"><div className="flex min-h-16 min-w-0 px-3 py-3 sm:px-4" style={{ paddingLeft: `${12 + depth * 24}px` }}><div className="group flex min-w-0 flex-1 items-start rounded-xl border border-blue-100 bg-white transition-colors hover:border-blue-300 hover:bg-blue-50 sm:items-center">{node.children.length ? <button type="button" onClick={() => setOpen((value) => !value)} className="ml-2 h-9 w-9 shrink-0 rounded-lg text-lg font-black text-slate-600 hover:bg-slate-100" aria-label={open ? "Recolher nível" : "Expandir nível"}>{open ? "−" : "+"}</button> : null}{selectable ? <Link href={href} className="flex min-w-0 flex-1 items-start sm:items-center">{label}</Link> : <div className="flex min-w-0 flex-1 items-start sm:items-center">{label}</div>}</div></div>{open ? node.children.map((child) => <StructureTreeNode key={child.id} node={child} slug={slug} recorteId={recorteId} allowedStructureIds={allowedStructureIds} depth={depth + 1} />) : null}</div>; }
function RootDeck({ study, slug, count, recorteId }: { study: LawStudyData; slug: string; count: number; recorteId: string | null }) { const href = `/questoes/${encodeURIComponent(slug)}/estudar?livre=1${recorteId ? `&recorte_id=${encodeURIComponent(recorteId)}` : ""}`; return <div className="flex min-h-16 min-w-0 items-start gap-2 px-3 py-3 sm:items-center sm:gap-3 sm:px-4"><Link href={href} className="group flex min-w-0 flex-1 items-start gap-2 rounded-lg py-1 sm:items-center sm:gap-3"><FreeStudyLabel name={study.law.title} count={count} /></Link></div>; }

function Materials({ study, settings, publicMode, autoOpen = false }: { study: LawStudyData; settings: AnkiTutorialSettings | null; publicMode: boolean; autoOpen?: boolean }) {
  const [open, setOpen] = useState(autoOpen); const [downloading, setDownloading] = useState<number | null>(null);
  const flashcard = study.materials.find((item) => item.type === "flashcards" && item.accessAvailable); const pdf = study.materials.find((item) => item.type === "pdf" && item.accessAvailable);
  async function download(material: LawStudyMaterial) { setDownloading(material.id); try { if (publicMode) { window.location.href = `/api/tutorial/amostra/materiais/${material.id}/download`; return; } const { data } = await supabase.auth.getSession(); const token = data.session?.access_token; if (!token) throw new Error("Sessão expirada."); const response = await fetch(`/api/aluno/estudar/lei/${encodeURIComponent(study.law.slug)}/materiais/${material.id}/download`, { headers: { Authorization: `Bearer ${token}` } }); if (!response.ok) throw new Error("Não foi possível baixar o material."); const blob = await response.blob(); const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = material.type === "pdf" ? "Legislação esquematizada.pdf" : "Legislação em questões.apkg"; link.click(); URL.revokeObjectURL(link.href); } finally { setDownloading(null); } }
  return <section className="min-w-0 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-7"><h2 className="text-2xl font-black text-[#062a5f]">Materiais</h2><p className="mt-2 text-slate-600">{flashcard ? "Materiais complementares desta lei. Prefere estudar no Anki?" : "O deck do Anki ainda não está disponível para esta lei. Você pode consultar o tutorial do Anki enquanto isso."}</p><div className="mt-5 grid gap-3 sm:flex sm:flex-wrap">{flashcard ? <button type="button" onClick={() => setOpen(true)} className="min-h-12 w-full rounded-xl border border-blue-700 px-5 py-3 font-black text-blue-700 hover:bg-blue-50 sm:w-auto">Estudar no Anki</button> : <Link href="/estudar/anki" className="inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-slate-300 px-5 py-3 font-black text-slate-800 hover:bg-slate-50 sm:w-auto">Ver tutorial do Anki</Link>}{pdf ? <button type="button" disabled={downloading === pdf.id} onClick={() => void download(pdf)} className="min-h-12 w-full rounded-xl border border-slate-300 px-5 py-3 font-black text-slate-800 hover:bg-slate-50 disabled:opacity-50 sm:w-auto">{downloading === pdf.id ? "Baixando…" : "Baixar PDF"}</button> : null}</div>{open && flashcard ? <AnkiModal settings={settings} onClose={() => setOpen(false)} onDownload={() => void download(flashcard)} downloading={downloading === flashcard.id} /> : null}</section>;
}
function AnkiModal({ settings, onClose, onDownload, downloading }: { settings: AnkiTutorialSettings | null; onClose: () => void; onDownload: () => void; downloading: boolean }) { const tutorials = useMemo(() => resolveLawStudyPlatformTutorials(settings), [settings]); const [platform, setPlatform] = useState<keyof typeof tutorials>("computador"); const video = getAnkiYoutubeEmbedUrl(tutorials[platform]); return <div className="fixed inset-0 z-50 flex items-end bg-slate-950/60 p-3 sm:items-center sm:justify-center sm:p-4"><section role="dialog" aria-modal="true" className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-5 sm:p-6"><h2 className="text-2xl font-black text-[#062a5f]">Estudar no Anki</h2><p className="mt-2 text-slate-600">Escolha sua plataforma, veja a orientação e baixe o baralho quando quiser.</p><div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-4">{(Object.keys(tutorials) as Array<keyof typeof tutorials>).map((item) => <button key={item} disabled={item === "navegador"} onClick={() => setPlatform(item)} className={platform === item ? "min-h-11 rounded-lg bg-blue-700 p-3 font-bold text-white" : "min-h-11 rounded-lg border p-3 font-bold disabled:opacity-50"}>{LAW_STUDY_PLATFORMS[item].label}</button>)}</div>{video ? <iframe className="mt-5 aspect-video w-full" src={video} title="Tutorial do Anki" allowFullScreen /> : null}<div className="mt-5 grid gap-3 sm:grid-cols-2"><button disabled={downloading} onClick={onDownload} className="min-h-12 w-full rounded-xl bg-blue-700 px-5 py-3 font-black text-white disabled:opacity-50">{downloading ? "Baixando arquivo…" : "Baixar deck (.apkg)"}</button><button onClick={onClose} className="min-h-12 w-full rounded-xl border px-5 py-3 font-black">Fechar</button></div></section></div>; }
function ResetModal({ saving, onCancel, onConfirm }: { saving: boolean; onCancel: () => void; onConfirm: () => void }) { return <div className="fixed inset-0 z-50 flex items-end bg-slate-950/60 p-4 sm:items-center sm:justify-center"><section role="dialog" aria-modal="true" className="w-full max-w-md rounded-3xl bg-white p-6"><h2 className="text-2xl font-black text-[#062a5f]">Resetar Estudo Ativo da Lei?</h2><p className="mt-3 text-slate-600">Seu progresso atual será reiniciado. Seus scores e Estudos Ativos da Lei anteriores continuarão salvos.</p><div className="mt-6 grid gap-3 sm:grid-cols-2"><button disabled={saving} onClick={onCancel} className="min-h-11 rounded-xl border px-5 py-3 font-black">Cancelar</button><button disabled={saving} onClick={onConfirm} className="min-h-11 rounded-xl bg-red-700 px-5 py-3 font-black text-white">{saving ? "Resetando…" : "Resetar Estudo Ativo da Lei"}</button></div></section></div>; }
