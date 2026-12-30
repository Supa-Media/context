// `node --import ./test/tsRegister.mjs`: registers `tsHook.mjs` (see its header).
// `registerHooks` runs the hook in this thread. `register` started a second thread for it in every test process, about a
// fifth of the gateway suite's processor time (measured 2026-12-26).
import { registerHooks } from "node:module";
import { resolve, load } from "./tsHook.mjs";

registerHooks({ resolve, load });
