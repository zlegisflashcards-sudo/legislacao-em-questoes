import { beforeEach, describe, expect, it, vi } from "vitest";

const { admin, upload } = vi.hoisted(() => ({ admin: vi.fn(), upload: vi.fn() }));
vi.mock("@/lib/admin-auth", () => ({ obterAdministrador: admin }));
vi.mock("@/lib/supabase-server", () => ({ getSupabaseServerClient: () => ({ storage: { from: () => ({ upload, getPublicUrl: (path: string) => ({ data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/records-images/${path}` } }) }) } }) }));
import { POST } from "./route";

function request(bytes: number[], type = "image/png") {
  const form = new FormData();
  form.set("image", new File([new Uint8Array(bytes)], "imagem.png", { type }));
  return new Request("http://localhost/api/admin/legisbot/imagem", { method: "POST", body: form });
}

describe("envio de imagem do LegisBot", () => {
  beforeEach(() => { vi.clearAllMocks(); upload.mockResolvedValue({ error: null }); });
  it("recusa quem não é administrador", async () => {
    admin.mockResolvedValue(null);
    expect((await POST(request([137, 80, 78, 71, 13, 10, 26, 10]))).status).toBe(401);
    expect(upload).not.toHaveBeenCalled();
  });
  it("rejeita conteúdo que não corresponde ao formato", async () => {
    admin.mockResolvedValue({ id: "admin" });
    expect((await POST(request([1, 2, 3]))).status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });
  it("envia arquivo validado para o espaço de imagens das explicações", async () => {
    admin.mockResolvedValue({ id: "admin" });
    const response = await POST(request([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(response.status).toBe(200);
    expect((await response.json()).url).toMatch(/\/legisbot\/[a-f0-9-]+\.png$/);
    expect(upload).toHaveBeenCalledOnce();
  });
});
