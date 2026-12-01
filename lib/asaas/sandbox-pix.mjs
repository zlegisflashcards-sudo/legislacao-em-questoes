import { createHash, timingSafeEqual } from "node:crypto";

const checkoutEndpoint = "https://api-sandbox.asaas.com/v3/checkouts";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const eventStates = new Map([
  ["CHECKOUT_PAID", "paid"],
  ["CHECKOUT_CANCELED", "canceled"],
  ["CHECKOUT_EXPIRED", "expired"],
]);

function assertOrigin(origin) {
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin) {
    throw new TypeError("Informe somente a origem HTTPS de homologação.");
  }
  if (["legisflashcards.com.br", "www.legisflashcards.com.br", "legislacao-em-questoes.vercel.app"].includes(url.hostname)) {
    throw new TypeError("Não use o domínio de produção no piloto.");
  }
  return url;
}

function checkoutAmount(items) {
  if (!Array.isArray(items) || !items.length || items.length > 20) throw new TypeError("Itens inválidos.");
  let cents = 0;
  for (const item of items) {
    if (!item || typeof item.name !== "string" || !item.name.trim() || item.name.length > 80 ||
        !Number.isSafeInteger(item.unitCents) || item.unitCents < 1 ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      throw new TypeError("Item inválido.");
    }
    cents += item.unitCents * item.quantity;
  }
  if (cents < 500 || cents > 50_000) throw new TypeError("Valor fora dos limites deste piloto.");
  return cents;
}

/** Use no servidor. Os itens e preços devem vir do catálogo no servidor, nunca do navegador. */
export async function createSandboxPixCheckout({ apiKey, previewOrigin, orderId, items, callbackPath = '/', fetchImpl = fetch }) {
  if (typeof apiKey !== "string" || !/^\$aact_hmlg_[A-Za-z0-9_+=/-]+$/.test(apiKey)) {
    throw new TypeError("Configure uma chave nova do Sandbox da Asaas.");
  }
  if (typeof orderId !== "string" || !uuid.test(orderId)) throw new TypeError("ID do pedido inválido.");
  const origin = assertOrigin(previewOrigin);
  const totalCents = checkoutAmount(items);
  if (!["/", "/admin/asaas-sandbox"].includes(callbackPath)) throw new TypeError("Retorno de homologação inválido.");
  const callback = {};
  for (const [field, result] of [["successUrl", "concluido"], ["cancelUrl", "cancelado"], ["expiredUrl", "expirado"]]) {
    const url = new URL(callbackPath, origin);
    url.searchParams.set("asaas_teste", result);
    callback[field] = url.href;
  }
  const response = await fetchImpl(checkoutEndpoint, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", "User-Agent": "LegisFlashcards-Pix-Sandbox", access_token: apiKey },
    body: JSON.stringify({
      billingTypes: ["PIX"], chargeTypes: ["DETACHED"], minutesToExpire: 30,
      externalReference: orderId, callback,
      items: items.map(({ name, unitCents, quantity }) => ({ name, description: name, quantity, value: unitCents / 100 })),
    }),
  });
  if (!response.ok) throw Object.assign(new Error("Checkout Sandbox recusado."), { providerStatus: response.status });
  const body = await response.json();
  if (typeof body?.id !== "string" || !uuid.test(body.id)) throw new Error("A Asaas não retornou um ID de checkout válido.");
  return { checkoutId: body.id, totalCents, state: "pending" };
}

export function validSandboxWebhookToken(received, configured) {
  if (typeof configured !== "string" || configured.length < 33 ||
      typeof received !== "string" || received.length > 512) return false;
  const digest = (value) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(received), digest(configured));
}

/** Normaliza e concilia o evento. A gravação idempotente e a liberação não são feitas aqui. */
export function reconcileSandboxCheckoutEvent({ payload, receivedToken, configuredToken, checkoutId, totalCents }) {
  if (!validSandboxWebhookToken(receivedToken, configuredToken)) return { state: "unauthorized" };
  const eventId = payload?.id;
  if (typeof eventId !== "string" || !/^evt_[A-Za-z0-9_&-]{1,180}$/.test(eventId)) return { state: "invalid" };
  const state = eventStates.get(payload?.event);
  if (!state) return { state: "ignored", eventId };
  if (typeof checkoutId !== "string" || !uuid.test(checkoutId) || payload?.checkout?.id !== checkoutId) {
    return { state: "unmatched", eventId };
  }
  if (state === "paid") {
    const items = payload.checkout.items;
    if (!Number.isSafeInteger(totalCents) || totalCents < 500 || totalCents > 50_000 || !Array.isArray(items) || !items.length || items.length > 20) {
      return { state: "review", eventId };
    }
    let paidCents = 0;
    for (const item of items) {
      const cents = Math.round(item?.value * 100);
      if (typeof item?.value !== "number" || !Number.isSafeInteger(cents) || cents < 1 ||
        Math.abs(item.value * 100 - cents) > 1e-7 || !Number.isSafeInteger(item.quantity) ||
        item.quantity < 1 || item.quantity > 20 || cents > 50_000) return { state: "review", eventId };
      paidCents += cents * item.quantity;
    }
    if (paidCents !== totalCents) return { state: "review", eventId };
  }
  return { state, eventId };
}
