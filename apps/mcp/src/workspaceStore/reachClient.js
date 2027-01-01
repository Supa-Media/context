/** A person's own object (`workspace:<personalWorkspaceId>`), told of a member change (`serveMembers.js` `flushReach`). */

import { TexObjectRefused } from "../texStore/objects.js";
import { callTexStore } from "../texStore/wire.js";
import { workspaceStub } from "./api.js";

export const reachClient = (env) => (personalWorkspaceId) => {
  const stub = workspaceStub(env, personalWorkspaceId);
  if (stub === null) return null;
  return {
    call: async (op, body) => {
      try {
        return await (await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify(body)))).json();
      } catch (error) {
        // A 422 is a write the person object will never keep: sending it again would be refused again.
        if (error instanceof TexObjectRefused) error.refused = true;
        throw error;
      }
    },
  };
};
