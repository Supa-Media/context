// The keyless build can use either deployment lane. Only the trusted deploy
// can supply the tenant-scoped service binding.
import standalone from "../../../emulators/src/worker.mjs";
export { Emulators } from "../../../emulators/src/worker.mjs";
import receiver from "../../../../infra/heavy-calls/src/index.js";
export default {
  // Proof only, never merged: the receiver, on this preview's own Worker.
  tail: receiver.tail,
  fetch(request, env) {
    return env.PREVIEW_EMULATOR ? env.PREVIEW_EMULATOR.fetch(request) : standalone.fetch(request, env);
  },
};
