/**
 * THE APP'S OWN GRANT ONLY READS THROUGH TEX'S DOOR (`docs/decisions/texting-assistant/tex-service.md`, "Try it").
 *
 * Tex's Worker runs two things on the Context app's own grant (`context_console`) with a model choosing the tool
 * calls: a try from the AI tab (`/agent/try`, `tryItDoor.js`) and a run in a note's comments (`/tex/note-run`,
 * `noteRunDoor.js`). Both only read: a try leaves no trace in the person's notes, and a note run answers in the note's
 * run log, never in a note. In-process the gateway held that itself (a read-only session, a dispatcher that passed only
 * what it offered). Over the `TexMcp` binding the call's session is resolved here from the token, so here is where it
 * is held, never in Tex's code:
 *
 *   - a `tools/call` on a console grant is refused unless the tool it runs, after the six's translation, is a read
 *     (`registry.js` `toolIsWriting`: a definition marked `readOnlyHint`; an unknown name is a write);
 *   - by name, before it is routed, so a call addressed to another context (`context: "@context-lc"`), whose session is
 *     opened from the person's own membership there and not from this one, is refused all the same;
 *   - for every console grant, not only a try's: no flag Tex sends can lift it, and nothing Tex's Worker runs on the
 *     app's grant writes through a tool. Tex's own actions (`tex_ledger`, `tex_asks`, `tex_model`, ...) are not tool
 *     calls and keep their own checks.
 */

import { toolIsWriting } from "../tools/registry.js";
import { toolError } from "../tools/results.js";
import { translateV2Params } from "../tools/v2/translate.js";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";

/** Whether `session`'s tool calls over the `TexMcp` binding may only read. */
export function readsOnlyOverTexMcp(session) {
  return session?.actorClientId === CONSOLE_CLIENT_ID;
}

/**
 * The refusal for a tool call `session` may not make over the binding, or null. `legacy` keeps the pre-v2 names, as
 * the call itself does (`callToolForSession`).
 */
export function texMcpWriteRefusal(params, store, session, { legacy = false } = {}) {
  if (!readsOnlyOverTexMcp(session)) return null;
  const { error, params: call } = legacy ? { params } : translateV2Params(params, store);
  // A six call that does not translate names its own tool: `write` and `manage` are writes, `fetch` and `search` reads.
  const name = error ? params?.name : call?.name;
  if (typeof name === "string" && !toolIsWriting(name)) return null;
  return toolError("The Context app's own connection only reads through Tex's door, so this call is refused. Use a read, or make the change in the app.");
}
