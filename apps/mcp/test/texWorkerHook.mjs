/**
 * Loads Tex's code a second time, as Tex's own Worker holds it: with no gateway connected (`texContract/contextGateway.cjs`).
 *
 * A gateway test runs Tex's code in the gateway's own isolate, where the gateway connected its dispatcher at start-up, so
 * a call Tex makes on a store without the `CONTEXT_MCP` binding is quietly answered in-process. In Tex's Worker the same
 * call throws, or is dropped where its caller never throws: a turn there that only passes here because the gateway
 * answered for it is the bug this hides. An import of a module under `packages/` with `?tex-worker` on its specifier
 * (`texWorkerTurn.mjs`) loads that module, and every module it imports from `packages/`, as a copy of its own, and hands
 * that copy an unconnected `contextGateway.cjs`. Everything else (the gateway, the shared CommonJS readings) is the one
 * the test already loaded.
 */

import { readFile } from "node:fs/promises";

const TAG = "tex-worker";
const ASKED = /\?tex-worker=?$/;
const PACKAGES = new URL("../../../packages/", import.meta.url).href;
const GATEWAY_SEAM = /\/packages\/shared\/src\/texContract\/contextGateway\.cjs$/;

const tagged = (url) => {
  try {
    return new URL(url).searchParams.has(TAG);
  } catch {
    return false;
  }
};

export async function resolve(specifier, context, next) {
  // Asked for by name, or imported by a module that is the Worker's copy.
  const asked = ASKED.test(specifier);
  const resolved = await next(asked ? specifier.replace(ASKED, "") : specifier, context);
  if (!(asked || tagged(context.parentURL ?? "")) || !resolved.url.startsWith(PACKAGES)) return resolved;
  const url = new URL(resolved.url);
  const seam = GATEWAY_SEAM.test(url.pathname);
  // A CommonJS file is shared, as the Worker's bundle shares its readings, except the gateway seam: the Worker's own copy.
  if (/\.cjs$/.test(url.pathname) && !seam) return resolved;
  url.searchParams.set(TAG, "");
  return { ...resolved, url: url.href, ...(seam ? { format: "module" } : {}) };
}

export async function load(url, context, next) {
  if (!tagged(url) || !GATEWAY_SEAM.test(new URL(url).pathname)) return next(url, context);
  // The seam as a module of its own: the same source, its own `connected`, never connected here.
  const source = await readFile(new URL(new URL(url).pathname, "file://"), "utf8");
  const wrapped = `const seam = (() => { const module = { exports: {} };\n${source}\nreturn module.exports; })();\nexport const { CONTEXT_GATEWAY_PARTS, connectContextGateway, contextGateway, gatewayConnected } = seam;\nexport default seam;\n`;
  return { format: "module", source: wrapped, shortCircuit: true };
}
