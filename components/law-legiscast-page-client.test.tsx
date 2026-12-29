// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LawLegiscastPageClient } from "./law-legiscast-page-client";

vi.mock("@/lib/supabase", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "fixture-audio" } } }) } },
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

const slug = "lei-de-teste";
const audioPath = `/api/aluno/leis/${slug}/legiscast`;
const tracks = [
  { id: "primeira", structureId: 2, title: "Primeira faixa", durationSeconds: 60, url: "/faixa-1.m4a" },
  { id: "segunda", structureId: 3, title: "Segunda faixa", durationSeconds: 60, url: "/faixa-2.m4a" },
];
const structure = [
  { id: 3, parent_id: 1, tipo: "capitulo", nome: "Capítulo II", ordem: 2, pdf_page: 4 },
  { id: 1, parent_id: null, tipo: "titulo", nome: "Título I", ordem: 1, pdf_page: 1 },
  { id: 2, parent_id: 1, tipo: "capitulo", nome: "Capítulo I", ordem: 1, pdf_page: 2 },
];

describe("LegisCast separado sem PDF", () => {
  let container: HTMLDivElement;
  let root: Root;
  const mount = () => act(async () => root.render(<LawLegiscastPageClient slug={slug} />));

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("consulta o catálogo e a disponibilidade de PDF com autorização e mantém seleção em ordem legal, sem autoplay", async () => {
    const fetchMock = vi.fn(async (url: string) => Response.json(url === audioPath ? { audios: tracks, structure, recorte: null, lawTitle: "Lei de teste" } : { materialId: null }));
    vi.stubGlobal("fetch", fetchMock);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);

    await mount();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith(`/api/legisbot/${slug}/pdf-material`, {
      headers: { Authorization: "Bearer fixture-audio" }, cache: "no-store",
    });
    expect(fetchMock).toHaveBeenCalledWith(audioPath, {
      headers: { Authorization: "Bearer fixture-audio" }, cache: "no-store",
    });
    expect(container.querySelector("h1")?.textContent).toBe("Lei de teste");
    expect(container.querySelector("audio")?.getAttribute("src")).toBe(tracks[0].url);
    const playlist = container.querySelector('nav[aria-label="Playlist do LegisCast"]');
    const choices = [...(playlist?.querySelectorAll("button") ?? [])];
    expect(choices.map((button) => button.textContent)).toEqual(["▶ Primeira faixa", "▶ Segunda faixa"]);
    expect(playlist?.textContent).toContain("Título I"); // Metadado de página não cria um botão de PDF.
    expect(container.textContent).not.toMatch(/Baixar legislação esquematizada|Imprimir/);
    expect(container.textContent).toContain("questões comentadas");
    let report = new URL(container.querySelector('a[href^="mailto:"]')!.getAttribute("href")!);
    expect(report.searchParams.get("body")).toContain("ID do áudio: primeira");
    expect(report.searchParams.get("body")).toContain("Lei: Lei de teste");
    await act(async () => { const audio = container.querySelector("audio")!; audio.currentTime = 25; audio.dispatchEvent(new Event("timeupdate", { bubbles: true })); });
    report = new URL(container.querySelector('a[href^="mailto:"]')!.getAttribute("href")!);
    expect(report.searchParams.get("body")).toContain("Minuto aproximado: 0:25");
    await act(async () => choices[1].click());
    expect(container.querySelector("audio")?.getAttribute("src")).toBe(tracks[1].url);
    report = new URL(container.querySelector('a[href^="mailto:"]')!.getAttribute("href")!);
    expect(report.searchParams.get("body")).toContain("ID do áudio: segunda");
    expect(report.searchParams.get("body")).toContain("Minuto aproximado: 0:00");
    expect(play).not.toHaveBeenCalled();
  });

  it("não renderiza título nem faixa se a autorização do catálogo falhar", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      message: "Lei não liberada", lawTitle: "Título privado", audios: tracks,
    }, { status: 404 })));

    await mount();

    expect(container.textContent).toContain("Lei não liberada");
    expect(container.textContent).not.toContain("Título privado");
    expect(container.querySelector("audio")).toBeNull();
  });
});
