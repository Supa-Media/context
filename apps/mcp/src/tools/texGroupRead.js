/**
 * `tex_group_read`: A PERSON'S OWN 1:1 TEX READS A GROUP CHAT THEY ARE IN, READ ONLY.
 *
 * A person's 1:1 Tex may read the group chats they are in (the owner, 2026-11-17;
 * `docs/decisions/texting-assistant/tex-service.md`). Tex's own Worker holds none of the gateway's Durable Object
 * bindings and `tex_ledger` answers the session's own store alone, so there the chats were listed and none could be
 * opened. This is that read, and nothing wider:
 *
 *   - Only Tex's own code reaches it (`callTexAction`, the Tex service's door), never a model's tool call: it is not in
 *     the registry.
 *   - Only the 1:1 texting grant's. A group chat's, a routine's, a check-in's, a bot's and any other client's are refused.
 *   - Two ops, `read` and `members`. Nothing here changes a ledger.
 *   - On every call, before anything is opened, the control plane is asked on the session's own token which group chats
 *     its person is in (`texterGroups`, `lib/texIdentity/groups.ts`). A chat not on that list, an unknown one and a
 *     failed ask are the same refusal, so an answer never says whether a chat exists.
 *   - The chat is read as its people read it outside a turn (`sealedLedger.js`): nothing said while someone in it now
 *     was away, and no plain hash of anyone's number.
 *   - Only what was said, each day's summary and the names given to guests (`FIELDS`), each entry by its named fields
 *     alone: never a tool call or what it returned, Tex's thinking, a step, a number, or a draft that was held back and
 *     never reached the chat, whatever kinds the call asks for. A field added to the ledger later stays out until named.
 *     An edit and a take-back keep their marks, so neither reads as an ordinary text; the older words they quote stay out.
 *   - `members` answers one member's own times in the chat (`member`, their id in its members log) and what was released
 *     to them, never anyone else's and no word of the chat: Tex's code reads a chat by it, and shows it to no model and
 *     writes it to no log. It always says which of three it found: no log, a whole one, or one it couldn't read.
 */

import { TEXTS_CLIENT_ID } from "../machines/reach.js";
import { MEMBERS_SNAPSHOT_READ, membersSnapshot } from "../../../../packages/shared/src/texContract/membersSeal.cjs";
import { sealedLedger } from "../texStore/sealedLedger.js";
import { ledgerFor } from "../texStore/wire.js";
import { toolError } from "./results.js";

export const TEX_GROUP_READ_ACTION = "tex_group_read";

/** The kinds of ledger entry this answers, and the fields of each. */
const FIELDS = Object.freeze({
  text: Object.freeze(["v", "id", "eid", "at", "seq", "kind", "event", "turn", "text", "cut", "replyTo", "edited", "unsent", "delivered"]),
  day: Object.freeze(["v", "id", "at", "seq", "kind", "day", "text"]),
  name: Object.freeze(["v", "id", "at", "seq", "kind", "guest", "name"]),
});
export const KINDS = Object.freeze(Object.keys(FIELDS));
/** The options a call may pass on; `kinds` is narrowed to `KINDS`, and anything else is dropped. */
const NUMBERS = Object.freeze(["after", "before", "since", "until", "limit"]);

const GROUP_KEY = /^[0-9a-f]{64}$/;
const REFUSED = "That group chat can't be opened from here.";
const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The call's options as this reads by them: the known numbers, and never a kind outside `KINDS`. */
function readOptions(options) {
  const out = {};
  for (const name of NUMBERS) if (Number.isSafeInteger(options?.[name])) out[name] = options[name];
  out.kinds = Array.isArray(options?.kinds) ? KINDS.filter((kind) => options.kinds.includes(kind)) : [...KINDS];
  return out;
}

