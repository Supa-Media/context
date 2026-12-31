// Gateway + device relay in memory, for hosting. Only the control plane and the object's rows are fakes.
import { handleDeviceWorkspace } from "../src/http/deviceWorkspace.js";
import { deviceRelay } from "../src/workspaceStore/deviceRelay.js";

export function deviceWorld({ layoutWorkspace }) {
  const config = { contentHome: "bucket", content: [] };
  const store = {
    rows: { workspaceId: () => "ws_team", home: () => config.contentHome, list: () => ({ rows: config.content }) },
    members: { home: () => "convex" },
  };
  const relay = deviceRelay({ getWebSockets: () => [] }, store);
  const env = { WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => relay.fetch(request) }) } };
  const request = async (operation, { grant = {}, body = {} } = {}) => {
    const controlPlane = { layoutWorkspace, resolveSession: async () => ({
      grantId: "grant_mac", clientId: "context_console", actorUserId: "reader", defaultWorkspaceId: "ws_team",
      scopes: ["context:read", "context:write"],
      workspaces: [{ workspaceId: "ws_team", slug: "team", role: "editor", kind: "shared", grantedNames: [] }],
      expiresAt: Date.now() + 3600000, ...grant,
    }) };
    const origin = "https://gateway.test";
    const path = "/device-workspace/" + operation;
    const asked = new Request(origin + path, {
      method: "POST", headers: { Authorization: "Bearer cat_mac_" + "0".repeat(32) }, body: JSON.stringify({ workspaceId: "ws_team", ...body }),
    });
    return await handleDeviceWorkspace(asked, env, { path, slug: null, origin }, { controlPlane });
  };
  return { request, config };
}
