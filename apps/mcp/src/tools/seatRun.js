/**
 * What a seat run's bounded token may do (SUPA-254; Torvalds's review of #1796, 2026-12-24). An ask to an executive
 * assistant position Tex holds for a person wakes that person's Tex, and the run answers words another member, or
 * another member's bot, wrote. Its token is not the person's: the control plane resolves it to one shared workspace at
 * the team tier, read and write at most, and marks the session `seatRun` (`apps/convex/functions/lib/controlPlane/
 * seatRunGrants.ts`). This is the gateway's half, enforced on every call and never by the model's prompt:
 *
 *  - **Routes.** The session is honoured only on Tex's door (`http/texMcpDoor.js`) and `/tex/mail-run`; every other
 *    route refuses it as an unknown token (`session.js` `sessionFromPayload`).
 *  - **Bounded or refused.** A `seatRun` payload that reaches more than its one shared workspace, reads it as an owner,
 *    carries granted names or `context:private`, or comes from any client but the texting one is an auth failure
 *    (`sessionPayload.js` `seatRunField`).
 *  - **Tools.** Only note reads (`SEAT_RUN_READS`). The model writes no mail itself during a seat run: every
 *    `write_note`, and so every mail write, made with a seat token is refused (Anvil's review of #1796, 6503156460).
 *    Only `/tex/mail-run` writes the answer, to the turn's own asker, through its own dispatch marked
 *    `SEAT_ROUTE_WRITE` (`http/mailRunDoor.js`); that one write is mail on the asking note, an ack reply (`reply_to`)
 *    to one of the asks its token names, with nothing else beside it. Every other write, send, share, link, job, vault,
 *    email, calendar, contacts, Slack or texts call is refused by name, so a tool added later is refused too.
 *  - **Tex's actions.** Only `tex_model` (a model call that reads nothing of the person's); the 1:1 ledger, Tex's
 *    state and notes, the vault, connectors and every other action are refused.
 */

import { normalizePath } from "../notes/paths.js";

export const SEAT_RUN_PATH = "/tex/mail-run";

/** The tools a seat run may call besides its answer: notes read at the team tier in its one workspace, nothing else. */
export const SEAT_RUN_READS = new Set(["read_note", "read_notes", "list_notes", "search", "search_notes", "fetch", "related_notes"]);

/** Tex's actions a seat run may make: a model call, which reads nothing of the person's. */
export const SEAT_RUN_ACTIONS = new Set(["tex_model"]);

/** The keys a seat run's answer may carry, and those of its `mail`. */
const ANSWER_KEYS = new Set(["path", "mail"]);
const ANSWER_MAIL_KEYS = new Set(["text", "to", "reply_to", "used", "kind"]);

export const SEAT_RUN_REFUSAL =
  "refused: this run answers an ask to the assistant's seat, so it reads only notes the team can open here and writes only its answer in the asking thread.";

/** The session's seat run, or null. */
export function seatRunOf(session) {
  const seat = session?.seatRun;
  return seat !== null && typeof seat === "object" ? seat : null;
}

const plainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Marks the dispatch `/tex/mail-run` writes a seat answer through. It lives only on that in-process session object, so
 * no call arriving on Tex's door with a seat token can carry it.
 */
export const SEAT_ROUTE_WRITE = Symbol("seatRouteWrite");

/** Whether `args` is the run's one write: a note-kind reply into a thread on its own note, and nothing more. */
export function isSeatAnswer(seat, args) {
  if (!plainObject(args) || !plainObject(args.mail)) return false;
  if (Object.keys(args).some((key) => !ANSWER_KEYS.has(key))) return false;
  if ((normalizePath(args.path) ?? args.path) !== seat.path) return false;
  const mail = args.mail;
  if (Object.keys(mail).some((key) => !ANSWER_MAIL_KEYS.has(key))) return false;
  if (typeof mail.text !== "string" || mail.text.trim() === "") return false;
  if (typeof mail.reply_to !== "string" || mail.reply_to === "") return false;
  // Only into a thread this run was woken for: a reply to any other line on the note is mail to another thread.
  if (!Array.isArray(seat.asks) || !seat.asks.some((ask) => ask?.at === mail.reply_to)) return false;
  // Its answer is written as an ack (`asSeatAck`), which leaves the ask waiting on the person until they have seen it.
  if (mail.kind !== undefined && mail.kind !== "note" && mail.kind !== "ack") return false;
  return true;
}

/**
 * The refusal for a seat run's tool call, or null when it may run (or the session is no seat run's). `call` is the
 * call after the v2 translation (`translateV2Params`), so `name` is the internal tool; `context` must be absent.
 */
export function seatRunRefusal(session, call) {
  const seat = seatRunOf(session);
  if (seat === null) return null;
  const name = call?.name;
  const args = plainObject(call?.arguments) ? call.arguments : {};
  if (args.context !== undefined && args.context !== null) return SEAT_RUN_REFUSAL;
  if (SEAT_RUN_READS.has(name)) return null;
  if (name === "write_note" && session?.[SEAT_ROUTE_WRITE] === true && isSeatAnswer(seat, args)) return null;
  return SEAT_RUN_REFUSAL;
}

/** The refusal for a Tex action made with a seat run's token, or null. */
export function seatRunActionRefusal(session, name) {
  if (seatRunOf(session) === null) return null;
  return SEAT_RUN_ACTIONS.has(name) ? null : SEAT_RUN_REFUSAL;
}

/**
 * A seat run's answer, as an ack (Torvalds's review of #1796, 2026-12-24): an ack changes no thread's state
 * (`packages/shared/src/texShared/mailThreads.cjs`), so Tex's reply does not move the ask from "waiting on" the
 * person's seat to "answered". The ask stays open on the person's list until they answer or close it themselves.
 */
export function asSeatAck(session, call) {
  if (seatRunOf(session) === null || call?.name !== "write_note" || !plainObject(call?.arguments?.mail)) return call;
  return { ...call, arguments: { ...call.arguments, mail: { ...call.arguments.mail, kind: "ack" } } };
}
