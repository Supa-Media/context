/**
 * A Tex turn's `vault_type` calls, answered by Context in-process
 * (`src/tools/vaultType.js`) and typed into a test's fake browser: the fake
 * stands in for the screenshot Worker Context posts its one fill step to.
 */

import { toolVaultType } from "../../src/tools/vaultType.js";

/** The screenshot Worker's binding, played by a fake computer's `browse`. */
export function bindingFor(computer) {
  return {
    async fetch(_url, init) {
      const body = JSON.parse(init.body);
      try {
        const result = await computer.browse(body.session ?? null, body.steps, {});
        return new Response(JSON.stringify(result), { status: 200, headers: { "content-type": "application/json" } });
      } catch (error) {
        if (error?.busy === true) return new Response(JSON.stringify({ busy: true }), { status: 409 });
        throw error;
      }
    },
  };
}

/**
 * The `(name, args)` dispatcher a turn hands `webSession` as `vault`. The
 * store's actor is a texting grant unless the test says otherwise.
 */
export function vaultVia(store, computer = null) {
  if (store?.actor && store.actor.clientId === undefined) store.actor.clientId = "context_texts";
  const binding = computer === null ? null : bindingFor(computer);
  return async (name, args) =>
    name === "vault_type" ? toolVaultType(store, args, { binding }) : { content: [{ type: "text", text: `unknown tool: ${name}` }], isError: true };
}
