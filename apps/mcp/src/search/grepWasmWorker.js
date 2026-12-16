/**
 * The grep engine's compiled module in a Worker (`package.json` `imports`, `#grep-wasm`, the `workerd` condition):
 * Wrangler bundles a `.wasm` import as a compiled `WebAssembly.Module`. Node takes `grepWasm.js` instead.
 */
export { default } from "./grep.wasm";
