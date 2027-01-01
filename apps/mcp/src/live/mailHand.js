/**
 * A topic handed to somebody else from Agent Mail (Dev, 2026-12-24, board 13: "Urkel gets the whole topic and answers
 * from here. You can still read it."), as `{ hand: { thread, chat | to, name } }` at `POST /files/mail`.
 *
 * It is the two lines a person would write by hand, through the same mail tool: a new topic to whoever takes it, under
 * the same subject, with a link to the whole of this one; then this one closed, saying who has it and where. So the note
 * stays the record, whoever asked here is told where to look, and nothing moves between two notes.
 *
 * The new topic goes first. If it is refused, nothing has changed; if the close then fails, the topic is handed over
 * and still open here, which the answer says (`open: true`) and never calls a failure.
 *
 * A link opens nothing by itself, so a topic the team can't read is refused: whoever took it could not open it.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import threads from "../../../../packages/shared/src/texShared/mailThreads.cjs";
import { mayEditNote } from "../asks/mayEdit.js";
import { appOriginOf } from "../notes/appLink.js";
import { effectiveVisibility } from "../privacy/engine.js";
import { SAY } from "./mailSay.js";

const { MAX_TOPIC } = mail;
/** The longest name a close line says, so its reason stays inside the mail tool's own limit. */
const MAX_NAME = 80;
/** The mail tool's limit on where an answer went. */
const MAX_WHERE = 300;

/** The address of one topic in Agent Mail (`apps/mobile/features/console/mail/page/mailAddress.ts` `mailHref`). */
export const topicLink = (origin, slug, path, thread) => `${origin}/mail/${encodeURIComponent(slug)}/${path.split("/").map(encodeURIComponent).join("/")}?thread=${thread}`;

const SAID = {
  closed: "This topic is done. Reply to open it again, then hand it over.",
  // It goes under its own subject, so there is no other one to pick.
  twice: "They already have an open topic with this subject, so it wasn't handed over. Look in their chat first.",
  hidden: "This topic is private, so nobody else could open it.",
};

/** Its subject, or its first words where it has none, as a subject may be written: one line with no brackets. */
const subjectOf = ({ topic, excerpt }) => (topic ?? excerpt).replace(/[[\]\s]+/g, " ").trim().slice(0, MAX_TOPIC) || "A topic";

/** What whoever takes it is asked. A bot finds the note and the thread in the address. */
const asked = (link) =>
  `I'm handing you this topic. Please read all of it first, then take it from here and answer whoever is waiting.\n\n[Open the topic](${link})`;

/**
 * @param {object} open the act's own context (`mailActRoute.js` `openAct`)
 * @param {{ thread: unknown, chat?: unknown, to?: unknown, name?: unknown }} value
 * @param {{ threadAt: Function, start: Function, stop: Function }} steps
 */
export async function handOver(open, { thread, chat, to, name }, { threadAt, start, stop }) {
  if (typeof name !== "string" || name.trim() === "" || name.length > MAX_NAME || /[\u0000-\u001f]/.test(name)) return stop(SAY.unreadable);
  const at = await threadAt(open, thread);
  const note = await open.note(at.path);
  const topic = note === null ? undefined : threads.threadsOf(note.events, Date.now(), at.path).find((each) => each.id === at.id);
  if (topic === undefined) return stop(SAY.missing, 404);
  if (topic.state === "closed") return stop(SAID.closed, 409);
  if (!mayEditNote(open.store, open.session, open.privacy, at.path)) return stop(SAY.readOnly, 403);
  if (effectiveVisibility(at.path, open.privacy.rules, open.privacy.overrides) !== "team") return stop(SAID.hidden, 403);

  // With no app address of its own a deployment is still read from its own page, where `/mail/…` is enough.
  const origin = appOriginOf(open.store.env) ?? "";
  const slug = open.session.workspaceSlug;
  const link = (path, id) => topicLink(origin, slug, path, id);
  const taken = await start(open, { ...(chat === undefined ? {} : { chat }), ...(to === undefined ? {} : { to }), topic: subjectOf(topic), text: asked(link(at.path, at.id)) }).catch((error) => (error.message === SAY.sameSubject ? stop(SAID.twice, 409) : Promise.reject(error)));
  // Null once it is saved and only where is unknown. Everyone in the old topic reads its last line, so that names the
  // new one only where the team may open it: a private bot's mail would show its address.
  const shown = taken !== null && taken.thread !== null && effectiveVisibility(taken.path, open.privacy.rules, open.privacy.overrides) === "team";
  const where = shown ? link(taken.path, taken.thread) : null;
  const closed = await open.send(at.path, { close: at.id, reason: `Handed to ${name.trim()}`, ...(where === null || where.length > MAX_WHERE ? {} : { where }) }).then(
    () => true,
    () => false,
  );
  return { taken, closed };
}
