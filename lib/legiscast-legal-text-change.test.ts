import { describe, expect, it } from "vitest";
import { hasLegiscastLegalTextChange } from "./legiscast-legal-text-change";
import { legiscastTrackFreshness } from "./legiscast-audio-freshness";

describe("alteração de conteúdo jurídico do LegisCast", () => {
  const art1 = "<p>Art. 1º A República Federativa do Brasil constitui-se em Estado Democrático de Direito.</p>";

  it("não confunde negrito, cor e espaço com alteração jurídica", () => {
    const formatted = '<div><b>Art. 1&ordm;</b>&nbsp; A República <span style="color: red">Federativa</span> do Brasil<br>constitui-se em <strong>Estado Democrático de Direito.</strong></div>';
    expect(hasLegiscastLegalTextChange(art1, formatted)).toBe(false);
  });

  it("não confunde nova divisão em parágrafos, lista ou tabela com novo conteúdo", () => {
    const old = "<p>I - prazo de 5 dias;</p><p>II - recurso.</p>";
    const next = "<table><tbody><tr><td>I - prazo de 5 dias;</td></tr><tr><td>II - recurso.</td></tr></tbody></table>";
    expect(hasLegiscastLegalTextChange(old, next)).toBe(false);
  });

  it("não normaliza diferenças juridicamente relevantes", () => {
    expect(hasLegiscastLegalTextChange("É permitido.", "Não é permitido.")).toBe(true);
    expect(hasLegiscastLegalTextChange("Prazo de 5 dias.", "Prazo de 10 dias.")).toBe(true);
    expect(hasLegiscastLegalTextChange("Lei 8.112/1990", "Lei 8.112/2090")).toBe(true);
    expect(hasLegiscastLegalTextChange("pode conceder; não pode revogar.", "pode conceder, não pode revogar.")).toBe(true);
  });

  it("permite reorganização explicitamente declarada, sem apagar aviso anterior", () => {
    const trimmed = "<p>Art. 1º</p>";
    expect(hasLegiscastLegalTextChange(art1, trimmed)).toBe(true);
    expect(hasLegiscastLegalTextChange(art1, trimmed, true)).toBe(false);
    const track = { ativo: true, created_at: "2026-09-24" };
    expect(legiscastTrackFreshness(track, "2026-12-22")).toBe("outdated");
  });

  it("mantém Título I atual e sinaliza a faixa que teve texto alterado", () => {
    const track = { ativo: true, created_at: "2026-09-24" };
    const next = "<p><strong>Art. 1º</strong> A República Federativa do Brasil constitui-se em Estado Democrático de Direito.</p>";
    const changedAt = hasLegiscastLegalTextChange(art1, next) ? "2026-12-29" : null;
    expect(legiscastTrackFreshness(track, changedAt)).toBe("current");
    const realChangeAt = hasLegiscastLegalTextChange("Art. 37. Texto anterior.", "Art. 37. Texto novo.") ? "2026-12-29" : null;
    expect(legiscastTrackFreshness(track, realChangeAt)).toBe("outdated");
  });
});
