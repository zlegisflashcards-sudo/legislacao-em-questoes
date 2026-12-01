import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { obterAdministrador } from "@/lib/admin-auth";
import { createSandboxPixCheckout } from "@/lib/asaas/sandbox-pix.mjs";
import {
  pilotPath, pilotItems, pilotOrigin, isSandboxKey, signPilotSession, readPilotSession,
  sandboxCheckoutLink, observePilotPayment, simulatePilotPayment,
} from "@/lib/asaas/sandbox-pilot.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cookie = "__Secure-lf-asaas-pilot";
const noStore = { "Cache-Control": "private, no-store", "Referrer-Policy": "same-origin" };

function page(message: string, checkoutId?: string, pending = false, status = 200) {
  const checkout = checkoutId
    ? '<p><a rel="noreferrer" href="' + sandboxCheckoutLink(checkoutId) + '">Abrir checkout Asaas Sandbox e gerar QR</a></p>'
    : "";
  const button = checkoutId
    ? '<button name="action" value="consultar">Consultar Pix de teste</button>' +
      (pending ? ' <button name="action" value="simular">Simular pagamento no Sandbox</button>' : "")
    : '<button name="action" value="criar">Criar checkout de teste</button>';
  const html = '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Piloto Pix | LegisFlashcards</title><main><h1>Pix no Sandbox</h1><p>Dois itens fictícios, um único Pix de R$ 9,00.</p>' +
    '<ul><li>Lei integral: R$ 5,00</li><li>Recorte: R$ 4,00</li></ul><p>Não use seu banco nem dados de alunos. Este teste não libera acesso real.</p>' +
    '<p role="status">' + message + '</p>' + checkout +
    (status === 503 ? "" : '<form method="post" action="' + pilotPath + '">' + button + '</form>') +
    '</main></html>';
  return new NextResponse(html, { status, headers: {
    ...noStore, "Content-Type": "text/html; charset=utf-8",
    "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  } });
}

async function authorize(origin: string) {
  try {
    const admin = await obterAdministrador();
    if (admin) return { admin } as const;
  } catch { /* Não publicar detalhes da autenticação. */ }
  const login = new URL("/admin/login", origin);
  return { response: NextResponse.redirect(login, { status: 303, headers: noStore }) } as const;
}

const messages = {
  "awaiting-qr": "Gere o QR na página do Sandbox e volte para consultar.",
  pending: "Cobrança Pix de teste encontrada e ainda pendente.",
  confirmed: "O Sandbox confirmou o Pix de R$ 9,00. Não houve liberação de acesso real.",
  review: "A resposta do Sandbox ainda não pôde ser conciliada. Nenhum acesso foi liberado.",
};

export async function GET(req: NextRequest) {
  const origin = pilotOrigin(process.env, req.url);
  if (!origin) return new NextResponse(null, { status: 404, headers: noStore });
  const auth = await authorize(origin);
  if (auth.response) return auth.response;
  const key = process.env.ASAAS_SANDBOX_API_KEY;
  if (typeof key !== "string" || !isSandboxKey(key)) return page("Falta configurar uma chave Sandbox apenas nesta prévia.", undefined, false, 503);
  const active = readPilotSession(key, req.cookies.get(cookie)?.value, auth.admin.id);
  // O retorno do navegador nunca comprova pagamento.
  return page(active ? "Checkout aberto. Consulte o pagamento para verificar." : "Pronto para criar um checkout fictício.", active?.c);
}

export async function POST(req: NextRequest) {
  const origin = pilotOrigin(process.env, req.url);
  if (!origin) return new NextResponse(null, { status: 404, headers: noStore });
  if (req.headers.get("origin") !== origin ||
      !req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
    return new NextResponse(null, { status: 403, headers: noStore });
  }
  const auth = await authorize(origin);
  if (auth.response) return auth.response;
  const key = process.env.ASAAS_SANDBOX_API_KEY;
  if (typeof key !== "string" || !isSandboxKey(key)) return page("Falta configurar uma chave Sandbox apenas nesta prévia.", undefined, false, 503);
  const active = readPilotSession(key, req.cookies.get(cookie)?.value, auth.admin.id);
  try {
    const reader = req.body?.getReader();
    const decoder = new TextDecoder();
    let encoded = "";
    let bytes = 0;
    if (reader) for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 128) {
        await reader.cancel();
        return new NextResponse(null, { status: 413, headers: noStore });
      }
      encoded += decoder.decode(value, { stream: true });
    }
    encoded += decoder.decode();
    const form = new URLSearchParams(encoded);
    if (Array.from(form.keys()).length !== 1) return page("Ação de teste inválida.", active?.c, false, 400);
    const action = form.get("action");
    if (action === "criar") {
      if (active) {
        return NextResponse.redirect(new URL(pilotPath, origin), { status: 303, headers: noStore });
      }
      const orderId = randomUUID();
      const p = await createSandboxPixCheckout({ apiKey: key, previewOrigin: origin, orderId, items: [...pilotItems], callbackPath: pilotPath });
      const res = NextResponse.redirect(new URL(pilotPath, origin), { status: 303, headers: noStore });
      res.cookies.set(cookie, signPilotSession(key, auth.admin.id, orderId, p.checkoutId), {
        httpOnly: true, secure: true, sameSite: "lax", path: pilotPath, maxAge: 35 * 60,
      });
      return res;
    }
    if (!active || (action !== "consultar" && action !== "simular")) return page("Abra primeiro o checkout de teste.", active?.c, false, 400);
    const request = { key, id: active.c };
    const p = action === "simular" ? await simulatePilotPayment(request) : await observePilotPayment(request);
    return page(messages[p.state as keyof typeof messages], active.c, p.state === "pending");
  } catch (error) {
    const providerStatus = (error as { providerStatus?: unknown })?.providerStatus;
    const message = typeof providerStatus === "number" && Number.isInteger(providerStatus) && providerStatus >= 400 && providerStatus <= 599
      ? "O Sandbox recusou o checkout (HTTP " + providerStatus + ")."
      : "Não foi possível concluir a ação no Sandbox. Nenhum acesso foi liberado.";
    // Não retornar payload do provedor, dados cadastrais ou qualquer credencial.
    return page(message, active?.c, false, 502);
  }
}
