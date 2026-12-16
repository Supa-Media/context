import botRunner from "../../../../../packages/shared/src/botRunner.cjs";
import { runnerOn, unboundOwner } from "../../botRunner/appRoute.js";
import { runnerCard } from "../../botRunner/cards.js";
import { unifiedInbox } from "../../botRunner/unified.js";
import { speakerOf } from "./botCards.js";

// An unbound agent can send one owner-directed ask through the same narrow
// path as the panel. Derive both identities and the path before making a note.
export async function ownerWakeSender(store, session, args) {
  const request = args.mail;
  if (!session || !runnerOn(store.env) || !unifiedInbox(store.env, session.workspaceSlug)) return null;
  if (request.kind !== "ask" || typeof request.to !== "string" || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(request.to) || request.to === "everyone") return null;
  if (args.mailbox !== undefined || ["sender", "from", "human", "as", "urgentFrom", "join"].some((key) => request[key] !== undefined)) return null;
  const sender = speakerOf(store).toLowerCase();
  if (!/^@[a-z0-9][a-z0-9-]{0,63}$/.test(sender)) return null;
  const card = await runnerCard(store, request.to);
  if (!card?.path?.endsWith("/about.md") || !botRunner.runsOnCloudflare(card.props)) return null;
  const expected = card.path.slice(0, -"/about.md".length) + "/mail/" + sender.slice(1) + ".md";
  if (expected !== args.path || !(await unboundOwner(store, session, card))) return null;
  return sender;
}

// SUPA-226. Reserve an immediate wake only after the send passed the normal
// routing and mail guards. The workspace consumes it only on the matching save.
// No request-supplied sender, grant, human flag or quota reaches the object.
export async function stageMailWake(store, { path, at, entry, request, events, speakingBot, owner = null }) {
  const sender = entry.from;
  const to = entry.to;
  const direct = to && to !== "everyone" && sender !== to;
  const interrupt = entry.mailKind === "interrupt" && store.mailTurn?.role === "tex";
  const explicit = request.urgent === true || request.urgentFrom !== undefined;
  const ordinary = (why) => ({ warning: "Urgent wake skipped. " + why + " The ask follows normal delivery." });
  const fields = { sender, to, at };
  if (direct && (interrupt || (owner && owner === sender && entry.mailKind === "ask" && request.urgent === true))) {
    fields.human = true;
  } else {
    if (!direct || entry.mailKind !== "ask" || !speakingBot || speakingBot.bot !== sender || !store.actor?.grantId) {
      return explicit ? ordinary("Only a bound bot can escalate a direct ask.") : {};
    }
    fields.grantId = store.actor.grantId;
    if (request.urgentFrom !== undefined) {
      const parent = request.urgentFrom;
      if (
        typeof parent?.note !== "string" ||
        !parent.note ||
        parent.note.length > 1024 ||
        typeof parent.thread !== "string" ||
        !/^t_[a-z0-9]{3,16}$/.test(parent.thread)
      ) {
        return ordinary("Give urgentFrom a note and thread.");
      }
      fields.urgentFrom = { note: parent.note, thread: parent.thread };
    } else if (explicit) {
      if (typeof request.reason !== "string" || !request.reason.trim() || request.reason.length > 160)
        return ordinary("Give a reason of 1 to 160 characters.");
      fields.reason = request.reason.trim();
    } else {
      const parent = entry.replyTo && events.find((event) => event.at === entry.replyTo);
      if (!parent?.thread) return {};
      fields.urgentFrom = { note: path, thread: parent.thread };
    }
  }
  const result = await store.objectMail?.urgent?.(path, fields);
  if (result?.ok) return { staged: true };
  return explicit ? ordinary(result?.reason || "Wake service unavailable.") : {};
}
