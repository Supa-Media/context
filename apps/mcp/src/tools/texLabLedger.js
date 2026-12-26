/**
 * `tex_lab_ledger`: THE LAB READS A CHAT'S HISTORY THROUGH CONTEXT, READ ONLY.
 *
 * `tex_dev` runs in Tex's Worker, which holds none of the gateway's Durable Object bindings. `tex_ledger` reads only
 * the session's own store's ledger (the caller's own 1:1), so the chats the Lab page shows a developer beyond that, the
 * ones shared with developers and their group chats, were out of its reach. This action is that reach, and nothing
 * wider:
 *
 *   - Only Tex's own code reaches it (`callTexAction`, the Tex service's door over the `TexMcp` binding), never a
 *     model's tool call: it is not in the registry.
 *   - One op, `read`. No append, no keep, no wipe: nothing here changes a ledger.
 *   - The owner is `{ person }` or `{ chat }` exactly (`labLedgerOwner`), and the chat is that owner's own ledger name
 *     (`labLedgerChatOf`), so a call cannot read one owner's object under another's chat.
 *   - Before anything is opened, the control plane is asked on the session's own token whether the Lab page shows this
 *     developer that owner (`/gateway/tex/lab-reach`, `labWho.reaches`): their own 1:1, a group chat they are in, or a
 *     chat shared with developers. Every other answer, a failure included, is the same refusal. `said`, when Tex's
 *     Worker sends it, is the sharing yeses it keeps (the Tex/Context split, 2026-11-30), passed on for that check;
 *     `shares`, its live dev shares (signed off 2026-12-02), are passed on the same way and replace `said` there.
 *   - Without the door's control plane and env (in-process) it refuses.
 *   - A group chat's ledger is read as its people read it outside a turn (`sealedLedger.js`): nothing said while
 *     someone in the chat now was away, which is left out and only counted (`sealed`), and no plain hash of anyone's
 *     number. A developer in the chat reads no more of it here than any of its people can.
 *   - The prompt words a developer's turn kept are answered only until their date (`texStore/capturedPrompt.js`).
 */

import { LAB_LEDGER_OPS, TEX_LAB_LEDGER_ACTION, labLedgerChatOf, labLedgerOwner } from "../../../../packages/shared/src/texContract/labLedger.cjs";
import { ledgerFor } from "../texStore/wire.js";
import { datedCaptures } from "../texStore/capturedPrompt.js";
import { sealedLedger } from "../texStore/sealedLedger.js";
import { toolError } from "./results.js";

export { TEX_LAB_LEDGER_ACTION };

const REFUSED = "This chat's history is not one the Lab shows you.";
const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * One `tex_lab_ledger` call: `{ op: "read", owner, chat, options }` as `session`. `door` is what the `TexMcp`
 * binding hands over (`env`, `controlPlane`); `door.ledgerOf(owner)` is a test's seam for the owner's ledger.
 */
export async function texLabLedgerAction(args, session, door = {}) {
  const a = isObject(args) ? args : {};
  if (!LAB_LEDGER_OPS.includes(a.op)) return toolError(`${TEX_LAB_LEDGER_ACTION} only reads: pass op read.`);
  const owner = labLedgerOwner(a.owner);
  if (owner === null) return toolError("Pass owner as { person } or { chat }, as the Lab names a chat's history.");
  if (a.chat !== labLedgerChatOf(owner)) return toolError("Pass the owner's own chat.");
  if (a.options !== undefined && !isObject(a.options)) return toolError("Pass options as an object.");
  if (a.said !== undefined && !Array.isArray(a.said)) return toolError("Pass said as a list.");
  if (a.shares !== undefined && !Array.isArray(a.shares)) return toolError("Pass shares as a list.");
  const token = typeof session?.accessToken === "string" ? session.accessToken : null;
  const opener = typeof door.ledgerOf === "function" ? door.ledgerOf : door.env ? (o) => ledgerFor(door.env, o) : null;
  if (token === null || opener === null || typeof door.controlPlane?.texLabReach !== "function") return toolError(REFUSED);
  if ((await door.controlPlane.texLabReach(token, owner, a.said, a.shares)) !== true) return toolError(REFUSED);
  const ledger = sealedLedger(opener(owner), { captures: datedCaptures });
  if (ledger === null || typeof ledger?.read !== "function") return ok({ value: { entries: [] } });
  try {
    const value = await ledger.read(a.chat, a.options);
    return ok(value === undefined ? {} : { value });
  } catch (error) {
    const name = typeof error?.name === "string" ? error.name : "Error";
    const message = typeof error?.message === "string" ? error.message : String(error);
    return { isError: true, content: [{ type: "text", text: message }], structuredContent: { error: { name, message } } };
  }
}
