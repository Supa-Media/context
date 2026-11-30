/**
 * WHAT A GROUP CHAT'S ROUTINE AND CHECK-IN TURNS ARE ASKED (the owner, 2026-10-27;
 * `docs/decisions/texting-assistant/chat-routines.md`).
 *
 * The texting Worker queues a due chat routine or a chat's own check-in as a turn of the chat itself, its writer's tag
 * in these words (Tex's code). They live here, plain JS, so the bench asks
 * a Dev test's group routine or check-in in exactly the words production does (`apps/mcp/bench/setsFd.mjs`).
 *
 * Silence is the `say_nothing` call, never a word (2026-11-17: these words asked for "exactly SKIP", and a check-in
 * with nothing new posted its reasoning and the word into a WhatsApp group; Tex's code).
 */
"use strict";

/** The path the control plane hands a chat's own check-in under (`textGroupLooks.ts`): no note. */
const CHAT_LOOK_PATH = "(check-in)";

/** When a run last went, in the routine's own time zone, or null when it never did or the zone is unknown. */
function lastRanWords(since, timeZone) {
  if (since === undefined) return null;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone ?? "UTC",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(new Date(since));
  } catch {
    return null;
  }
}

/** Whether a routine is kept in its chat's home, `tex/groups/<words>/routines/` in `@context-lc` (the owner, 2026-11-02). */
const inChatHome = (path) => /^tex\/groups\/[a-z][a-z0-9-]*\/routines\//i.test(path);

/** What a chat routine's turn is asked: its writer's tag, in words only the Worker writes. */
function chatRoutineQuestion(path, lastRan = null) {
  return (
    `(It's time for this chat's routine, ${path}${inChatHome(path) ? ` (context: "@context-lc")` : ""}. Read that note and do what it says now, for everyone here, ` +
    "as if it had just been asked. " +
    (lastRan === null ? "" : `It last ran ${lastRan}: anything "new" means since then. `) +
    "If it only wants a word when there is something to say and there isn't, call send with action say_nothing: nothing is posted, " +
    "and never write why you are quiet as your answer, since an answer is posted to everyone here.)"
  );
}

/**
 * What a chat's own check-in is asked (the owner, 2026-10-27: "heartbeats and
 * stuff just as dm Tex would do ... it should just work, and know when an
 * email needs to go to the group vs me personally"). Mail that needs only the
 * mailbox's own person is theirs: their own check-ins text them about it.
 * Calendars shared with the chat are looked at too, and held against what the chat said (Dev2, 2026-11-19: a member's
 * calendar had the wedding on Saturday while the chat planned around Sunday, and the check-in stayed quiet). Since
 * 2026-11-27 a check-in reads a shared calendar only as free or busy, and a possible clash goes to the calendar's own
 * person alone (Dev2 chose "the check-in reads the full calendar, but details go only to the calendar's owner": their
 * own Tex reads it whole), never to the room.
 * Mail shared with the chat is named only when some is (`mail` from `textGroupLooks.ts`; Dev2, 2026-11-25: Tex Devs had
 * none, its check-ins searched mail anyway with a tool they are never given, and one told the chat its "lookups keep
 * timing out"). `mail` undefined (an older control plane) keeps the line.
 * `replies` (up to five, from the control plane's due chat look run; Tex request for Seyi, 2026-11-29) are replies that
 * arrived on notes this chat's Tex sent note mail on. A reply reaches the chat only through here: people are not pulled
 * into every AI thread by default. The rule below, "Post here only what someone in this chat needs to act on or know
 * now", decides whether it is posted; a reply is read, never posted as it is.
 */
const PLACE_WORDS = { 3: "three", 4: "four", 5: "five" };

function chatLookQuestion(since, lastRan, { mail, replies } = {}) {
  const after = since === undefined ? "" : ` (search it with after:${Math.floor(since / 1000)})`;
  const shared = mail === false ? "" : `mail shared with this chat${after}, `;
  const reply = Array.isArray(replies) && replies.length > 0 ? replies : null;
  const places = 3 + (mail === false ? 0 : 1) + (reply === null ? 0 : 1);
  const replied =
    reply === null
      ? ""
      : "replies to mail this chat sent (read each note's mail with fetch and args { mail: true }: " +
        `${reply.map((entry) => `${entry.path} (context: "${entry.context}")`).join("; ")}), `;
  return (
    `(Time for this chat's check-in: look on your own at what is new${lastRan === null ? "" : ` since ${lastRan}`}, ` +
    `in ${PLACE_WORDS[places]} places only: ${shared}mail sent to this chat's own address (the notes in its folder's email/ that arrived since), ` +
    "calendars shared with this chat (read_calendar from today for the next 7 days, one account at a time; none shared, skip it), " +
    replied +
    "and what was asked of you in this chat that you said you would follow up on. " +
    "Hold what you find against what people here said or planned: when an email disagrees with the chat " +
    "(a different day, time or place), that is worth one short question to the person it's about, asking which is right; never guess which one is. " +
    "A shared calendar reads here only as free or busy: when a busy time may clash with what the chat plans, ask its own person alone " +
    "(send action text_privately, to: their handle), never here. " +
    "Never post about the workspace's other activity, notes or other agents' work: nobody here asked. " +
    "Post here only what someone in this chat needs to act on or know now, in one short line: " +
    "what happened and who should handle it. " +
    "Leave out mail that concerns only the mailbox's owner personally: their own check-ins text them about it. " +
    "Never post just to say hello or to summarize; newsletters, receipts and automated notices are not worth a message, " +
    "and neither is anything you already posted here. If nothing needs the chat, call send with action say_nothing: nothing is posted, " +
    "and never write why you are quiet as your answer, since an answer is posted to everyone here.)"
  );
}

module.exports = { CHAT_LOOK_PATH, chatLookQuestion, chatRoutineQuestion, lastRanWords };
