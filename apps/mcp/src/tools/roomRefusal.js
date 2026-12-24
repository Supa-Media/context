/**
 * WHAT A GROUP CHAT IS TOLD WHEN RULE A SAYS NO (flag `tex.group-rule-a`; `docs/decisions/texting-assistant/group-rule-a.md`;
 * the interface Tex's leg reads, `groupRoomFact.js`).
 *
 * A session reading as a room (`session.js` `roomReading`, `session.room`) is refused in two ways, and only those:
 *
 *  - `view_only`: a change the asker's own role there cannot make (a `member`, or anyone in their own personal
 *    workspace). The text says "You can view it but not edit it", never "unauthorized" or "permission denied": it is
 *    what Tex tells the person.
 *  - `askerCanOpen`: a read the room cannot open answers exactly as a missing note does, and nothing else is changed.
 *    When the asker alone could open it (their own tier and names, the note there), the refusal carries
 *    `askerCanOpen: true` so Tex may offer to do it 1:1, never naming the note, its owners or its tier. It opens
 *    nothing: the call stays refused, and the flag is computed only for the asker, who could read the note anyway.
 *
 * A session with no room (rule A off, a 1:1, any other client) is never touched here.
 */

import { canSee } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { normalizePath } from "../notes/paths.js";
import { probeWithLegacyFallback } from "../notes/storage.js";
import { toolError } from "./results.js";

/** The refusal code Tex reads. */
export const VIEW_ONLY = "view_only";
/** What Tex says for it (Tex leg, `group-true-reason`). */
export const VIEW_ONLY_TEXT = "You can view it but not edit it";

/** The `view_only` refusal, or null when `target` is not a room or its asker may write there. */
export function viewOnlyRefusal(target) {
  const room = target?.room;
  if (room === null || room === undefined || room.askerCanEdit === true) return null;
  return { ...toolError(`${VIEW_ONLY}: ${VIEW_ONLY_TEXT} here.`), refusal: VIEW_ONLY };
}

/** Whether `result` is the "not found" every hidden or missing note answers with. */
function notFound(result) {
  if (result?.isError !== true) return false;
  const text = (result.content || []).map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n");
  return /^not found\b/i.test(text.trim());
}

/**
 * `result` with `askerCanOpen: true` when the room could not open `args.path` and the asker alone could, else `result`
 * unchanged. Only a "not found" on a room session is looked at.
 */
export async function withAskerCanOpen(result, args, { target, targetStore }) {
  const asker = target?.room?.asker;
  if (asker === null || asker === undefined || !notFound(result)) return result;
  const path = typeof args?.path === "string" ? normalizePath(args.path) : null;
  if (!path) return result;
  const privacy = await loadPrivacyState(targetStore);
  if (privacy.error !== undefined) return result;
  // The room already could not open it; a path the room can open was a real miss.
  if (canSee(path, target.scope, privacy.rules, privacy.overrides, target.grantedGroups)) return result;
  if (!canSee(path, asker.scope, privacy.rules, privacy.overrides, asker.grantedGroups)) return result;
  if (!(await probeWithLegacyFallback(targetStore, path))) return result;
  const content = [...(result.content || []), { type: "text", text: "askerCanOpen: true (the asker alone can open this; offer it 1:1 without naming it)" }];
  return { ...result, content, askerCanOpen: true };
}
