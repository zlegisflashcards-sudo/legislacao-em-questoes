"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { buildLegiscastStructureTree, type LegiscastStructureTreeItem } from "@/lib/legiscast-structure-tree";
import { supabase } from "@/lib/supabase";
import { LegiscastAudioNotice } from "@/components/legiscast-audio-notice";

export type LegiscastAudioTrack = { id: string; structureId: number | null; title: string; description: string | null; durationSeconds: number | null; /** Ordem 0 é a faixa principal da estrutura; 1+ compõem a playlist. */ order?: number; url: string };
type AudioTrack = LegiscastAudioTrack;
type Structure = { id: number; parent_id: number | null; tipo: string; nome: string; ordem: number | null; pdf_page: number | null };
const speeds = [0.75, 1, 1.25, 1.5, 2];
const formatTime = (seconds: number) => { const value = Math.max(0, Math.floor(seconds)); return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`; };
const AudioElement = "audio";

/**
 * Transporte único reaproveitado pelo LegisCast e pela Lei Interativa. A faixa
 * é escolhida pelo chamador; este componente só controla reprodução, posição
 * e velocidade, persistidas por id da faixa — nunca por estrutura visível.
 */
export function LegiscastAudioTransport({ track, lawSlug, lawTitle, compact = false, hideTitle = false, onEnded, onStart }: { track: LegiscastAudioTrack; lawSlug?: string; lawTitle?: string; compact?: boolean; hideTitle?: boolean; onEnded?: () => void; onStart?: (track: LegiscastAudioTrack) => void }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(track.durationSeconds ?? 0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const saved = Number(window.localStorage.getItem(`legiscast-audio:${track.id}`));
    audio.currentTime = Number.isFinite(saved) && saved > 0 ? saved : 0;
    setCurrentTime(audio.currentTime);
    setDuration(track.durationSeconds ?? 0);
    setPlaying(false);
  }, [track]);
  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = speed; }, [speed]);
  const seek = (delta: number) => { const audio = audioRef.current; if (!audio) return; audio.currentTime = Math.max(0, Math.min(audio.duration || duration, audio.currentTime + delta)); };
  const toggle = async () => { const audio = audioRef.current; if (!audio) return; if (audio.paused) { onStart?.(track); await audio.play(); } else audio.pause(); };
  return <div className={compact ? "legiscast-transport legiscast-transport-compact" : "mt-4 rounded-2xl bg-slate-50 p-3 lg:mt-5 lg:rounded-xl lg:p-4"}>
    <audio className="legiscast-transport-element" style={{ display: "none" }} ref={audioRef} src={track.url} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)} onTimeUpdate={(event) => { const time = event.currentTarget.currentTime; setCurrentTime(time); try { window.localStorage.setItem(`legiscast-audio:${track.id}`, String(time)); } catch {} }} onEnded={onEnded} />
    <LegiscastAudioNotice track={track} seconds={currentTime} lawSlug={lawSlug} lawTitle={lawTitle} compact={compact} />
    {!hideTitle ? <p className={compact ? "legiscast-transport-title" : "text-center text-base font-black leading-snug text-[#062a5f] lg:text-left"}>{track.title}</p> : null}
    {!compact && track.description ? <p className="mt-1 hidden text-sm text-slate-600 lg:block">{track.description}</p> : null}
    <input className={compact ? "legiscast-transport-progress" : "mt-3 w-full accent-blue-700 lg:mt-4"} aria-label="Posição da reprodução" type="range" min="0" max={Number.isFinite(duration) ? duration : 0} value={Math.min(currentTime, duration || 0)} onChange={(event) => { const audio = audioRef.current; if (audio) audio.currentTime = Number(event.target.value); }} />
    <div className={compact ? "legiscast-transport-times" : "mt-1 flex justify-between text-xs font-semibold text-slate-500"}><span>{formatTime(currentTime)}</span><span>{formatTime(duration)}</span></div>
    <div className={compact ? "legiscast-transport-controls" : "mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2 lg:mt-4"}>
      <button type="button" aria-label="Voltar 15 segundos" onClick={() => seek(-15)} className={compact ? "legiscast-transport-skip" : "mx-auto min-h-11 w-14 rounded-full border border-slate-300 bg-white px-1 text-sm font-bold text-slate-700 lg:min-h-12 lg:w-full lg:rounded-xl lg:px-3 lg:text-base"}>{compact ? "↶ 15" : <><span className="lg:hidden" aria-hidden="true">↶ 15</span><span className="hidden lg:inline">↺ 15s</span></>}</button>
      <button type="button" aria-label={playing ? "Pausar" : "Reproduzir"} onClick={() => void toggle()} className={compact ? "legiscast-transport-play" : "flex min-h-14 min-w-14 items-center justify-center rounded-full bg-blue-700 px-0 text-xl font-black text-white shadow-sm lg:min-w-32 lg:rounded-xl lg:px-5 lg:text-lg"}>{compact ? (playing ? "⏸" : "▶") : <><span className="lg:hidden" aria-hidden="true">{playing ? "⏸" : "▶"}</span><span className="hidden lg:inline">{playing ? "Pausar" : "Reproduzir"}</span></>}</button>
      <button type="button" aria-label="Avançar 15 segundos" onClick={() => seek(15)} className={compact ? "legiscast-transport-skip" : "mx-auto min-h-11 w-14 rounded-full border border-slate-300 bg-white px-1 text-sm font-bold text-slate-700 lg:min-h-12 lg:w-full lg:rounded-xl lg:px-3 lg:text-base"}>{compact ? "15 ↷" : <><span className="lg:hidden" aria-hidden="true">15 ↷</span><span className="hidden lg:inline">15s ↻</span></>}</button>
      <label className={compact ? "legiscast-transport-speed" : "col-span-3 mt-1 flex min-h-10 items-center justify-center gap-2 border-t border-slate-200 pt-2 text-xs font-bold text-slate-700 lg:min-h-11 lg:justify-end lg:pt-3 lg:text-sm"}>Velocidade<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>{speeds.map((value) => <option key={value} value={value}>{String(value).replace(".", ",")}x</option>)}</select></label>
    </div>
  </div>;
}

function StructureSummary({ structure, tracks, index, onSelect, onNavigateToPdfPage }: { structure: Structure[]; tracks: AudioTrack[]; index: number; onSelect: (track: AudioTrack) => void; onNavigateToPdfPage?: (page: number) => void }) {
  const searchParams = useSearchParams();
  const rawTargetStructureId = searchParams.get("structure_id");
  const parsedTargetStructureId = rawTargetStructureId && /^\d+$/.test(rawTargetStructureId) ? Number(rawTargetStructureId) : null;
  const targetStructureId = parsedTargetStructureId && Number.isSafeInteger(parsedTargetStructureId) && parsedTargetStructureId > 0 ? parsedTargetStructureId : null;
  const tree = useMemo(() => buildLegiscastStructureTree(structure), [structure]);
  const tracksByStructure = useMemo(() => { const result = new Map<number, AudioTrack[]>(); for (const track of tracks) if (track.structureId !== null) result.set(track.structureId, [...(result.get(track.structureId) ?? []), track]); return result; }, [tracks]);
  const trackIndex = useMemo(() => new Map(tracks.map((track, position) => [track.id, position])), [tracks]);
  const unstructured = tracks.filter((track) => track.structureId === null);
  useEffect(() => {
    if (!targetStructureId) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`legiscast-structure-${targetStructureId}`)?.scrollIntoView({ block: "center" });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [targetStructureId, tree]);
  const render = (node: LegiscastStructureTreeItem, depth = 0): React.ReactNode => {
    const nodeTracks = tracksByStructure.get(node.id) ?? [];
    const structureTrack = nodeTracks.find((track) => track.order === 0);
    const playlistTracks = nodeTracks.filter((track) => track.order !== 0);
    const active = structureTrack ? trackIndex.get(structureTrack.id) === index : false;
    const target = node.id === targetStructureId;
    const navigablePage = onNavigateToPdfPage && Number.isSafeInteger(node.pdf_page) && Number(node.pdf_page) >= 1 ? Number(node.pdf_page) : null;
    const activate = (selectedTrack?: AudioTrack) => { if (selectedTrack) onSelect(selectedTrack); if (navigablePage !== null) onNavigateToPdfPage?.(navigablePage); };
    const label = <span className={node.tipo === "titulo" ? "font-black uppercase tracking-wide text-blue-950" : node.tipo === "capitulo" ? "font-bold text-slate-800" : "text-slate-600"}>{structureTrack ? "▶ " : navigablePage !== null ? "↗ " : ""}{node.nome}</span>;
    const itemClassName = `${node.tipo === "titulo" ? "mt-3 border-b border-blue-200 pb-2 pt-1 text-sm" : "pt-1 text-sm"}${target ? " rounded-xl bg-blue-50 ring-2 ring-blue-400 ring-offset-1" : ""}`;
    const mainClassName = target ? "w-full rounded-lg bg-blue-100 px-2 py-2 text-left" : active ? "w-full rounded-lg bg-blue-50 px-2 py-2 text-left ring-1 ring-blue-200" : "w-full rounded-lg px-2 py-2 text-left hover:bg-slate-50";
    // Ordem 0 preserva a faixa principal do capítulo. A partir da ordem 1,
    // cada áudio é um episódio próprio da playlist e fica fora da estrutura.
    return <li key={node.id} id={`legiscast-structure-${node.id}`} data-target-structure={target ? "true" : undefined} style={{ paddingLeft: `${Math.min(depth, 3) * 12}px` }} className={itemClassName}>{structureTrack || navigablePage !== null ? <button type="button" onClick={() => activate(structureTrack)} aria-current={active ? "true" : undefined} className={mainClassName}>{label}</button> : <div className={target ? "rounded-lg bg-blue-100 px-2 py-2" : "px-2 py-2"}>{label}</div>}{playlistTracks.map((track) => <button key={track.id} type="button" onClick={() => activate(track)} aria-current={trackIndex.get(track.id) === index ? "true" : undefined} className={trackIndex.get(track.id) === index ? "ml-2 mt-1 w-[calc(100%-0.5rem)] rounded bg-blue-50 px-2 py-1 text-left text-xs font-bold text-blue-800" : "ml-2 mt-1 w-[calc(100%-0.5rem)] rounded px-2 py-1 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50"}>▶ {track.title}</button>)}{node.children.length ? <ul>{node.children.map((child) => render(child, depth + 1))}</ul> : null}</li>;
  };
  return <nav className="legiscast-summary-scroll mt-5 max-h-96 overflow-y-auto border-t border-slate-200 pt-2" aria-label="Playlist do LegisCast"><p className="px-2 pb-1 text-xs font-black uppercase tracking-wide text-slate-500">Sumário da lei</p><ul>{tree.map((node) => render(node))}</ul>{unstructured.length ? <section className="mt-3 border-t border-slate-200 pt-2"><p className="px-2 text-xs font-bold text-slate-500">Outros áudios</p>{unstructured.map((track) => <button key={track.id} type="button" onClick={() => onSelect(track)} aria-current={trackIndex.get(track.id) === index ? "true" : undefined} className={trackIndex.get(track.id) === index ? "mt-1 w-full rounded bg-blue-50 px-2 py-2 text-left text-sm font-bold text-blue-800" : "mt-1 w-full rounded px-2 py-2 text-left text-sm font-semibold text-slate-600 hover:bg-slate-50"}>▶ {track.title}</button>)}</section> : null}</nav>;
}

export function LegiscastAudioPlayer({ slug, recorteId = null, embedded = false, lawTitle, onReady, onError, onSessionRequired, onNavigateToPdfPage, onScopeResolved }: { slug: string; recorteId?: string | null; embedded?: boolean; lawTitle?: string; onReady?: (lawTitle: string | null) => void; onError?: (message: string) => void; onSessionRequired?: () => void; onNavigateToPdfPage?: (page: number) => void; onScopeResolved?: (name: string | null) => void }) {
  const audioRef = useRef<HTMLAudioElement>(null); const [tracks, setTracks] = useState<AudioTrack[]>([]); const [structure, setStructure] = useState<Structure[]>([]); const [index, setIndex] = useState(0); const [currentTime, setCurrentTime] = useState(0); const [duration, setDuration] = useState(0); const [playing, setPlaying] = useState(false); const [speed, setSpeed] = useState(1); const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const track = tracks[index];
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!active) return;
        const token = data.session?.access_token;
        if (!token) {
          if (onSessionRequired) onSessionRequired();
          else { setState("unavailable"); onReady?.(null); }
          return;
        }
        const query = recorteId ? `?recorte_id=${encodeURIComponent(recorteId)}` : "";
        const response = await fetch(`/api/aluno/leis/${encodeURIComponent(slug)}/legiscast${query}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof body.message === "string" ? body.message : "Não foi possível carregar o LegisCast.");
        if (!active) return;
        onScopeResolved?.(body.recorte && typeof body.recorte.nome === "string" ? body.recorte.nome : null);
        const loadedTracks = Array.isArray(body.audios) ? body.audios as AudioTrack[] : [];
        setTracks(loadedTracks);
        setStructure(Array.isArray(body.structure) ? body.structure as Structure[] : []);
        setState(loadedTracks.length ? "ready" : "unavailable");
        onReady?.(typeof body.lawTitle === "string" ? body.lawTitle : null);
      } catch (caught) {
        if (active) onError?.(caught instanceof Error ? caught.message : "Não foi possível carregar o LegisCast.");
      }
    })();
    return () => { active = false; };
  }, [slug, recorteId, onReady, onError, onSessionRequired, onScopeResolved]);
  useEffect(() => { const audio = audioRef.current; if (!audio || !track) return; const saved = Number(window.localStorage.getItem(`legiscast-audio:${track.id}`)); audio.currentTime = Number.isFinite(saved) && saved > 0 ? saved : 0; setCurrentTime(audio.currentTime); setDuration(track.durationSeconds ?? 0); }, [track]);
  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = speed; }, [speed]);
  if (state === "loading") return null;
  if (state === "unavailable") return <section className={embedded ? "min-w-0 border-t border-slate-200 pt-6" : "min-w-0 rounded-2xl border border-blue-100 bg-white p-5 shadow-sm sm:p-7"}><h2 className={embedded ? "sr-only" : "text-3xl font-black text-[#062a5f]"}>🎧 LegisCast</h2><p className="mt-2 text-sm text-slate-600">Áudios do LegisCast ainda não disponíveis para este conteúdo.</p>{structure.length ? <StructureSummary structure={structure} tracks={[]} index={-1} onSelect={() => undefined} onNavigateToPdfPage={onNavigateToPdfPage} /> : null}</section>;
  const seek = (delta: number) => { const audio = audioRef.current; if (!audio) return; audio.currentTime = Math.max(0, Math.min(audio.duration || duration, audio.currentTime + delta)); };
  const toggle = async () => { const audio = audioRef.current; if (!audio) return; if (audio.paused) await audio.play(); else audio.pause(); };
  const select = (next: AudioTrack) => { const nextIndex = tracks.findIndex((item) => item.id === next.id); if (nextIndex >= 0) setIndex(nextIndex); };
  return <section className={embedded ? "flex min-w-0 flex-col border-t border-slate-200 pt-4" : "min-w-0 rounded-2xl border border-blue-100 bg-white p-5 shadow-sm sm:p-7"} aria-labelledby="legiscast-audio-title"><h2 id="legiscast-audio-title" className={embedded ? "sr-only" : "text-3xl font-black text-[#062a5f]"}>{embedded ? "Controles de reprodução" : "🎧 LegisCast"}</h2>{track ? <LegiscastAudioNotice track={track} seconds={currentTime} lawSlug={slug} lawTitle={lawTitle} /> : null}<AudioElement key={track?.id} ref={audioRef} src={track?.url} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)} onTimeUpdate={(event) => { const time = event.currentTarget.currentTime; setCurrentTime(time); try { window.localStorage.setItem(`legiscast-audio:${track.id}`, String(time)); } catch {} }} onEnded={() => { if (index < tracks.length - 1) setIndex(index + 1); }} /><div className="mt-4 rounded-2xl bg-slate-50 p-3"><p className="text-center text-base font-black leading-snug text-[#062a5f]">{track?.title}</p><input className="mt-3 w-full accent-blue-700" aria-label="Posição da reprodução" type="range" min="0" max={Number.isFinite(duration) ? duration : 0} value={Math.min(currentTime, duration || 0)} onChange={(event) => { const audio = audioRef.current; if (audio) audio.currentTime = Number(event.target.value); }} /><div className="mt-1 flex justify-between text-xs font-semibold text-slate-500"><span>{formatTime(currentTime)}</span><span>{formatTime(duration)}</span></div><div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2"><button type="button" aria-label="Voltar 15 segundos" onClick={() => seek(-15)} className="mx-auto min-h-11 w-14 rounded-full border border-slate-300 bg-white px-1 text-sm font-bold text-slate-700"><span aria-hidden="true">↶ 15</span></button><button type="button" aria-label={playing ? "Pausar" : "Reproduzir"} onClick={() => void toggle()} className="flex min-h-14 min-w-14 items-center justify-center rounded-full bg-blue-700 px-0 text-xl font-black text-white shadow-sm"><span aria-hidden="true">{playing ? "⏸" : "▶"}</span></button><button type="button" aria-label="Avançar 15 segundos" onClick={() => seek(15)} className="mx-auto min-h-11 w-14 rounded-full border border-slate-300 bg-white px-1 text-sm font-bold text-slate-700"><span aria-hidden="true">15 ↷</span></button><label className="col-span-3 mt-1 flex min-h-10 items-center justify-center gap-2 border-t border-slate-200 pt-2 text-xs font-bold text-slate-700">Velocidade<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))} className="min-h-10 rounded-xl border border-slate-300 bg-white px-2 text-sm">{speeds.map((value) => <option key={value} value={value}>{String(value).replace(".", ",")}x</option>)}</select></label></div></div><StructureSummary structure={structure} tracks={tracks} index={index} onSelect={select} onNavigateToPdfPage={onNavigateToPdfPage} /></section>;
}
