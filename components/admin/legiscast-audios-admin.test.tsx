// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { LegiscastAudiosAdmin } from "./legiscast-audios-admin";

it("filtra o acervo, conta a faixa herdada uma vez e combina recorte com duplicidades", async () => {
  const law = { id: 1, slug: "lei", titulo: "Lei de teste" };
  const structures = [null, 1, 2, 1].map((parent_id, index) => ({
    id: index + 1, lei_id: 1, parent_id, ordem: index, tipo: "Bloco", nome: "N" + (index + 1), audio_not_applicable: false,
  }));
  const audios = [2, null].map((structure_id, index) => ({
    id: String(index), lei_id: 1, structure_id, ativo: true, duracao_segundos: 60, ordem: index, titulo: "Faixa " + index,
  }));
  const duplicateConflicts = [{ leiId: 1, kind: "direct-duplicate", structureId: 4, audioIds: ["a", "b"] }];
  vi.stubGlobal("fetch", async () => Response.json({ laws: [law], structures, audios, duplicateConflicts }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  try {
    await act(async () => root.render(<LegiscastAudiosAdmin lawContext={law} scopeFilters={[
      { id: "a", nome: "interno", nome_exibicao: "Prova", structure_ids: [2] },
      { id: "b", nome: "Vazio", nome_exibicao: null, structure_ids: [] },
    ]} />));
    const archive = [...el.querySelectorAll("h3")].find(title => title.textContent === "Acervo do LegisCast")!.parentElement!;
    const change = async (label: string, value: string) => act(async () => {
      const select = [...el.querySelectorAll("select")].find(item => item.parentElement?.textContent?.startsWith(label))!;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(archive.textContent).toContain("2 faixas");
    const coverage = () => el.querySelector('[aria-label="Cobertura do LegisCast"]')?.textContent;
    expect(coverage()).toContain("2 de 4 blocos"); expect(coverage()).toContain("Total de áudio: 2min");
    const blockControls = (id: number) => archive.querySelector(`[aria-controls="legiscast-${id}"]`)!.parentElement!;
    expect(blockControls(4).querySelector('input[type="checkbox"]')).toBeTruthy();
    expect(blockControls(2).querySelector('input[type="checkbox"]')).toBeNull();
    expect(blockControls(3).querySelector('input[type="checkbox"]')).toBeNull();
    await change("Recorte", "a");
    expect(coverage()).toContain("2 de 2 blocos"); expect(coverage()).toContain("Total de áudio: 1min");
    expect(coverage()).toContain("Cobertura · 100%");
    expect(archive.textContent).toContain("1 faixa");
    expect(archive.textContent).not.toContain("N4");
    expect(archive.textContent).toContain("N1");
    expect(el.querySelector('[aria-controls="legiscast-1"]')).toBeNull();
    expect(el.querySelector('[aria-controls="legiscast-3"]')).toBeTruthy();
    expect(el.querySelector('[aria-controls="legiscast-4"]')).toBeNull();
    expect(el.querySelector('[aria-controls="legiscast-law-root"]')).toBeNull();
    await change("Filtrar estruturas", "duplicates");
    expect(coverage()).toContain("Prova · Com duplicidade");
    expect(coverage()).toContain("0 de 0 blocos");
    expect(el.textContent).toContain("Nenhuma estrutura com duplicidade");
    await change("Recorte", "");
    expect(coverage()).toContain("0 de 1 bloco");
    expect(coverage()).toContain("Faltam · 100%");
    expect(el.querySelector('[aria-controls="legiscast-4"]')).toBeTruthy();
    await change("Filtrar estruturas", "all");
    expect(coverage()).toContain("Cobertura · 50%");
    await change("Recorte", "b");
    expect(el.textContent).toContain("Nenhuma estrutura neste recorte");
    expect(el.textContent).toContain("0 faixas");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
