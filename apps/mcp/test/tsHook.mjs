/**
 * Lets a gateway `node --test` file import TypeScript the way a bundler does: Node 22 runs it with
 * `--experimental-transform-types` (`run.mjs`), and this hook fills in what a bundler does and Node does not: a
 * relative import with no extension is the `.ts` file beside it. Tex's Worker code, which needed this and a
 * `cloudflare:workers` stand-in, now lives in Supa-Media/tex with its own tests.
 */
export async function resolve(specifier, context, next) {
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[cm]?[jt]s$|\.json$/.test(specifier)) {
    try {
      return await next(`${specifier}.ts`, context);
    } catch {
      // Not a TypeScript file: resolved as written below.
    }
  }
  return next(specifier, context);
}

// A `.wasm` import is a compiled `WebAssembly.Module`, as Wrangler bundles one (`wasmHook.mjs`).
export { load } from "./wasmHook.mjs";
