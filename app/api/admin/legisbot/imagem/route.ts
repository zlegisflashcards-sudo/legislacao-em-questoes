import { randomUUID } from "node:crypto";
import { obterAdministrador } from "@/lib/admin-auth";
import { getSupabaseServerClient } from "@/lib/supabase-server";

const MAX_BYTES = 3 * 1024 * 1024;
const types: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function validSignature(bytes: Uint8Array, type: string) {
  if (type === "image/png") return [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
  if (type === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === "image/webp") return Buffer.from(bytes.subarray(0, 4)).toString() === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString() === "WEBP";
  return false;
}

export async function POST(request: Request) {
  try {
    if (!await obterAdministrador()) return Response.json({ error: "Autenticação administrativa obrigatória." }, { status: 401 });
    const image = (await request.formData()).get("image");
    if (!(image instanceof File) || !image.size || !types[image.type]) return Response.json({ error: "Selecione uma imagem PNG, JPEG ou WebP." }, { status: 400 });
    if (image.size > MAX_BYTES) return Response.json({ error: "A imagem deve ter no máximo 3 MB." }, { status: 413 });
    const bytes = new Uint8Array(await image.arrayBuffer());
    if (!validSignature(bytes, image.type)) return Response.json({ error: "O conteúdo não corresponde a uma imagem válida." }, { status: 400 });
    const storage = getSupabaseServerClient().storage.from("records-images");
    const path = `legisbot/${randomUUID()}.${types[image.type]}`;
    const { error } = await storage.upload(path, bytes, { contentType: image.type, cacheControl: "3600", upsert: false });
    if (error) throw error;
    return Response.json({ url: storage.getPublicUrl(path).data.publicUrl }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha ao enviar imagem do LegisBot", error instanceof Error ? error.message : "erro desconhecido");
    return Response.json({ error: "Não foi possível enviar a imagem." }, { status: 500 });
  }
}
