// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { LegiscastAudiosAdmin } from "./legiscast-audios-admin";

const law = { id: 1, slug: "lei-teste", titulo: "Lei de teste" };
const structure = (id: number, parent_id: number | null, tipo: string) => ({
  id, parent_id, tipo, lei_id: law.id, ordem: id, nome: `${tipo} ${id}`, audio_not_applicable: false,
});
const structures = [
  structure(1, null, "parte"), structure(2, 1, "capitulo"),
  structure(3, 1, "capitulo"), structure(4, 3, "secao"),
];
const track = (structure_id: number) => ({
  id: `audio-${structure_id}`, structure_id, lei_id: law.id, ordem: structure_id, ativo: true,
  titulo: `Capítulo ${structure_id}`, publicado_em: "2026-12-11", duracao_segundos: structure_id === 2 ? 3600 : 2100,
  storage_path: `audios/${structure_id}.m4a`,
});
const audios = [track(2), track(3)];

async function expectCoverage(data: { audios: unknown[]; blockChanges?: unknown[] }, percent: number, missing: number, outdated: number, duration: string, pending?: string, check = 0) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    laws: [law], structures, coverages: [], jobs: [], coverageAvailable: true, blockFreshnessAvailable: true, ...data,
  })));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<LegiscastAudiosAdmin lawContext={law} />));
    const coverage = container.querySelector('[aria-label="Cobertura do LegisCast"]');
    expect(coverage?.textContent).toContain(`Cobertura do LegisCast · ${percent}%`);
    expect(coverage?.querySelector('[aria-label*="desatualizados"]')?.getAttribute("aria-label"))
      .toBe(`${(percent / 100) * structures.length} cobertos, ${missing} sem áudio e ${outdated} desatualizados${check ? ` e ${check} para conferir` : ""}`);
    if (check) {
      expect(coverage?.textContent).toContain(`Conferir · ${check}`);
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-controls="legiscast-3"]')!.click());
      const detail = container.querySelector("#legiscast-3");
      expect(detail?.textContent).toContain("Confirmar revisão");
      expect(detail?.textContent).toContain("Marcar desatualizado");
      expect(detail?.textContent).not.toContain("Áudio desatualizado");
    }
    expect(coverage?.querySelector('[data-testid="legiscast-total-duration"]')?.textContent).toBe(`Total de áudio: ${duration}`);
    if (pending) expect(coverage?.textContent).toContain(pending);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
}

describe("cobertura do LegisCast no painel da lei", () => {
  it("conta a Parte quando todos os capítulos estão cobertos, sem uma faixa adicional", async () =>
    expectCoverage({ audios }, 100, 0, 0, "1h 35min"));
  it("não conta a Parte quando falta um capítulo", async () =>
    expectCoverage({ audios: [audios[1]] }, 50, 2, 0, "35min"));
  it("não conta a Parte quando um capítulo está desatualizado", async () =>
    expectCoverage({ audios, blockChanges: [{ lei_id: law.id, structure_id: 2, legislacao_atualizada_em: "2026-12-12" }] }, 50, 1, 1, "1h 35min"));
  it("sinaliza a faixa inteira quando muda a seção coberta e mantém o capítulo irmão", async () =>
    expectCoverage({ audios, blockChanges: [{ lei_id: law.id, structure_id: 4, legislacao_atualizada_em: "2026-12-12" }] }, 25, 1, 2, "1h 35min"));
  it("aplica a revisão manual do capítulo também à seção herdada", async () =>
    expectCoverage({ audios: [audios[0], { ...audios[1], situacao_atualizacao_manual: "atual", situacao_atualizacao_em: "2026-12-13" }],
      blockChanges: [{ lei_id: law.id, structure_id: 4, legislacao_atualizada_em: "2026-12-12" }] }, 100, 0, 0, "1h 35min"));
  it("separa cadastro inicial sem redação anterior e deixa as duas ações de revisão disponíveis", async () =>
    expectCoverage({ audios, blockChanges: [{ lei_id: law.id, structure_id: 4, created_at: "2026-12-12", legislacao_atualizada_em: "2026-12-12" }] }, 25, 1, 0, "1h 35min", undefined, 2));
  it("mostra zero quando não há áudio ativo", async () =>
    expectCoverage({ audios: audios.map((audio) => ({ ...audio, ativo: false })) }, 0, 4, 0, "0min"));
  it("indica duração incompleta sem omitir a cobertura", async () =>
    expectCoverage({ audios: [audios[0], { ...audios[1], duracao_segundos: null }] }, 100, 0, 0, "1h 00min", "Duração pendente de 1 faixa"));
});
