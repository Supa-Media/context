import botRunner from "../../../../../packages/shared/src/botRunner.cjs";
import { runnerOn, unboundOwner } from "../../botRunner/appRoute.js";
import { runnerCard } from "../../botRunner/cards.js";
import { unifiedInbox } from "../../botRunner/unified.js";
import { computersOn } from "../../botRunner/machineRun.js";
import { speakerOf } from "./botCards.js";
import { MACHINE_RUN_CLIENT_ID } from "../machineRun.js";
import { isTexOwnClient } from "../../../../../packages/shared/src/texContract/texClients.cjs";

// An unbound agent can send one owner-directed ask through the same narrow
// path as the panel. Derive both identities and the path before making a note.
export async function ownerWakeSender(store, session, args) {
  const request = args.mail;
  // A bot Context runs in its cloud (the unified fleet), or one on a lent computer (`runs_on: computer`).
  const cloud = Boolean(session) && runnerOn(store.env) && unifiedInbox(store.env, session.workspaceSlug);
  if (!session || (!cloud && !computersOn(store.env))) return null;
  if (request.kind !== "ask" || typeof request.to !== "string" || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(request.to) || request.to === "everyone") return null;
  if (args.mailbox !== undefined || ["sender", "from", "human", "as", "urgentFrom", "join"].some((key) => request[key] !== undefined)) return null;
  const sender = speakerOf(store).toLowerCase();
  if (!/^@[a-z0-9][a-z0-9-]{0,63}$/.test(sender)) return null;
  // A card that could not be read makes this ordinary mail; it never fails the person's send.
  const card = await runnerCard(store, request.to).catch(() => null);
  const managed = (cloud && botRunner.runsOnCloudflare(card?.props)) || (computersOn(store.env) && botRunner.runsOnComputer(card?.props));
  if (!card?.path?.endsWith("/about.md") || !managed) return null;
  const expected = card.path.slice(0, -"/about.md".length) + "/mail/" + sender.slice(1) + ".md";
  if (expected !== args.path || !(await unboundOwner(store, session, card))) return null;
  return sender;
}

// SUPA-226. Reserve an immediate wake only after the send passed the normal
// routing and mail guards. The workspace consumes it only on the matching save.
// No request-supplied sender, grant, human flag or quota reaches the object.
export async function stageMailWake(store, { path, at, entry, request, events, speakingBot, owner = null, person = false, typed = false }) {
  const sender = entry.from;
  const to = entry.to;
  const direct = to && to !== "everyone" && sender !== to;
  const interrupt = entry.mailKind === "interrupt" && store.mailTurn?.role === "tex";
  const explicit = request.urgent === true || request.urgentFrom !== undefined;
  const ordinary = (why) => ({ warning: "Urgent wake skipped. " + why + " The ask follows normal delivery." });
  const fields = { sender, to, at };
  if (direct && (interrupt || (owner && owner === sender && entry.mailKind === "ask" && request.urgent === true))) {
    fields.human = true;
  } else if (direct && person && ["note", "ask", "interrupt"].includes(entry.mailKind)) {
    // SUPA-267 rule 2: a person's own send to a bot is urgent whatever the request says; nothing from it is read.
    fields.human = true;
    // Typed in the Context app by the person themselves, which the bot's call says (`sender_type`).
    if (typed) fields.typed = true;
    const result = await store.objectMail?.urgent?.(path, fields);
    return result?.ok ? { staged: true } : { warning: "Sent as normal mail: it could not be marked urgent (" + (result?.reason || "wake service unavailable") + ")." };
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

/** SUPA-267: automatic urgent for a person's mail to a bot is on unless CONTEXT_OWNER_MAIL_URGENT is "off". */
export function humanMailUrgentOn(env) {
  return env?.CONTEXT_OWNER_MAIL_URGENT !== "off";
}

/**
 * SUPA-267 rules 2 to 4: this send is a person's own, from a connection signed in as them. A bound bot (a delegate
 * included), a bot's helper, a job, a machine run and Tex all speak for themselves, so they keep today's rules.
 * Decided from the session the gateway resolved, never from the request.
 */
export function personSend(store, { bots, helper, speakingBot }) {
  if (!humanMailUrgentOn(store.env) || helper || speakingBot || bots.length > 0 || store.mailTurn?.job || store.mailTurn?.role) return false;
  const client = store.actor?.clientId;
  if (typeof client !== "string" || client === MACHINE_RUN_CLIENT_ID || isTexOwnClient(client)) return false;
  return typeof store.actor?.userId === "string" && store.actor.userId !== "";
}

/**
 * SUPA-228 Step 0 follow-up: a line a person sends from their own connection is staged in the workspace object with
 * their account, before the save, so their own reply to role mail clears what their position owes
 * (`workspaceStore/personLines.js`). A bound bot, a bot's helper, a job, a machine run and Tex speak for themselves,
 * not as the person, and stage nothing; neither does a join. The object takes the account from the session the
 * gateway resolved, never from the request. Never fails the send.
 */
export async function stagePersonMail(store, { path, at, entry, bots, helper, speakingBot }) {
  if (entry?.kind !== "mail" || helper || speakingBot || bots.length > 0 || store.mailTurn?.job) return;
  const client = store.actor?.clientId;
  if (client === MACHINE_RUN_CLIENT_ID || isTexOwnClient(client)) return;
  await store.objectMail?.person?.(path, { sender: entry.from, at });
}