/** `entry` by its named fields, a text's sender by kind and name; null for a kind not answered and a text never sent. */
function shown(entry) {
  const fields = KINDS.includes(entry?.kind) ? FIELDS[entry.kind] : null;
  if (fields === null || (entry.kind === "text" && entry.delivered === false)) return null;
  const out = Object.fromEntries(fields.filter((name) => entry[name] !== undefined).map((name) => [name, entry[name]]));
  if (entry.kind === "text" && isObject(entry.from)) {
    out.from = { kind: entry.from.kind, ...(typeof entry.from.name === "string" ? { name: entry.from.name } : {}) };
  }
  return out;
}

/**
 * `member`'s own times by the chat's members log: `{ log: "none" }`, `{ log: "unreadable" }`, or `{ log: "whole", started,
 * stays, releases }`, `stays` null when the log doesn't have them. A log with no whole, readable snapshot is unreadable.
 */
function ownTimes(answer, member) {
  if (!Array.isArray(answer?.entries)) return { log: "unreadable" };
  const snapshot = membersSnapshot(answer.entries);
  if (snapshot === null) return { log: "none" };
  if (snapshot.broken) return { log: "unreadable" };
  const releases = snapshot.releases.filter((release) => release.to === member).map(({ spans, stopped }) => ({ spans, stopped }));
  return { log: "whole", started: snapshot.started, stays: snapshot.members.get(member) ?? null, releases };
}

/**
 * One `tex_group_read` call: `{ op: "read", group, options }` or `{ op: "members", group, member }` as
 * `session`. `door` is what the `TexMcp` binding hands over (`env`, `controlPlane`); `door.ledgerOf(owner)` is a test's seam for the chat's ledger.
 */
export async function texGroupReadAction(args, session, door = {}) {
  const a = isObject(args) ? args : {};
  if (session?.actorClientId !== TEXTS_CLIENT_ID) return toolError(`${TEX_GROUP_READ_ACTION} answers a person's own chat with Tex only.`);
  if (a.op !== "read" && a.op !== "members") return toolError(`${TEX_GROUP_READ_ACTION} only reads: pass op read or members.`);
  if (a.options !== undefined && !isObject(a.options)) return toolError("Pass options as an object.");
  if (typeof a.group !== "string" || !GROUP_KEY.test(a.group)) return toolError(REFUSED);
  const token = typeof session.accessToken === "string" && session.accessToken !== "" ? session.accessToken : null;
  const opener = typeof door.ledgerOf === "function" ? door.ledgerOf : door.env ? (owner) => ledgerFor(door.env, owner) : null;
  if (token === null || opener === null || typeof door.controlPlane?.texterGroups !== "function") return toolError(REFUSED);
  const groups = await Promise.resolve()
    .then(() => door.controlPlane.texterGroups(token, session.workspaceId))
    .catch(() => null);
  if (!Array.isArray(groups) || !groups.some((group) => group?.key === a.group)) return toolError(REFUSED);
  const chat = opener({ chat: a.group });
  const ledger = sealedLedger(chat);
  if (ledger === null || typeof ledger?.read !== "function") return toolError(REFUSED);
  try {
    if (a.op === "members") {
      // Off the chat's own ledger: the sealed one answers a garbled read with no entries, which would pass for no log.
      const log = await Promise.resolve().then(() => chat.read(a.group, { ...MEMBERS_SNAPSHOT_READ })).catch(() => null);
      return ok({ value: ownTimes(log, a.member) });
    }
    const value = await ledger.read(a.group, readOptions(a.options));
    // Kinds are asked of the ledger and checked again here, so a ledger that ignored the ask still answers no more.
    const entries = (Array.isArray(value?.entries) ? value.entries : []).map(shown).filter((entry) => entry !== null);
    const page = Object.fromEntries(["before", "next"].filter((name) => Number.isSafeInteger(value?.[name])).map((name) => [name, value[name]]));
    return ok({ value: { entries, ...page } });
  } catch {
    return toolError("That group chat could not be read just now. Try again.");
  }
}
