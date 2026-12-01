# Asaas: piloto de Pix (etapa 1)

A Hotmart, os botões públicos e as compras de produção não mudam. O adaptador só usa o endpoint de sandbox, aceita somente chaves com prefixo de sandbox e não cria compra nem concede acesso.

## Primeiro teste

1. Crie ou acesse uma conta separada no [Sandbox Asaas](https://docs.asaas.com/docs/sandbox).
2. Guarde uma chave **somente** de sandbox no ambiente local protegido ou nas variáveis de Preview do projeto de homologação. Nome: `ASAAS_SANDBOX_API_KEY`. Não compartilhe por chat, não use `NEXT_PUBLIC_` e não inclua no Git. Preserve o caractere inicial `$`.
3. Configure `ASAAS_SANDBOX_PREVIEW_ORIGIN` com a origem HTTPS de um ambiente de homologação. Não use o site público. O retorno do checkout não é confirmação.
4. Rode `node --test lib/asaas/sandbox-pix.test.mjs`. Com as variáveis configuradas, rode `node scripts/asaas-sandbox-checkout.mjs --criar-checkout-de-teste`. O script cria um checkout sandbox de R$ 9,00 com dois itens fictícios e retorna apenas a referência, o ID, o total e o estado pendente. Não use dados de alunos. Não usa nem movimenta dinheiro real.

## Antes de habilitar no site

- Conectar o carrinho ao catálogo do servidor e vincular o pedido à conta autenticada antes de chamar a Asaas. Preços, títulos e itens não podem vir do navegador como fonte de verdade. Persistir pedidos e itens no ambiente isolado, com referência interna e ID de checkout únicos.
- Registrar o webhook em homologação com um token independente. Persistir o ID do evento uma vez e, na mesma transação, conferir pedido, checkout e valor. Separar reembolso e cancelamento e impedir que eventos atrasados revertam um pagamento confirmado. Usar a confirmação da Asaas, nunca a URL de retorno, para liberar a compra.
- Testar com conta de aluno de teste: carrinho com dois itens, Pix pendente/confirmado, retorno direto sem pagamento, repetição do evento, pagamento expirado e estorno. Nenhuma etapa deve conceder acesso em produção durante a homologação.
- Depois da aprovação do piloto, oferecer a Asaas para um único avulso, com a Hotmart intacta. Expandir para outros produtos e cartão só depois da conciliação e suporte testados.

Referências: [Checkout para Pix](https://docs.asaas.com/docs/checkout-for-pix) e [eventos](https://docs.asaas.com/docs/checkout-events).
