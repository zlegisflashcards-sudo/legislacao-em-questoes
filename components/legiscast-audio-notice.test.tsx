// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { LegiscastAudioNotice, legiscastAudioReportHref } from "./legiscast-audio-notice";

const track = { id: "faixa-id", title: "Art. 37 e § 19", url: "https://example.com/audio?token=private" };
const report = { lawTitle: "Constituição Federal", lawSlug: "cf", track, seconds: 123.7 };

describe("aviso e reporte de possível erro de áudio", () => {
  it("preenche e-mail com identificação da lei, faixa e posição sem link de áudio", () => {
    const url = new URL(legiscastAudioReportHref(report));
    expect(url.pathname).toBe("zlegisflashcards@gmail.com");
    expect(url.searchParams.get("subject")).toBe("Reportar possível erro no LegisCast");
    expect(url.searchParams.get("body")).toContain("Lei: Constituição Federal");
    expect(url.searchParams.get("body")).toContain("Código da lei: cf");
    expect(url.searchParams.get("body")).toContain("Áudio: Art. 37 e § 19");
    expect(url.searchParams.get("body")).toContain("ID do áudio: faixa-id");
    expect(url.searchParams.get("body")).toContain("Minuto aproximado: 2:03");
    expect(url.searchParams.get("body")).toContain("Descrição do possível erro:");
    expect(url.searchParams.get("body")).not.toContain("token");
  });

  it("exibe aviso, alternativas de estudo e ação de reporte em ambos os layouts", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const div = document.createElement("div");
    const root = createRoot(div);
    try {
      for (const compact of [false, true]) {
        await act(async () => root.render(<LegiscastAudioNotice {...report} compact={compact} />));
        expect(div.textContent).toContain("inteligência artificial");
        expect(div.textContent).toContain("PDF");
        expect(div.textContent).toContain("questões comentadas");
        expect(div.textContent).toContain("texto oficial da legislação");
        expect(div.querySelector("a")?.getAttribute("href")).toBe(legiscastAudioReportHref(report));
        expect(Boolean(div.querySelector("details"))).toBe(compact);
      }
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
