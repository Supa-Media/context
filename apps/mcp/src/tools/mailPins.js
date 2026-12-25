/**
 * `manage mail_pins` (SUPA-292): `{ op: "list" }`, `{ op: "pin" | "unpin", chat }`, the chats a person pinned to the top of
 * Agent Mail, for whatever they connect. The workspace object keeps and judges them (`workspaceStore/mailRows/pins.js`);
 * each note an answer drew on is judged again here by the rules this session reads, as `asks.js` does. Whose pins they
 * are is the session's account, never an argument.
 */

import { readerOf } from "../mail/rowsRead.js";
import { canSee } from "../privacy/engine.js";
import { objectReader } from "../store/objectLookup.js";
import { mailRowsOn } from "../workspaceStore/mailRows/switch.js";
import { toolError, toolText } from "./results.js";

const BUSY = "The workspace could not answer just now. List the pins before trying again.";
const SAY = {
  invalid: "list takes nothing else; pin and unpin take chat.",
  not_found: 'No chat like that here: pass a position ("pos-4"), a person\'s @handle, a bot\'s mail name, or a mail note\'s path.',
  full: "They have 100 pinned and in sections already: take one out first, with unpin.",
};

/** A pinned chat as an agent reads it: what to pass back, its name, and whether it waits on them. */
const said = (row) => ({ chat: row.chat, ...(row.filed === undefined ? {} : { section: row.filed }), name: row.title ?? row.with.map((side) => side.name).join(", "), ...(row.with.length === 1 && row.with[0].seat ? { position: row.with[0].seat } : {}), note: row.note, waiting_on_you: row.waiting_on_you > 0, unread: row.unread_count });

export async function toolMailPins(store, scope, rules, overrides, args) {
  if (!mailRowsOn(store?.env)) return toolError("Agent Mail's pins are off in this workspace.");
  if (store?.actor?.groupChat === true) return toolError("A group chat has no pinned chats of its own.");
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || reader.judged.audience !== "member" || reader.judged.setupRead) return toolError("This connection can't pin chats here.");
  const { handles } = readerOf(store.actor, reader.workspaceId);
  const answer = await reader.client.mailRows.pin({ op: args.op, ...(args.chat === undefined ? {} : { chat: args.chat }), handles, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return toolError(BUSY);
  if (answer.ok !== true) return toolError(SAY[answer.error] ?? BUSY);
  for (const path of Object.values(answer.notes ?? {})) if (typeof path !== "string" || !canSee(path, scope, rules, overrides, store.objectReading?.names)) return toolError(BUSY);
  return toolText(JSON.stringify({ pinned: answer.pinned.map(said) }));
}
