// Only preview-build bundles this entry. On isolated previews use the native
// namespaces. On pooled previews also adapt locally hosted object constructors.
// Where the trusted deploy bound the preview's own classes to one
// (PREVIEW_OBJECTS, objects.mjs), each of their bindings reaches its own kind.
import * as gateway from "../../../../apps/mcp/src/index.js";
import { pooledEnv, wrap as wrapWith } from "./adapter.mjs";
import { OBJECTS_VERSIONS, objectsEnv, previewObjectsClass } from "./objects.mjs";
const previewEnv = (env) => objectsEnv(pooledEnv(env));
const wrap = (worker) => wrapWith(worker, previewEnv);
const local = (Base) => class extends Base {
  constructor(state, env) {
    super(state, previewEnv(env));
  }
};
import { handleRelay, RELAY_PATH } from "./presence-auth.mjs";
import { authorizeLiveRelay } from "../../../../apps/mcp/src/live/relayAuthorization.js";
const preview = wrap(gateway.default);
export default {
  ...preview,
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname === RELAY_PATH) {
      return handleRelay(request, previewEnv(env), authorizeLiveRelay);
    }
    return preview.fetch(request, env, ctx);
  },
};
export const TexTexts = wrap(gateway.TexTexts);
export const TexMcp = wrap(gateway.TexMcp);
export const TexTextsStaging = wrap(gateway.TexTextsStaging);
export const TexMcpStaging = wrap(gateway.TexMcpStaging);
export const GatewayStaging = wrap(gateway.GatewayStaging);
// The workspace object finds this one on its own Worker's exports: without the line, no message reaches a bot on Tex.
export const TexBotGate = wrap(gateway.TexBotGate);
export const BotRunnerGate = wrap(gateway.BotRunnerGate);
export const PresenceRoom = local(gateway.PresenceRoom);
export const WorkspaceStore = local(gateway.WorkspaceStore);
export const SearchBench = local(gateway.SearchBench);
export const DataSync = local(gateway.DataSync);
export const TexStore = local(gateway.TexStore);
export const BotStore = local(gateway.BotStore);
export const SearchStore = local(gateway.SearchStore);
export const UsageBatch = local(gateway.UsageBatch);
// The one class a new preview binds instead of every class here. A preview made before keeps what it was made
// with (the four in PreviewObjects, or a class each): the same bundle serves all three, and which one runs is the
// trusted deploy's config, never this file.
// A layout's kind the gateway does not export stops the bundle at load.
const classesOf = (version) => Object.fromEntries(Object.values(OBJECTS_VERSIONS[version].kinds).map((kind) => [kind, gateway[kind]]));
export const PreviewObjects = previewObjectsClass(classesOf("v1"), previewEnv);
export const PreviewAllObjects = previewObjectsClass(classesOf("v2"), previewEnv);
// These five run here only on a preview made with a class each and off the shared host. They get the same env as
// everything else, so one that reaches a workspace's object does so by its kind.
export const LiveTicket = local(gateway.LiveTicket);
export const SearchQualityKey = local(gateway.SearchQualityKey);
export const GmailPushMailbox = local(gateway.GmailPushMailbox);
export const SearchTestSet = local(gateway.SearchTestSet);
export const CreditRest = local(gateway.CreditRest);
