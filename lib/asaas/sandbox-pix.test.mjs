import assert from "node:assert/strict";
import { test } from "node:test";
import { createSandboxPixCheckout, reconcileSandboxCheckoutEvent } from "./sandbox-pix.mjs";

const checkoutId = "2bd251f0-09b2-44ff-8a0c-a5cb29e5bbda";
const orderId = "4726b78e-b61c-4960-9cd3-34f94bb1cb73";
const token = "token-de-teste-com-mais-de-32-caracteres";
const args = {
  apiKey: "$aact_hmlg_chave-ficticia", previewOrigin: "https://preview.example.test",
  orderId, items: [{ name: "Piloto A", unitCents: 510, quantity: 2 }, { name: "Piloto B", unitCents: 290, quantity: 1 }],
};
const paid = {
  checkoutId, totalCents: 1310, receivedToken: token, configuredToken: token,
  payload: { id: "evt_fake&12", event: "CHECKOUT_PAID", checkout: { id: checkoutId, items: [{ value: 5.1, quantity: 2 }, { value: 2.9, quantity: 1 }] } },
};

test("envia dois itens ao sandbox e cria checkout pendente", async () => {
  const value = await createSandboxPixCheckout({ ...args, fetchImpl: async (url, init) => {
    assert.equal(url, "https://api-sandbox.asaas.com/v3/checkouts");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.access_token, args.apiKey);
    const body = JSON.parse(init.body);
    assert.deepEqual(body.billingTypes, ["PIX"]);
    assert.deepEqual(body.chargeTypes, ["DETACHED"]);
    assert.equal(body.externalReference, orderId);
    assert.equal(body.items[0].value, 5.1);
    assert.equal(body.items[1].value, 2.9);
    assert.ok(body.callback.successUrl.startsWith(args.previewOrigin + "/"));
    assert.equal("customerData" in body, false);
    return Response.json({ id: checkoutId });
  }});
  assert.deepEqual(value, { checkoutId, state: "pending", totalCents: 1310 });
});
test("bloqueia chave ou domínio de produção e preços inválidos", async () => {
  const fetchImpl = () => assert.fail("não deve chamar a Asaas");
  await assert.rejects(createSandboxPixCheckout({ ...args, fetchImpl, apiKey: "$aact_prod_nao-usar" }), /Sandbox/);
  await assert.rejects(createSandboxPixCheckout({ ...args, fetchImpl, previewOrigin: "https://www.legisflashcards.com.br" }), /produção/);
  await assert.rejects(createSandboxPixCheckout({ ...args, fetchImpl, items: [{ name: "x", quantity: 1, unitCents: 1.5 }] }), /Item inválido/);
});
test("não expõe retornos brutos nem aceita confirmação na criação", async () => {
  await assert.rejects(createSandboxPixCheckout({ ...args, fetchImpl: async () => new Response("não exibir", { status: 401 }) }), { message: /HTTP 401/ });
  await assert.rejects(createSandboxPixCheckout({ ...args, fetchImpl: async () => Response.json({ status: "PAID" }) }), /ID de checkout/);
});
test("só concilia o evento pago com token, checkout e total consistentes", () => {
  assert.deepEqual(reconcileSandboxCheckoutEvent(paid), { state: "paid", eventId: "evt_fake&12" });
  assert.equal(reconcileSandboxCheckoutEvent({ ...paid, receivedToken: "errado" }).state, "unauthorized");
  assert.equal(reconcileSandboxCheckoutEvent({ ...paid, totalCents: 1311 }).state, "review");
  assert.equal(reconcileSandboxCheckoutEvent({ ...paid, checkoutId: orderId }).state, "unmatched");
});
test("criado, expirado e cancelado não confirmam pagamento", () => {
  for (const [event, state] of [["CHECKOUT_CREATED", "ignored"], ["CHECKOUT_EXPIRED", "expired"], ["CHECKOUT_CANCELED", "canceled"]]) {
    assert.equal(reconcileSandboxCheckoutEvent({ ...paid, payload: { ...paid.payload, event } }).state, state);
  }
});
