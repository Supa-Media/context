/**
 * CONTEXT TYPES A SAVED SECRET INTO THE BROWSER'S PAGE (`src/vault/agent/browserTyper.js`).
 *
 * Tex hands Context only a browser handle: where its browser is (the page's
 * origin), which browser it is and its box numbers. Context checks the handle
 * and posts the one `fill` step to the screenshot Worker itself, so the secret
 * never passes through Tex; the Worker checks the origin and the kind of box
 * again as it types. These checks drive `checkHandle` and `browserTyper`
 * against a fake browser and prove: nothing is filled before a page is open,
 * a secret goes only to its own origin, and the result names no value.
 */

import { browserTyper, checkHandle } from "../src/vault/agent/browserTyper.js";
import { bindingFor } from "./helpers/vaultVia.mjs";

/** A browser that records every call and serves one shop page. */
function fakeComputer({ url = "https://shop.example.com/" } = {}) {
  const calls = [];
  let at = url;
  return {
    calls,
    setUrl(next) {
      at = next;
    },
    async browse(session, steps) {
      calls.push({ session, steps });
      const ran = steps.map((step) =>
        step.do === "fill" && new URL(at).origin !== step.origin
          ? { do: "fill", ok: false, reason: "origin mismatch" }
          : { do: step.do, ok: true },
      );
      return { session: "sess-0001-fake", ran, page: { url: at, title: "Shop", text: "x", elements: [] } };
    },
  };
}

export async function runAgentBrowseChecks(check) {
  /* ---------------- the vault's fill step ---------------- */

  {
    const computer = fakeComputer();
    // The handle Tex sends: no page open yet, then the page's origin once one is.
    const typer = (origin) => browserTyper(bindingFor(computer), checkHandle({ provider: "cloudflare", origin, session: "sess-0001-fake" }).handle);
    const early = await typer(null).fillSecret({ ref: 2, value: "hunter2-secret", origin: "https://shop.example.com" });
    check("a secret is not filled before a page is open", early.ok === false && computer.calls.length === 0);
    check("the vault can see which origin the page is on", checkHandle({ provider: "cloudflare", origin: "https://shop.example.com", session: "sess-0001-fake" }).handle.origin === "https://shop.example.com");
    const filled = await typer("https://shop.example.com").fillSecret({ ref: 2, value: "hunter2-secret", origin: "https://shop.example.com" });
    check("a secret is filled on its own origin and the result names no value", filled.ok === true && !JSON.stringify(filled).includes("hunter2"));
    computer.setUrl("https://shop.example.com.evil.test/");
    const phished = await typer("https://shop.example.com").fillSecret({ ref: 2, value: "hunter2-secret", origin: "https://shop.example.com" });
    check("a lookalike origin gets no secret", phished.ok === false && phished.reason === "origin mismatch");
  }
}
