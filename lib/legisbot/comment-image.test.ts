import { afterEach, describe, expect, it, vi } from "vitest";
import { sanitizarComentarioHtml } from "./sanitize-comment-html";
import { prepararComentarioParaEditor } from "./prepare-comment-html";

describe("imagens nas explicações", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("preserva a imagem do armazenamento ao preparar e limpar o comentário", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    const url = "https://example.supabase.co/storage/v1/object/public/records-images/legisbot/123e4567-e89b-42d3-a456-426614174000.png";
    const html = `<p>Antes</p><img src="${url}" alt="Esquema" onerror="alert(1)"><p>Depois</p>`;
    const result = sanitizarComentarioHtml(prepararComentarioParaEditor(html));
    expect(result).toContain(`<img src="${url}" alt="Esquema"`);
    expect(result).not.toContain("onerror");
    expect(result.indexOf("Antes")).toBeLessThan(result.indexOf("<img"));
    expect(result.indexOf("Depois")).toBeGreaterThan(result.indexOf("<img"));
  });

  it("remove fontes externas e URLs não autorizadas", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    for (const src of ["https://evil.example/image.png", "javascript:alert(1)", "https://example.supabase.co/storage/v1/object/public/records-images/other/file.png"]) {
      expect(sanitizarComentarioHtml(`<img src="${src}">`)).not.toContain("<img");
    }
  });
});
