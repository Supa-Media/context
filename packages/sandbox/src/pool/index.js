// Only preview-build bundles this entry. On isolated previews use the native
// namespaces. On pooled previews also adapt locally hosted object constructors.
import * as gateway from "../../../../apps/mcp/src/index.js";
import { scopedEnv, wrap } from "./adapter.mjs";
const local = (Base) => class extends Base {
  constructor(state, env) {
    super(state, env.PREVIEW_POOL ? scopedEnv(env) : env);
  }
};
import { handleRelay, RELAY_PATH } from "./presence-auth.mjs";
import { authorizeLiveRelay } from "../../../../apps/mcp/src/live/relayAuthorization.js";
const preview = wrap(gateway.default);
export default {
  ...preview,
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname === RELAY_PATH) {
      return handleRelay(request, env.PREVIEW_POOL ? scopedEnv(env) : env, authorizeLiveRelay);
    }
    return preview.fetch(request, env, ctx);
  },
};
export const TexTexts = wrap(gateway.TexTexts);
export const TexMcp = wrap(gateway.TexMcp);
export const TexTextsStaging = wrap(gateway.TexTextsStaging);
export const TexMcpStaging = wrap(gateway.TexMcpStaging);
export const GatewayStaging = wrap(gateway.GatewayStaging);
export const BotRunnerGate = wrap(gateway.BotRunnerGate);
export const PresenceRoom = local(gateway.PresenceRoom);
export const WorkspaceStore = local(gateway.WorkspaceStore);
export const SearchBench = local(gateway.SearchBench);
export const DataSync = local(gateway.DataSync);
export const TexStore = local(gateway.TexStore);
export { LiveTicket, SearchQualityKey, GmailPushMailbox, SearchTestSet, CreditRest } from "../../../../apps/mcp/src/index.js";
