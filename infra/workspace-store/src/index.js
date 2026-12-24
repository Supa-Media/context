/**
 * The workspace objects' own Worker (SUPA-242 piece 5, projects/deploy-without-downtime).
 *
 * Every deploy of a Worker restarts the Durable Objects it holds, and the gateway deploys several times a day, so
 * each gateway deploy used to restart every workspace object (Dec 16: 168 "Durable Object reset" errors in one
 * deploy). This Worker holds only `WorkspaceStore`, the same class the gateway used to hold, and is deployed only
 * when its bundle, config or secrets change (scripts/workspace-store-worker.mjs), so a gateway deploy that does
 * not touch the object's code leaves the objects running.
 *
 * Its config is generated from the gateway's (apps/mcp/wrangler.toml), never written by hand, so the object sees
 * the same bindings and flags it saw inside the gateway. The gateway reaches it by `script_name`.
 *
 * No public URL and no routes: only the gateway's `WORKSPACE_STORE` binding reaches the objects.
 */

export { WorkspaceStore } from "../../../apps/mcp/src/workspaceStore.js";

export default {
  fetch() {
    return new Response("Not found", { status: 404 });
  },
};
