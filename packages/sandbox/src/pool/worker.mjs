// The keyless build can use either deployment lane. Only the trusted deploy
// can supply the tenant-scoped service binding.
import standalone from "../../../emulators/src/worker.mjs";
import { previewStillResponse } from "../previewStill.mjs";
export { Emulators } from "../../../emulators/src/worker.mjs";
export default {
  fetch(request, env) {
    // The scripts-off HTML block's page, on an address apart from the app's.
    const still = previewStillResponse(request);
    if (still !== null) return still;
    return env.PREVIEW_EMULATOR ? env.PREVIEW_EMULATOR.fetch(request) : standalone.fetch(request, env);
  },
};
