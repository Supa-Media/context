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

/**
 * A `.wasm` import is a compiled `WebAssembly.Module`, as Wrangler's default `CompiledWasm` rule bundles one
 * (`src/search/grepEngine.js`).
 */
export async function load(url, context, next) {
  if (url.endsWith(".wasm")) {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const bytes = readFileSync(fileURLToPath(url)).toString("base64");
    return {
      format: "module",
      shortCircuit: true,
      source: `export default new WebAssembly.Module(Uint8Array.from(atob(${JSON.stringify(bytes)}), (c) => c.charCodeAt(0)));`,
    };
  }
  return next(url, context);
}
