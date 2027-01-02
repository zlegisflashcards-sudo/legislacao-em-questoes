import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAuthorizedLegiscastAudioForStructure, listAuthorizedLegiscastAudios } from "./legiscast-audios-server";

const { db, sign } = vi.hoisted(() => ({
  db: { from: vi.fn(), storage: { from: vi.fn() } },
  sign: vi.fn(async (path: string) => ({ data: { signedUrl: "signed:" + path }, error: null })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-server", () => ({ getSupabaseServerClient: () => db }));
vi.mock("@/lib/law-study-server", () => ({
  authorizeLawStudy: async () => ({ lawId: 1, title: "Lei" }),
  LawStudyApiError: class extends Error {},
}));

const request = new Request("https://example.org/");
const get = (id: string | null) => getAuthorizedLegiscastAudioForStructure(request, "lei", id);

describe("disponibilidade do LegisCast para estudo", () => {
  let status: string | null;
  beforeEach(() => {
    status = "desatualizado";
    sign.mockClear();
    db.storage.from.mockReturnValue({ createSignedUrl: sign });
    db.from.mockImplementation((table: string) => ({
      select(fields: string) {
        if (table === "legiscast_audio_structure_coverage") {
          return { eq: () => ({ data: [{ audio_id: "a", structure_id: 3 }] }) };
        }
        const data = table === "law_structure"
          ? [1, 2, 3, 4].map(id => ({ id, nome: "Capítulo " + id, parent_id: id === 2 ? 1 : null, ordem: id, tipo: "capitulo" }))
          : [
              { id: "a", structure_id: 1, storage_path: "antiga", situacao_atualizacao_manual: status },
              { id: "b", structure_id: 4, storage_path: "vizinha", situacao_atualizacao_manual: null },
              { id: "c", structure_id: null, storage_path: "geral", situacao_atualizacao_manual: "desatualizado" },
            ];
        if (table === "legiscast_audios") expect(fields.split(",")).toContain("situacao_atualizacao_manual");
        return { eq: () => ({ eq: (key: string, value: boolean) => {
          expect([key, value]).toEqual(["ativo", true]);
          return { data };
        } }) };
      },
    }));
  });

  it("não assina faixas desatualizadas na playlist e preserva a vizinha sem marca", async () => {
    const result = await listAuthorizedLegiscastAudios(request, "lei");
    expect(result.audios.map(a => a.id)).toEqual(["b"]);
    expect(sign.mock.calls.map(call => call[0])).toEqual(["vizinha"]);
  });
  it.each(["1", "2", "3", null])("bloqueia acesso direto, herdado, editorial e geral: %s", async id => {
    expect(await get(id)).toEqual({ audio: null, status: "unavailable" });
    expect(sign).not.toHaveBeenCalled();
  });
  it("permite a faixa revisada e mantém o bloqueio da geral", async () => {
    status = "atual";
    expect((await get("1")).audio?.id).toBe("a");
    expect((await get("4")).audio?.id).toBe("b");
    expect((await listAuthorizedLegiscastAudios(request, "lei")).audios.map(a => a.id).sort()).toEqual(["a", "b"]);
  });
});
