/**
 * THE APP'S OWN GRANT ONLY READS THROUGH TEX'S DOOR (`docs/decisions/texting-assistant/tex-service.md`, "Try it").
 *
 * Tex's Worker runs two things on the Context app's own grant (`context_console`) with a model choosing the tool
 * calls: a try from the AI tab (`/agent/try`, `tryItDoor.js`) and a run in a note's comments (`/tex/note-run`,
 * `noteRunDoor.js`). A try only reads: it leaves no trace in the person's notes. A note run may write too, but only as
 * part of the turn Context opened for that very ask (`tools/noteRunTurn.js`; Dev2, 2026-12-30). In-process the
 * gateway held that itself (a read-only session, a dispatcher that passed only what it offered). Over the `TexMcp` binding the call's session is resolved here from the token, so here is where it
 * is held, never in Tex's code:
 *
 *   - a `tools/call` on a console grant is refused unless the tool it runs, after the six's translation, is a read
 *     (`registry.js` `toolIsWriting`: a definition marked `readOnlyHint`; an unknown name is a write);
 *   - by name, before it is routed, so a call addressed to another context (`context: "@context-lc"`), whose session is
 *     opened from the person's own membership there and not from this one, is refused all the same;
 *   - for every console grant, not only a try's: no flag Tex sends can lift it. The one call that passes names a turn
 *     Context itself opened for a person's ask in a note's comments (`noteRunMayWrite`), read from Context's own
 *     record and never from the call. Tex's own actions (`tex_ledger`, `tex_asks`, `tex_model`, ...) are not tool
 *     calls and keep their own checks.
 */

import { toolIsWriting } from "../tools/registry.js";
import { noteRunMayWrite } from "../tools/noteRunTurn.js";
import { toolError } from "../tools/results.js";
import { translateV2Params } from "../tools/v2/translate.js";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";

/** Whether `session`'s tool calls over the `TexMcp` binding may only read. */
export function readsOnlyOverTexMcp(session) {
  return session?.actorClientId === CONSOLE_CLIENT_ID;
}

/**
 * Whether a call's `_meta` says it is a Lab test chat's turn (`docs/decisions/texting-assistant/lab-sandbox.md`): since
 * test chats moved into Tex's Worker (2026-11-30), their turns reach Context over this door on the developer's own
 * grant, and Tex's Worker answers their writes in the test chat itself. The mark only narrows: any grant may send it,
 * and all it does is refuse that call's writes here, so a test turn whose own gate missed a write still changes nothing.
 */
export function testChatTurn(meta, session = null) {
  // A Lab test chat's group grant on staging (`stagingGroup.js` `stagingLabGroupCheckFailed`) is a test turn on every
  // call, whatever its `_meta` says.
  if (session?.stagingLabGroup === true) return true;
  return meta !== null && typeof meta === "object" && meta.testChat === true;
}

/**
 * Tex's actions a test chat's turn may still make, each with the ops it may ask (`null`: every op), all of them reads
 * of the person's records or the turn's own bookkeeping: the session its token stands for (`tex_session`), the turn's
 * name and the words its sharing judge reads (`tex_turn` `open`, kept by Context for the turn alone), a web search
 * (`tex_web`), whether the team sees a path, the tree's jobs and the tree itself, which a check-in run in a test chat
 * tells what changed from (`tex_notes`), the desk read (`tex_desk` `read`), and one note of Tex's setup (`tex_setup`
 * `read`), which every real turn reads: refused, a test turn ran on the built-in words with none of Tex's skills. A bot's engine lines are read
 * (`tex_bot` `settings`), and no run is ever signed in or ended.
 * The op is read from the field each action names it by.
 */
const TEST_CHAT_ACTIONS = Object.freeze(
  new Map([
    ["tex_web", null],
    ["tex_session", null],
    ["tex_turn", { field: "op", ops: new Set(["open"]) }],
    ["tex_notes", { field: "do", ops: new Set(["team_can_see", "tree_changed", "tree_entries", "tree_jobs"]) }],
    ["tex_desk", { field: "op", ops: new Set(["read"]) }],
    ["tex_setup", { field: "op", ops: new Set(["read"]) }],
    ["tex_bot", { field: "op", ops: new Set(["settings"]) }],
  ]),
);

/** The ops of `asks` that only read (`tools/asks.js`). */
const ASKS_READS = new Set(["list", "rules"]);

function testChatMayAct(params) {
  if (!TEST_CHAT_ACTIONS.has(params?.name)) return false;
  const only = TEST_CHAT_ACTIONS.get(params.name);
  return only === null || only.ops.has(params?.arguments?.[only.field]);
}

/**
 * The refusal for one of Tex's actions on a test chat's turn (`_meta.testChat`), or null. Tex's actions keep the
 * person's own records (ledger, asks, desk, notes), so a test turn may only make the reads listed above.
 */
export function texMcpTestChatActionRefusal(params, meta, session = null) {
  if (!testChatTurn(meta, session) || testChatMayAct(params)) return null;
  return toolError("Not run: a Lab test chat's turn keeps Tex's own records in the test chat, not through Context's door.");
}

/**
 * The refusal for a tool call `session` may not make over the binding, or null. `legacy` keeps the pre-v2 names, as
 * the call itself does (`callToolForSession`). `meta` is the call's (or its batch's) `_meta`: a test chat's turn only
 * reads, on any grant.
 */
export function texMcpWriteRefusal(params, store, session, { legacy = false, meta = null } = {}) {
  const testChat = testChatTurn(meta, session);
  if (!readsOnlyOverTexMcp(session) && !testChat) return null;
  const { error, params: call } = legacy ? { params } : translateV2Params(params, store);
  // A six call that does not translate names its own tool: `write` and `manage` are writes, `fetch` and `search` reads.
  const name = error ? params?.name : call?.name;
  if (typeof name === "string" && !toolIsWriting(name)) return null;
  // `asks` is a write by its name; its list and its rules only read, and a test chat sorts the person's real list
  // (SUPA-292). Its close, leave and teach stay refused here: the test chat keeps those itself.
  if (testChat && name === "asks" && ASKS_READS.has(call?.arguments?.op)) return null;
  if (testChat) return toolError("Not run: a Lab test chat's turn only reads through Context's door, and its writes are kept in the test chat.");
  return toolError("The Context app's own connection only reads through Tex's door, so this call is refused. Use a read, or make the change in the app.");
}

/**
 * `texMcpWriteRefusal`, with the one exception: a call that is part of a note run Context opened for this person's own
 * ask (`tools/noteRunTurn.js`). Asked only of a call that would be refused, so a read costs nothing more, and never of
 * a test chat's turn, which only reads on any grant.
 */
export async function texMcpWriteRefusalFor(params, store, session, { legacy = false, meta = null } = {}) {
  const refusal = texMcpWriteRefusal(params, store, session, { legacy, meta });
  if (refusal === null || testChatTurn(meta, session)) return refusal;
  return (await noteRunMayWrite(store, session, meta)) ? null : refusal;
}
