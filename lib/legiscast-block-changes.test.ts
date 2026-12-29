import { describe, expect, it } from "vitest";
import { latestBlockChangesByTrack, type BlockChange } from "./legiscast-block-changes";
import { legiscastTrackFreshness, legiscastStructureFreshness } from "./legiscast-audio-freshness";
import { hasLegiscastLegalTextChange } from "./legiscast-legal-text-change";

const structures = [null, 1, 2, null, 4, null].map((parentId, i) => ({ id: i + 1, parentId }));
const main = { id: "principios", structureId: 1, active: true, coveredStructureIds: [4] };
const sibling = { id: "outro", structureId: 6, active: true };
const track = { ativo: true, created_at: "2026-09-24T12:00:00Z" };
const date = "2026-12-22T18:41:58Z";
const change = (structure_id: number | null): BlockChange => ({ lei_id: 10, structure_id, legislacao_atualizada_em: date });
const resolve = (rows: BlockChange[]) => latestBlockChangesByTrack(10, structures, [main, sibling], rows);
const status = (rows: BlockChange[]) => legiscastTrackFreshness({ ...track, ...resolve(rows).get(main.id) });

describe("incidência de uma alteração sobre a faixa", () => {
  it("mantém Princípios Fundamentais atual quando muda outro título, outra lei ou um registro sem estrutura", () => {
    const rows = [change(6), change(null), { ...change(1), lei_id: 20 }];
    expect(status(rows)).toBe("current");
    expect(resolve(rows).get(sibling.id)?.legalChangeAt).toBe(date);
  });
  it.each([1, 2, 3, 4, 5])("alcança vínculo direto, editorial e descendentes no bloco %i", id => {
    expect(status([change(id)])).toBe("outdated");
  });
  it("atribui o neto à faixa específica mais próxima", () => {
    const tracks = [main, { id: "filho", structureId: 2, active: true }];
    const found = latestBlockChangesByTrack(10, structures, tracks, [change(3)]);
    expect([...found.keys()]).toEqual(["filho"]);
  });
  it("não confunde cadastro com nova redação e não esconde alteração simultânea", () => {
    const created = { ...change(2), created_at: date };
    expect(status([created])).toBe("check");
    expect(status([created, change(3)])).toBe("outdated");
    expect(status([{ ...change(6), created_at: date }, change(1)])).toBe("outdated");
  });
  it("mantém decisões manuais e reabre só por evento posterior", () => {
    const review = { ...track, situacao_atualizacao_manual: "atual" as const, situacao_atualizacao_em: "2026-12-22T19:00:00Z" };
    const past = resolve([change(1), { ...change(3), created_at: date }]).get(main.id);
    expect(legiscastTrackFreshness({ ...review, ...past })).toBe("current");
    expect(legiscastTrackFreshness({ ...review, ...past, legalChangeAt: "2026-12-22T20:00:00Z" })).toBe("outdated");
    expect(legiscastStructureFreshness([track, { ...track, situacao_atualizacao_manual: "desatualizado" }])).toBe("outdated");
  });
  it("compara instantes com fusos diferentes e mantém o registro mais recente", () => {
    const later = "2026-12-22T16:15:00-03:00";
    expect(resolve([{ ...change(1), legislacao_atualizada_em: later }, change(3)]).get(main.id)?.legalChangeAt).toBe(later);
  });
  it("preserva a redação em mudanças de estilo e espaçamento, inclusive caracteres invisíveis", () => {
    expect(hasLegiscastLegalTextChange("Art. 1º Direito.", "<p><b>Art.</b> 1º Dire\u200bito .</p>")).toBe(false);
  });
});
