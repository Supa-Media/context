// `node --import <path>/apps/mcp/test/wasmRegister.mjs`: registers `wasmHook.mjs` (see its header).
import { register } from "node:module";

register("./wasmHook.mjs", import.meta.url);
