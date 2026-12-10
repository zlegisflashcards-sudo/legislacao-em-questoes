"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { limparApresentacao } from "@/lib/legisbot/clean-comment";
import styles from "./legisbot-mapping-theme.module.css";
import LegisBotCommentContent from "@/components/legisbot-comment-content";
import LegisBotCommunity from "@/components/legisbot-community";
import { legalHtmlToPlainText } from "@/lib/legisbot-community";
import { supabase } from "@/lib/supabase";
import LegisBotStudyTabs, { type LegisBotStudyTab } from "@/components/legisbot-study-tabs";
import LegisBotPersonalHighlights from "@/components/legisbot-personal-highlights";
import { LegisBotArticleQuestions } from "@/components/legisbot-article-questions";
import {
  isHighlightCompatible,
  type LegisBotHighlight,
} from "@/lib/legisbot-highlights";

const fallback = { titulo: "Legislação não informada", assunto: "Dispositivo indisponível" };
const SLUG_VALIDO = /^[A-Z0-9_-]{1,50}$/;
const ORDEM_VALIDA = /^[A-Za-z0-9._-]{1,20}$/;

type DadosLegislacao = { titulo: string; assunto: string; legislacao: string };
type AnswerState =
  | "loading"
  | "processing"
  | "generating"
  | "ready"
  | "not_found"
  | "invalid"
  | "timeout"
  | "quota"
  | "limited"
  | "error";

type ConversationPhase = "idle" | "asking" | "typing" | "revealed";

const CONVERSATION_QUESTION = "LegisBot, pode me explicar este artigo?";
const QUESTION_CHARACTER_DELAY_MS = 20;
const BOT_TYPING_DELAY_MS = 420;
const TEMPORARY_UNAVAILABLE_MESSAGE = "🤖 Estou recarregando minha bateria e já volto. Tente novamente mais tarde.";

type LegisBotPageClientProps = {
  slug: string;
  ordem: string;
  dadosIniciais: DadosLegislacao;
  initialCommunityCount: number;
  initialTab?: LegisBotStudyTab;
  adminShortcut?: ReactNode;
  embedded?: boolean;
  /** Mantém o texto validado pelo servidor no aprofundamento de uma questão. */
  preserveAuthorizedLegislation?: boolean;
  deepeningQuestionId?: string | null;
  /** Exibe o contexto público sem iniciar ou sugerir geração de comentário. */
  publicComment?: string | null;
  /** Incidência editorial, mostrada no cabeçalho quando o artigo é aberto pelo LegisCast. */
  mappingIncidence?: "muito_alta" | "alta" | "media" | "baixa" | "nao_mapeado";
  /** Atualidade editorial é independente da incidência e recebe a bandeira azul. */
  articleRecent?: boolean;
  showArticleQuestions?: boolean;
  questionsReferenceId?: string | null;
  questionsRecorteId?: string | null;
  onPersonalHighlightsChange?: (highlights: LegisBotHighlight[]) => void;
  onPreviousArticle?: () => void;
  onNextArticle?: () => void;
  onClose?: () => void;
};

type LegisBotApiResponse = {
  success: boolean;
  source?: "database" | "generated" | "processing";
  comment?: string | null;
  titulo?: string;
  assunto?: string;
  legislacao?: string;
  error?: string;
  reason?: "legisbot_resting" | "rate_limited" | "cooldown" | "attempts_exhausted" | "source_not_found" | "source_incomplete" | "source_conflict" | "source_unavailable";
  precisa_revisao?: boolean;
  incidencia?: NonNullable<LegisBotPageClientProps["mappingIncidence"]>;
  artigo_recente?: boolean;
};

type HighlightedLegalTextProps = {
  text: string;
  highlights: LegisBotHighlight[];
  onHighlightClick: (highlight: LegisBotHighlight) => void;
};

