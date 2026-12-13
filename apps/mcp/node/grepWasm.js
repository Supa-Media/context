/**
 * The grep engine's compiled module under Node (`package.json` `imports`, `#grep-wasm`, the `node` condition): Node
 * cannot import a `.wasm` file as Wrangler bundles one, so it is read and compiled here, outside `src/`, which runs on Workers and imports no Node built-in. A Worker takes the `workerd`
 * condition, the `.wasm` file itself, which Wrangler bundles as a compiled module (`src/search/grepWasmWorker.js`). Every Node runner
 * that loads the gateway (its tests, the desktop's, Tex's bench and replay) gets the engine with no loader hook.
 */
import { readFileSync } from "node:fs";

export default new WebAssembly.Module(readFileSync(new URL("../src/search/grep.wasm", import.meta.url)));
