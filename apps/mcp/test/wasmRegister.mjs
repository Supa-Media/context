// `node --import <path>/apps/mcp/test/wasmRegister.mjs`: registers `wasmHook.mjs` (see its header).
import { registerHooks } from "node:module";
import { load } from "./wasmHook.mjs";

registerHooks({ load });
