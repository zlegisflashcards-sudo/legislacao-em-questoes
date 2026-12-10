"use client";

import { useEffect, useState } from "react";
import LegisBotPageClient from "@/app/legisbot/legisbot-page-client";
import { supabase } from "@/lib/supabase";

type Block = { available: boolean; referenceId: string; questionId: string; ordem: string; titulo: string; assunto: string; legislacao: string; recorteId: string | null };

export function AnkiDeepeningClient({ slug, questionId, ordem, recorteId }: { slug: string; questionId: string; ordem: string; recorteId: string | null }) {
  const [block, setBlock] = useState<Block | null>(null);
  const [state, setState] = useState<"loading" | "unavailable" | "error">("loading");
  useEffect(() => {
    let active = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) { window.location.replace(`/conta?modo=login&retorno=${encodeURIComponent(window.location.pathname + window.location.search)}`); return; }
      const params = new URLSearchParams();
      if (questionId) params.set("question_id", questionId); else params.set("ordem", ordem);
      if (recorteId) params.set("recorte_id", recorteId);
      const response = await fetch(`/api/legisbot/${encodeURIComponent(slug)}/aprofundamento?${params}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, cache: "no-store" });
      if (!active) return;
      if (!response.ok) { setState(response.status === 404 ? "unavailable" : "error"); return; }
      const result = await response.json() as Block;
      if (active && result.available) setBlock(result);
    })().catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, [slug, questionId, ordem, recorteId]);
  return <main><header style={{ padding: "1rem" }}><strong>Lei Interativa — Em construção</strong></header>{block ? <LegisBotPageClient slug={slug} ordem={block.ordem} dadosIniciais={{ titulo: block.titulo, assunto: block.assunto, legislacao: block.legislacao }} initialCommunityCount={0} preserveAuthorizedLegislation deepeningQuestionId={block.questionId} showArticleQuestions questionsReferenceId={block.referenceId} questionsRecorteId={block.recorteId} /> : <p style={{ padding: "1rem" }}>{state === "loading" ? "Verificando seu acesso…" : state === "unavailable" ? "O aprofundamento deste trecho estará disponível futuramente." : "Não foi possível verificar seu acesso ao aprofundamento."}</p>}</main>;
}
