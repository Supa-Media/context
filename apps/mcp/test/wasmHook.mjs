/**
 * A `.wasm` import is a compiled `WebAssembly.Module`, as Wrangler's default `CompiledWasm` rule bundles one
 * (`src/search/grepEngine.js`). The gateway's tests take it through `tsHook.mjs`; a package whose tests load gateway
 * code without that hook (the desktop's) takes it alone with `node --import <path>/apps/mcp/test/wasmRegister.mjs`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function load(url, context, next) {
  if (!url.endsWith(".wasm")) return next(url, context);
  const bytes = readFileSync(fileURLToPath(url)).toString("base64");
  return {
    format: "module",
    shortCircuit: true,
    source: `export default new WebAssembly.Module(Uint8Array.from(atob(${JSON.stringify(bytes)}), (c) => c.charCodeAt(0)));`,
  };
}
