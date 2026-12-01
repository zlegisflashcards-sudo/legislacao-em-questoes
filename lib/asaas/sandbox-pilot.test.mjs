import test from "node:test";
import assert from "node:assert/strict";
import {
  pilotOrigin, signPilotSession, readPilotSession, sandboxCheckoutLink,
  observePilotPayment, simulatePilotPayment, pilotPath,
} from "./sandbox-pilot.mjs";
import { createSandboxPixCheckout } from "./sandbox-pix.mjs";

const key = "$aact_hmlg_fake_example_key";
const id = "f65bc81f-021e-43d5-bfe1-7c974cbeb9fd";
const user = "ad149c9d-0bee-49e9-9994-b12c16eed5a9";
const order = "00000000-0000-4000-8000-000000000001";
const origin = "https://piloto-teste.vercel.app";
const requestUrl = origin + pilotPath;
const env = { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feat/asaas-pix-sandbox", VERCEL_URL: "piloto-teste.vercel.app" };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const provider = (status = "PENDING", fields = {}) => ({data: [{id: "pay_sample1", checkoutSession: id, billingType: "PIX", status, value: 9, ...fields}], hasMore: false});

test("piloto só aceita prévia da branch e host registrados", () => {
  assert.equal(pilotOrigin(env, requestUrl), origin);
  assert.equal(pilotOrigin({...env,VERCEL_ENV:"production"}, requestUrl), null);
  assert.equal(pilotOrigin({...env,VERCEL_GIT_COMMIT_REF:"main"}, requestUrl), null);
  assert.equal(pilotOrigin(env, "https://www.legisflashcards.com.br" + pilotPath), null);
});
test("cookie do pedido é autenticado, pertence ao administrador e expira", () => {
  const s = signPilotSession(key, user, order, id, 100_000);
  assert.equal(readPilotSession(key, s, user, 100_001)?.c, id);
  assert.equal(readPilotSession(key, s, order, 100_001), null);
  assert.equal(readPilotSession(key, "x"+s, user, 100_001), null);
  assert.equal(readPilotSession(key, s, user, 2_300_001), null);
});
test("checkout é hospedado apenas no domínio Sandbox", () => {
  assert.equal(new URL(sandboxCheckoutLink(id)).hostname, "sandbox.asaas.com");
  assert.throws(() => sandboxCheckoutLink("https://asaas.com"));
});
test("consulta exige vínculo, método e total iguais", async () => {
  for (const changed of [{checkoutSession:order},{value:8.99},{billingType:"CREDIT_CARD"}]) {
    assert.equal((await observePilotPayment({ key, id, fetchImpl: async () => json(provider("RECEIVED",changed)) })).state, "review");
  }
  assert.equal((await observePilotPayment({ key, id, fetchImpl: async () => json({data:[]}) })).state, "awaiting-qr");
  assert.equal((await observePilotPayment({ key, id, fetchImpl: async () => json(provider("RECEIVED")) })).state, "confirmed");
});
test("simulação só confirma cobrança Pix pendente do próprio checkout, na API Sandbox", async () => {
  const calls=[];
  const states = [provider(), {}, provider("RECEIVED")];
  const result = await simulatePilotPayment({ key, id, fetchImpl: async (u,o) => {
    assert.equal(u.hostname, "api-sandbox.asaas.com");
    assert.equal(o.headers.access_token,key);
    calls.push([u.pathname,o.method]);
    return json(states.shift());
  }});
  assert.deepEqual(calls,[["/v3/payments","GET"],["/v3/sandbox/payment/pay_sample1/confirm","POST"],["/v3/payments","GET"]]);
  assert.equal(result.state,"confirmed");
});
test("retorno do checkout aponta para o painel, não aceita URL arbitrária", async () => {
  let sent;
  const options={apiKey:key,previewOrigin:origin,orderId:order,items:[{name:"A",unitCents:500,quantity:1},{name:"B",unitCents:400,quantity:1}],fetchImpl:async (_,o)=>{sent=JSON.parse(o.body);return json({id});}};
  await createSandboxPixCheckout({...options,callbackPath:pilotPath});
  assert.equal(new URL(sent.callback.successUrl).pathname,pilotPath);
  await assert.rejects(createSandboxPixCheckout({...options,callbackPath:"//asaas.com"}));
});
