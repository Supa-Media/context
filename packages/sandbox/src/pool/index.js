// Only preview-build bundles this entry. On isolated previews use the native
// namespaces. On pooled previews also adapt locally hosted object constructors.
import * as gateway from "../../../../apps/mcp/src/index.js";
import { scopedEnv, wrap } from "./adapter.mjs";
const local = (Base) => class extends Base {
  constructor(state, env) {
    super(state, env.PREVIEW_POOL ? scopedEnv(env) : env);
  }
};
export default wrap(gateway.default);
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
