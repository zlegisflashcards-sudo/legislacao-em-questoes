import { randomUUID } from "node:crypto";
import { createSandboxPixCheckout } from "../lib/asaas/sandbox-pix.mjs";

if (process.argv[2] !== "--criar-checkout-de-teste") {
  console.error("Este script só cria checkout no Sandbox. Para executar, passe --criar-checkout-de-teste.");
  process.exitCode = 2;
} else {
  try {
    const orderId = randomUUID();
    const checkout = await createSandboxPixCheckout({
      apiKey: process.env.ASAAS_SANDBOX_API_KEY,
      previewOrigin: process.env.ASAAS_SANDBOX_PREVIEW_ORIGIN,
      orderId,
      items: [
        { name: "LegisFlashcards: item teste A", quantity: 1, unitCents: 500 },
        { name: "LegisFlashcards: item teste B", quantity: 1, unitCents: 400 },
      ],
    });
    console.log(JSON.stringify({ environment: "sandbox", orderId, ...checkout }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Falha no piloto.");
    process.exitCode = 1;
  }
}