function HighlightedLegalText({
  text,
  highlights,
  onHighlightClick,
}: HighlightedLegalTextProps) {
  const compatibleHighlights = useMemo(
    () => highlights.filter((item) => isHighlightCompatible(item, text)).sort((a, b) => a.start - b.start),
    [highlights, text],
  );

  const parts = useMemo(() => {
    const result: ReactNode[] = [];
    let cursor = 0;
    for (const highlight of compatibleHighlights) {
      if (highlight.start > cursor) result.push(text.slice(cursor, highlight.start));
      result.push(
        <mark
          key={highlight.id}
          className={`personal-highlight ${highlight.color}`}
          data-highlight-id={highlight.id}
          title="Toque para editar este destaque"
          onClick={() => onHighlightClick(highlight)}
        >
          {text.slice(highlight.start, highlight.end)}
        </mark>,
      );
      cursor = highlight.end;
    }
    if (cursor < text.length) result.push(text.slice(cursor));
    return result;
  }, [compatibleHighlights, onHighlightClick, text]);

  return <p>{parts}</p>;
}

export default function LegisBotPageClient({
  slug,
  ordem,
  dadosIniciais,
  initialCommunityCount,
  initialTab = "legisbot",
  adminShortcut,
  embedded = false,
  preserveAuthorizedLegislation = false,
  deepeningQuestionId = null,
  publicComment,
  mappingIncidence,
  articleRecent = false,
  showArticleQuestions = false,
  questionsReferenceId = null,
  questionsRecorteId = null,
  onPersonalHighlightsChange,
  onPreviousArticle,
  onNextArticle,
  onClose,
}: LegisBotPageClientProps) {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [dadosLegislacao, setDadosLegislacao] = useState(dadosIniciais);
  const [source, setSource] = useState<LegisBotApiResponse["source"]>();
  const publishedComment = publicComment?.trim() || null;
  // `null` means that this dispositivo ainda não tem comentário publicado.
  // Ele continua sendo um contexto estudável: o aluno autenticado deve poder
  // solicitar a geração pelo endpoint autenticado. Somente um comentário já
  // publicado torna o contexto estritamente público/readonly.
  const isPublicArticle = Boolean(publishedComment);
  const [answer, setAnswer] = useState<string | null>(publishedComment);
  const [answerState, setAnswerState] = useState<AnswerState>(isPublicArticle ? "ready" : "loading");
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [readRevision, setReadRevision] = useState(0);
  const [returnPath, setReturnPath] = useState(`/legisbot/${encodeURIComponent(slug)}/${encodeURIComponent(ordem)}`);
  const [communityCount, setCommunityCount] = useState(initialCommunityCount);
  const [activeStudyTab, setActiveStudyTab] = useState<LegisBotStudyTab>(initialTab);
  const [highlights, setHighlights] = useState<LegisBotHighlight[]>([]);
  const [selectedHighlight, setSelectedHighlight] = useState<LegisBotHighlight | null>(null);
  const [highlightModeActive, setHighlightModeActive] = useState(false);
  const [conversationPhase, setConversationPhase] = useState<ConversationPhase>("idle");
  const [typedQuestion, setTypedQuestion] = useState("");
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [needsReview, setNeedsReview] = useState(false);
  const [resolvedMappingIncidence, setResolvedMappingIncidence] = useState(mappingIncidence);
  const [resolvedArticleRecent, setResolvedArticleRecent] = useState(articleRecent);

  const titulo = dadosLegislacao.titulo || fallback.titulo;
  // O cabeçalho é substituído pelos dados canônicos retornados pela API. Não
  // rotulamos uma falha de resolução como se o artigo nunca tivesse sido enviado.
  const assunto = dadosLegislacao.assunto || (answerState === "loading" ? "Identificando dispositivo…" : fallback.assunto);
  const textoLegal = legalHtmlToPlainText(dadosLegislacao.legislacao);
  const slugNormalizado = slug.trim().toUpperCase();
  const ordemNormalizada = ordem.trim();
  const identifiersValid = SLUG_VALIDO.test(slugNormalizado) && ORDEM_VALIDA.test(ordemNormalizada);
  const apiUrl = `/api/legisbot/${encodeURIComponent(slugNormalizado)}/${encodeURIComponent(ordemNormalizada)}`;
  const loginUrl = `/conta?retorno=${encodeURIComponent(returnPath)}`;
  const isCommentGenerationPending = answerState === "generating" || answerState === "processing";
  const questionPrompt = isCommentGenerationPending
    ? "🤖 LegisBot está preparando a explicação…"
    : "🤖 LegisBot, pode me explicar este artigo?";

  useEffect(() => {
    if (embedded) return;
    const saved = localStorage.getItem("legisbot-theme") === "dark" ? "dark" : "light";
    setTheme(saved);
    document.documentElement.dataset.legisbotTheme = saved;
    setReturnPath(`${window.location.pathname}${window.location.search}`);
  }, [embedded]);

  useEffect(() => {
    setDadosLegislacao(dadosIniciais);
    setAnswer(publishedComment);
    setAnswerState(publishedComment ? "ready" : "loading");
    setStatusMessage("");
    setSource(undefined);
    setNeedsReview(false);
    setResolvedMappingIncidence(mappingIncidence);
    setResolvedArticleRecent(articleRecent);
    setHighlights([]);
    setSelectedHighlight(null);
    setHighlightModeActive(false);
    setConversationPhase("idle");
    setTypedQuestion("");
    setCommunityCount(initialCommunityCount);
  }, [articleRecent, dadosIniciais.assunto, dadosIniciais.legislacao, dadosIniciais.titulo, initialCommunityCount, mappingIncidence, publishedComment, slug, ordem]);

  useEffect(() => {
    if (isPublicArticle) return;
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (active) setAuthenticated(Boolean(data.session?.user));
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setAuthenticated(Boolean(session?.user));
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [isPublicArticle]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setPrefersReducedMotion(mediaQuery.matches);
    updatePreference();
    mediaQuery.addEventListener("change", updatePreference);
    return () => mediaQuery.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => {
    if (conversationPhase !== "asking") return;
    if (prefersReducedMotion) {
      setTypedQuestion(CONVERSATION_QUESTION);
      setConversationPhase("revealed");
      return;
    }
    if (typedQuestion.length >= CONVERSATION_QUESTION.length) {
      setConversationPhase("typing");
      return;
    }
    const timer = window.setTimeout(() => {
      setTypedQuestion(CONVERSATION_QUESTION.slice(0, typedQuestion.length + 1));
    }, QUESTION_CHARACTER_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [conversationPhase, prefersReducedMotion, typedQuestion]);

  useEffect(() => {
    if (conversationPhase !== "typing") return;
    const timer = window.setTimeout(() => setConversationPhase("revealed"), BOT_TYPING_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [conversationPhase]);

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryAttempts = 0;
    const maxRetryAttempts = 12;

    async function carregarComentario() {
      if (!identifiersValid) {
        if (active) setAnswerState("invalid");
        return;
      }
      try {
        // GET é deliberadamente somente leitura: não envia dados de geração pela query string.
        const response = await fetch(apiUrl, { cache: "no-store" });
        const result = (await response.json()) as LegisBotApiResponse;
        if (!active) return;

        if (!preserveAuthorizedLegislation && result.titulo && result.assunto && result.legislacao) {
          setDadosLegislacao({
            titulo: result.titulo,
            assunto: result.assunto,
            legislacao: result.legislacao,
          });
        }
        setSource(result.source);
        setNeedsReview(result.precisa_revisao === true);
        setResolvedArticleRecent(result.artigo_recente === true);
        if (result.incidencia) setResolvedMappingIncidence(result.incidencia);
        if (response.status === 202 || result.source === "processing") {
          retryAttempts += 1;
          if (retryAttempts >= maxRetryAttempts) {
            setAnswerState("timeout");
            return;
          }
          setAnswerState("processing");
          retryTimer = setTimeout(carregarComentario, 2500);
          return;
        }
        if (response.status === 404) {
          if (result.reason === "source_not_found") {
            setStatusMessage(result.error ?? "Trecho não encontrado.");
            setAnswerState("error");
            return;
          }
          setAnswerState("not_found");
          return;
        }
        if (!response.ok || !result.success || !result.comment?.trim()) {
          setStatusMessage(result.error ?? "Não foi possível carregar a explicação no momento.");
          setAnswerState("error");
          return;
        }
        setAnswer(limparApresentacao(result.comment));
        setAnswerState("ready");
      } catch {
        if (active) setAnswerState("error");
      }
    }

    void carregarComentario();
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [apiUrl, identifiersValid, isPublicArticle, preserveAuthorizedLegislation, readRevision]);

  async function gerarComentario() {
    if (!identifiersValid || answerState === "generating") return;
    setStatusMessage("");
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) {
      setAuthenticated(false);
      return;
    }
    setAuthenticated(true);
    setAnswerState("generating");
    try {
      const generationParams = new URLSearchParams();
      if (deepeningQuestionId) generationParams.set("question_id", deepeningQuestionId);
      if (questionsRecorteId) generationParams.set("recorte_id", questionsRecorteId);
      const response = await fetch(`${apiUrl}/generate${generationParams.size ? `?${generationParams}` : ""}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      });
      const result = (await response.json()) as LegisBotApiResponse;
      if (response.status === 401) {
        setAuthenticated(false);
        setAnswerState("not_found");
        return;
      }
      if (result.reason?.startsWith("source_")) {
        setStatusMessage(result.error ?? "Não foi possível localizar o flashcard correspondente.");
        setAnswerState("error");
        return;
      }
      if (response.status === 202 || result.source === "processing") {
        setAnswerState("processing");
        setReadRevision((value) => value + 1);
        return;
      }
      if (result.reason === "legisbot_resting") {
        setAnswerState("quota");
        return;
      }
      if (result.reason === "rate_limited" || result.reason === "cooldown" || result.reason === "attempts_exhausted") {
        setStatusMessage(result.error ?? "A geração não está disponível agora. Tente novamente mais tarde.");
        setAnswerState("limited");
        return;
      }
      if (!response.ok || !result.success || !result.comment?.trim()) {
        setStatusMessage(result.error ?? "Não foi possível iniciar a geração.");
        setAnswerState("error");
        return;
      }
      if (!preserveAuthorizedLegislation && result.titulo && result.assunto && result.legislacao) {
        setDadosLegislacao({ titulo: result.titulo, assunto: result.assunto, legislacao: result.legislacao });
      }
      setSource(result.source);
      setNeedsReview(result.precisa_revisao === true);
      setResolvedArticleRecent(result.artigo_recente === true);
      setAnswer(limparApresentacao(result.comment));
      setAnswerState("ready");
    } catch {
      setStatusMessage("Não foi possível iniciar a geração no momento.");
      setAnswerState("error");
    }
  }

  function beginConversation() {
    if (conversationPhase !== "idle") return;
    if (prefersReducedMotion) {
      setTypedQuestion(CONVERSATION_QUESTION);
      setConversationPhase("revealed");
    } else {
      setConversationPhase("asking");
    }
    if (answerState === "not_found" && authenticated === true) {
      void gerarComentario();
    }
  }

  const updateCommunityCount = useCallback((count: number) => {
    setCommunityCount(Math.max(0, count));
  }, []);

  const updateHighlights = useCallback((items: LegisBotHighlight[]) => {
    setHighlights(items);
    onPersonalHighlightsChange?.(items);
  }, [onPersonalHighlightsChange]);

  const selectHighlight = useCallback((item: LegisBotHighlight) => {
    if (activeStudyTab !== "highlights") return;
    setSelectedHighlight(item);
  }, [activeStudyTab]);

  const changeStudyTab = useCallback((tab: LegisBotStudyTab) => {
    setActiveStudyTab(tab);
    if (tab !== "highlights") {
      setSelectedHighlight(null);
      setHighlightModeActive(false);
    }
  }, []);
  const legalSelectionRootId = `legisbot-legal-selection-${slugNormalizado}-${ordemNormalizada}`.replace(/[^A-Za-z0-9_-]/g, "-");

  const legisBotContent = <>
    {!isPublicArticle ? <section className="question-block" aria-label="Pergunta feita ao LegisBot">
      <span className="question-label">👤 Você perguntou:</span>
      {answerState === "not_found" && authenticated === false ? (
        <a className="question-card legisbot-question-action" href={loginUrl}>{questionPrompt}</a>
      ) : answerState === "not_found" || isCommentGenerationPending ? (
        <button
          className="question-card legisbot-question-action"
          type="button"
          onClick={() => void gerarComentario()}
          disabled={answerState !== "not_found" || authenticated !== true}
        >
          {questionPrompt}
        </button>
      ) : <div className="question-card">{questionPrompt}</div>}
    </section> : null}

    <article className="bot-answer" aria-labelledby="legisbot-answer-title">
      <div className="answer-header"><div className="bot-avatar small" aria-hidden="true">🤖</div><div><h2 id="legisbot-answer-title">LegisBot</h2><p>Claro! Vamos lá:</p></div></div>
      <div className="answer-content answer-freeform" aria-live="polite">
        {answerState === "ready" && answer ? <LegisBotCommentContent html={answer} /> : null}
        {isPublicArticle && !answer ? <p className="answer-status">O comentário do LegisBot ainda não foi publicado para este artigo.</p> : null}
        {answerState === "ready" && needsReview ? <p className="answer-status">⚠️ A legislação deste flashcard foi atualizada e este comentário precisa de revisão.</p> : null}
        {answerState === "loading" ? <p className="answer-status">Buscando a explicação…</p> : null}
        {answerState === "not_found" && authenticated === null ? <p className="answer-status">Verificando sua conta…</p> : null}
        {answerState === "invalid" ? <p className="answer-status answer-error">Os identificadores do trecho são inválidos.</p> : null}
        {answerState === "timeout" ? <p className="answer-status">A explicação ainda está sendo preparada. Tente novamente em alguns instantes.</p> : null}
        {answerState === "quota" ? <p className="answer-status answer-error">🤖 O LegisBot está descansando um pouco. Tente novamente mais tarde.</p> : null}
        {answerState === "limited" ? <p className="answer-status answer-error">{statusMessage}</p> : null}
        {answerState === "error" ? <p className="answer-status answer-error">{statusMessage || TEMPORARY_UNAVAILABLE_MESSAGE}</p> : null}
      </div>
    </article>

    <div className="legisbot-report"><a href="mailto:zlegisflashcards@gmail.com?subject=Reportar%20erro%20no%20LegisBot">⚑ Reportar erro</a></div>
    <footer className="legisbot-footer"><div className="ai-notice"><span aria-hidden="true">⚠️</span><p>Este conteúdo foi gerado com auxílio de inteligência artificial e pode conter imprecisões. Sempre confirme as informações com os professores da Legisflashcards.</p></div></footer>
  </>;

  const conversationContent = conversationPhase === "idle" ? (
    <section className="question-block legisbot-conversation-start" aria-label="Iniciar conversa com o LegisBot">
      <span className="question-label">LegisBot:</span>
      <button className="question-card legisbot-question-action" type="button" onClick={beginConversation}>
        👤 Clique aqui para perguntar sobre este artigo
      </button>
    </section>
  ) : conversationPhase === "asking" ? (
    <section className="question-block legisbot-conversation-question" aria-label="Pergunta ao LegisBot">
      <span className="question-label" aria-hidden="true">👤</span>
      <div className="question-card" aria-label={CONVERSATION_QUESTION}>
        <span aria-hidden="true">{typedQuestion}</span><span className="legisbot-typing-cursor" aria-hidden="true" />
      </div>
    </section>
  ) : conversationPhase === "typing" ? (
    <p className="legisbot-conversation-typing" role="status">🤖 LegisBot está digitando...</p>
  ) : (
    <div className="legisbot-conversation-revealed">{legisBotContent}</div>
  );

  const recentFlag = resolvedArticleRecent ? <span className="legisbot-recent-flag" role="img" aria-label="Artigo recente" title="Artigo recente">⚑</span> : null;

  return <div className={`${styles.page} legisbot-page${embedded ? " legisbot-embedded" : ""}`} data-theme={theme} data-mapping-incidence={resolvedMappingIncidence ?? "nao_mapeado"}>
    <main className="legisbot-main" data-source={source}>
      <header className="legisbot-topic-header" data-slug={slug} data-ordem={ordem}>
        {embedded ? <div className="legisbot-topic-tools legisbot-overlay-tools"><button type="button" className="legislation-back-link legisbot-overlay-back" disabled={!onPreviousArticle} onClick={onPreviousArticle}><span aria-hidden="true">←</span><span>Artigo anterior</span></button><div className="legisbot-overlay-close-group">{recentFlag}<button type="button" className="legisbot-overlay-close" aria-label="Fechar aprofundamento e voltar à tela principal" onClick={onClose}>×</button></div><button type="button" className="legislation-back-link legisbot-overlay-next" disabled={!onNextArticle} onClick={onNextArticle}><span>Próximo artigo</span><span aria-hidden="true">→</span></button></div> : adminShortcut || recentFlag ? <div className="legisbot-topic-tools">{adminShortcut}<div className="legisbot-topic-actions">{recentFlag}</div></div> : null}
        <h1>{assunto}</h1>
      </header>

      {textoLegal ? <section className="legisbot-legal-text" aria-labelledby="legal-text-title"><h2 id="legal-text-title">Texto legal</h2><div id={legalSelectionRootId} className={highlightModeActive ? "highlight-selection-enabled" : undefined} data-highlight-mode={highlightModeActive ? "active" : "inactive"}>{highlights.length ? <HighlightedLegalText text={textoLegal} highlights={highlights} onHighlightClick={selectHighlight} /> : <div className="legisbot-legal-html" dangerouslySetInnerHTML={{ __html: dadosLegislacao.legislacao }} />}</div></section> : null}
      <LegisBotStudyTabs
        slug={slugNormalizado}
        ordem={ordemNormalizada}
        communityCount={communityCount}
        initialTab={initialTab}
        questionsContent={showArticleQuestions ? <LegisBotArticleQuestions slug={slugNormalizado} ordem={ordemNormalizada} referenceId={questionsReferenceId} recorteId={questionsRecorteId} /> : undefined}
        onActiveTabChange={changeStudyTab}
        highlightModeActive={highlightModeActive}
        onHighlightModeChange={setHighlightModeActive}
        legisBotContent={conversationContent}
        communityContent={
          <LegisBotCommunity
            slug={slugNormalizado}
            ordem={ordemNormalizada}
            onContributionCountChange={updateCommunityCount}
          />
        }
        highlightsContent={
          <LegisBotPersonalHighlights
            slug={slugNormalizado}
            ordem={ordemNormalizada}
            legislationText={textoLegal}
            selectedHighlight={selectedHighlight}
            selectionRootId={legalSelectionRootId}
            markerModeActive={highlightModeActive}
            onMarkerModeChange={setHighlightModeActive}
            onHighlightsChange={updateHighlights}
            onSelectedHighlightClear={() => setSelectedHighlight(null)}
          />
        }
      />
    </main>
  </div>;
}
