/**
 * `tex_dev`: developing on Tex from any MCP session, forwarded whole to Tex's Worker.
 *
 * Since the clean split of Tex from Context (2026-11-29), the Lab, its drafts, test chats, sets and bench are Tex's,
 * served by Tex's Worker (`context-agent`). The gateway keeps only the door: the tool is offered to a person who owns
 * or edits `@context-lc` (`editsPinnedContext`, `http/routing.js`) and never to Tex, and each call goes to Tex's
 * Worker over the gateway's `TEXTING` service binding as `texDev({ grantToken, action, args })`, carrying this
 * connection's own grant token. Tex's Worker asks the control plane again with that token on every call, and every
 * read it makes comes back through Context's door on it, so nothing here widens what the connection can reach.
 *
 * `args.on: "staging"` sends the call to staging Tex instead, over `TEXTING_STAGING`, with `on` taken off (Dev,
 * 2026-12-13: an agent tests Tex on staging with tex_dev, without anyone texting). Staging Tex runs on this production
 * Context, so the same grant token is good there, and it asks the control plane again on every call as production's
 * does. Only production binds `TEXTING_STAGING`; elsewhere the call goes to `TEXTING` as it came, and Tex answers it.
 */

import { toolError } from "../tools/results.js";

export const TEX_DEV_WHO = "tex_dev is for people who edit @context-lc's AI setup.";
export const TEX_DEV_UNREACHABLE = "Tex's Worker could not be reached just now, so tex_dev cannot answer. Try again in a minute.";

const isToolResult = (value) => value !== null && typeof value === "object" && Array.isArray(value.content);

/** The Tex a call goes to, and its args as sent: staging's, `on` taken off, when production names it. */
function whereTo(env, args) {
  const staging = env?.TEXTING_STAGING;
  if (typeof args.on === "string" && args.on.trim().toLowerCase() === "staging" && typeof staging?.texDev === "function") {
    const { on: _on, ...rest } = args;
    return { worker: staging, sent: rest };
  }
  return { worker: env?.TEXTING, sent: args };
}

/** The connection's `texDev(action, args)`: Tex's Worker's answer, or a tool error when it cannot be reached. */
export function createTexDevForward({ env, session }) {
  return async function texDev(action, args = {}) {
    const { worker, sent } = whereTo(env, args ?? {});
    if (typeof worker?.texDev !== "function") return toolError(TEX_DEV_UNREACHABLE);
    let answer = null;
    try {
      answer = await worker.texDev({ grantToken: session.accessToken, action: typeof action === "string" ? action : "", args: sent });
    } catch {
      return toolError(TEX_DEV_UNREACHABLE);
    }
    return isToolResult(answer) ? answer : toolError(TEX_DEV_UNREACHABLE);
  };
}

/** The dispatch case: the connection's `texDev`, or the refusal for anyone it was not given to. */
export function toolTexDev(store, args) {
  if (typeof store?.texDev !== "function") return toolError(TEX_DEV_WHO);
  return store.texDev(args?.action, args?.args ?? {});
}
