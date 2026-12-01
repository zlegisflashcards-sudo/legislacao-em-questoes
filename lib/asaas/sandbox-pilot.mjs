import { createHmac, timingSafeEqual } from "node:crypto";

const sandboxApi = "https://api-sandbox.asaas.com/v3/";
const checkoutPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const paymentPattern = /^pay_[a-z0-9_]{4,75}$/i;
export const pilotPath = "/admin/asaas-sandbox";
export const pilotBranch = "feat/asaas-pix-sandbox";
export const pilotItems = Object.freeze([
  Object.freeze({ name: "Lei integral - teste", quantity: 1, unitCents: 500 }),
  Object.freeze({ name: "Recorte - teste", quantity: 1, unitCents: 400 }),
]);
export const pilotTotal = 900;

export function pilotOrigin(env, requestUrl) {
  if (env.VERCEL_ENV !== "preview" || env.VERCEL_GIT_COMMIT_REF !== pilotBranch) return null;
  const url = new URL(requestUrl);
  const hosts = [env.VERCEL_URL, env.VERCEL_BRANCH_URL].filter((h) =>
    typeof h === "string" && /^[a-z0-9-]+\.vercel\.app$/.test(h) &&
    h !== "legislacao-em-questoes.vercel.app"
  );
  return url.protocol === "https:" && hosts.includes(url.host) ? url.origin : null;
}

export function isSandboxKey(key) {
  return typeof key === "string" && /^\$aact_hmlg_[A-Za-z0-9_+=/-]+$/.test(key);
}

function mac(key, body) {
  return createHmac("sha256", key).update("legisflashcards-asaas-preview-v1\0").update(body).digest();
}

export function signPilotSession(key, user, orderId, checkoutId, now = Date.now()) {
  if (!isSandboxKey(key) || !checkoutPattern.test(user) || !checkoutPattern.test(orderId) || !checkoutPattern.test(checkoutId)) {
    throw new Error("Sessão de teste inválida.");
  }
  const body = Buffer.from(JSON.stringify({ u: user, o: orderId, c: checkoutId, e: now + 35 * 60_000 })).toString("base64url");
  return body + "." + mac(key, body).toString("base64url");
}

export function readPilotSession(key, token, user, now = Date.now()) {
  if (!isSandboxKey(key) || typeof token !== "string" || token.length > 900 || !/^[\w-]+\.[\w-]{43}$/.test(token)) return null;
  const [body, digest] = token.split(".");
  if (!timingSafeEqual(mac(key, body), Buffer.from(digest, "base64url"))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return s.u === user && checkoutPattern.test(s.o) && checkoutPattern.test(s.c) &&
      Number.isSafeInteger(s.e) && s.e > now && s.e <= now + 35 * 60_000 ? s : null;
  } catch { return null; }
}

export function sandboxCheckoutLink(id) {
  if (!checkoutPattern.test(id)) throw new Error("ID de checkout inválido.");
  const u = new URL("https://sandbox.asaas.com/checkoutSession/show");
  u.searchParams.set("id", id);
  return u.href;
}

async function sandboxRequest(key, pathname, fetchImpl, method = "GET") {
  if (!isSandboxKey(key)) throw new Error("Chave do Sandbox ausente.");
  const url = new URL(pathname, sandboxApi);
  const res = await fetchImpl(url, {
    method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
    headers: { access_token: key, "User-Agent": "LegisFlashcards-Pix-Sandbox" },
  });
  if (!res.ok) throw new Error("A Asaas respondeu HTTP " + res.status + ".");
  return res.json();
}

export async function observePilotPayment({ key, id, fetchImpl = fetch }) {
  if (!checkoutPattern.test(id)) throw new Error("ID de checkout inválido.");
  const params = new URLSearchParams({ checkoutSession: id, limit: "10", offset: "0" });
  const payload = await sandboxRequest(key, "payments?" + params, fetchImpl);
  if (!Array.isArray(payload?.data) || payload.hasMore || payload.data.length > 1) return { state: "review", paymentId: null };
  if (payload.data.length === 0) return { state: "awaiting-qr", paymentId: null };
  const p = payload.data[0];
  if (!p || !paymentPattern.test(p.id) || p.checkoutSession !== id || p.billingType !== "PIX" ||
      typeof p.value !== "number" || Math.abs(p.value * 100 - pilotTotal) > 1e-7) {
    return { state: "review", paymentId: null };
  }
  if (["CONFIRMED", "RECEIVED"].includes(p.status)) return { state: "confirmed", paymentId: p.id };
  if (p.status === "PENDING") return { state: "pending", paymentId: p.id };
  return { state: "review", paymentId: null };
}

export async function simulatePilotPayment({ key, id, fetchImpl = fetch }) {
  const p = await observePilotPayment({ key, id, fetchImpl });
  if (p.state !== "pending" || !p.paymentId) return p;
  await sandboxRequest(key, "sandbox/payment/" + encodeURIComponent(p.paymentId) + "/confirm", fetchImpl, "POST");
  return observePilotPayment({ key, id, fetchImpl });
}
