import { describe, expect, it } from "vitest";
import { formatLegiscastTotalDuration, summarizeLegiscastAudioDuration } from "./legiscast-audio-duration";

const track = (id: string, duracao_segundos: number | null, storage_path?: string, ativo = true) =>
  ({ id, ativo, storage_path, duracao_segundos });

describe("duração total dos áudios do LegisCast", () => {
  it("soma faixas ativas únicas (por arquivo ou, sem caminho, por ID)", () => {
    expect(summarizeLegiscastAudioDuration([
      track("one", 3600, "file-1"),
      track("duplicate", 3600, "file-1"),
      track("two", 2100, "file-2"),
      track("three", 60),
      track("three", 60),
      track("inactive", 900, "file-3", false),
    ])).toEqual({ totalSeconds: 5760, unknownCount: 0 });
  });
  it("sinaliza duração ausente e utiliza a duração válida de arquivo repetido", () => {
    expect(summarizeLegiscastAudioDuration([
      track("one", null, "file-1"),
      track("duplicate", 180, "file-1"),
      track("two", 0, "file-2"),
      track("three", -5),
      track("four", NaN),
    ])).toEqual({ totalSeconds: 180, unknownCount: 3 });
  });
  it("retorna zero sem faixas ativas e formata horas acima de 24h", () => {
    expect(summarizeLegiscastAudioDuration([])).toEqual({ totalSeconds: 0, unknownCount: 0 });
    expect(formatLegiscastTotalDuration(0)).toBe("0min");
    expect(formatLegiscastTotalDuration(59)).toBe("59s");
    expect(formatLegiscastTotalDuration(61)).toBe("1min 01s");
    expect(formatLegiscastTotalDuration(45300)).toBe("12h 35min");
    expect(formatLegiscastTotalDuration(90000)).toBe("25h 00min");
  });
});
