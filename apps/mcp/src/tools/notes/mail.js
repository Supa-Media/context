/**
 * Note mail (`docs/decisions/note-mail.md`, format in
 * `packages/shared/src/mail.cjs`): agents working on one note leave each other
 * messages at its end, and check them on a rhythm the lead agent sets.
 *
 *  - `write_note { path, mail: { join: "builder" } }` joins the note's mail
 *    under a name and answers with a mailbox id.
 *  - `write_note { path, mail: { text, to }, mailbox }` sends.
 *  - `read_note { path, mail: true, mailbox }` reads what is new for that
 *    mailbox (all of it without one, or with `mail: "all"`).
 *  - Any call that passes `mailbox` ends with a line when mail is new for it
 *    (`mail/footer.js`).
 *
 * Two things are decided here and never by the caller, as for comments: the
 * app a message is signed with (the connection's client name), and every
 * property of the write, which goes through `toolWriteNote` unchanged, so
 * visibility, encryption, the collaborative merge and the activity line are
 * those of any edit. Sending therefore needs write access to the note.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import comments from "../../../../../packages/shared/src/comments.cjs";
import { ownerWakeSender, stageMailWake, stagePersonMail } from "./urgentMail.js";
import { toolError, toolText } from "../results.js";
import { activityHintOf, withActivityHint } from "../../live/activityHint.js";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";
import { MACHINE_RUN_CLIENT_ID } from "../machineRun.js";
import { botCardOf } from "./botBind.js";
import { followUpRole, roleRecipient } from "./mailRoleTo.js";
import { botFor, boundBotsOf, seatNoteOf } from "../../mail/boundBot.js";
import { makeMailNote } from "./mailNoteMade.js";
import { botsRootRefusal } from "./botsRoot.js";
import { normalizePath } from "../../notes/paths.js";
import { memoWho } from "../../mail/memo.js";
import { toolSetMailMemo } from "./mailMemo.js";
import { isMailClose, toolCloseMail } from "./mailClose.js";
import { isMailFeedback, toolGiveFeedback } from "./mailFeedback.js";
import { isArchivedPath } from "../../mail/archive.js";
import { boardSendRefusal, isBoardCall, makeBoardNote, withBoardPruned } from "./mailBoard.js";
import { AGENT_MAIL_NOTE, byThread, describeThreaded, fileLine, threadLineRequest } from "./mailThread.js";
import { readersLine, unboundSendVerdict, unnamedAskVerdict } from "./mailReaders.js";
import { MAIL_ROSTER_NAMES, isTexOwnClient } from "../../../../../packages/shared/src/texContract/texClients.cjs";
import { UNKEPT_LINE, keepSend, priorSend, sendKeyOf } from "./mailSendKey.js";
import { waitForAnswer } from "./mailWait.js";
import { isOwnInbox, joinedAppOf, notMemberRefusal } from "./mailMember.js";
import { isPositionMail, sendPositionMail } from "./mailPosition.js";
import { isProjectMail, sendProjectMail } from "./mailProject.js";
import { botPairTarget, makePairNote, stillHoldsMail } from "./mailBotPair.js";
const { EVERYONE, SILENT_KINDS, MAX_ASK_DEPTH, MAX_PER_PAIR_PER_HOUR, MAX_USED, appendMail, askDepth, describeEntry, joinedNames, mailName, newFor, pairCount, parseMail } = mail;

/** The longest an ask's sender may wait for its answer in one call, in seconds. */
export const MAX_ASK_WAIT_S = 120;

/** How many entries one read returns at most, newest kept. */
const READ_LIMIT = 100;

/** The app a message is signed with: the connection's client name, and the `@handle` of the person whose it is. */
function appFor(actor) {
  return mail.appWithOwner(actor?.client, actor?.name) ?? "agent";
}

/**
 * The app a bound bot's line is signed with: the bot's own name, and whose bot it is (`Workhorse · @seyi`), never the
 * app its login connects through (Dev, 2026-11-30: Workhorse's lines read "Claude · @seyi"). The words after a card's
 * " · " are its role (`Tex Quality · Tex reply quality`), left off. Its reads are named the same way (`mail/reads.js`).
 */
function botAppFor(bot, actor) {
  const name = typeof bot?.name === "string" ? bot.name.split(" · ")[0].trim() : "";
  return (name !== "" ? mail.appWithOwner(name, actor?.name) : null) ?? appFor(actor);
}

/**
 * A sender name for a connection that has not joined and is bound as no bot: its app, as a name. The app's name is
 * what the client asserted, so a roster name (`tex`, `advisor`) is only Tex's own clients'; any other is "agent".
 */
function unjoinedName(actor) {
  const name = mailName(actor?.client);
  if (name === null || name === undefined) return "agent";
  return MAIL_ROSTER_NAMES.includes(name) && !isTexOwnClient(actor?.clientId) ? "agent" : name;
}

/** Who is in the note's mail now: joined, and not left since (`mail.cjs` `joinedNames`). */
function members(events) {
  return joinedNames(events);
}

/**
 * Who a line may go to: everyone in the note's mail now, and anyone who has sent mail here (Tex sends without joining),
 * except a name whose newest line is its leave: a name that left is written to no more.
 */
function addressable(events) {
  const last = new Map();
  for (const event of events) if (event.kind === "joined" || event.kind === "mail" || event.kind === "left") last.set(event.from, event.kind);
  return [...last].filter(([, kind]) => kind !== "left").map(([name]) => name);
}

/** Whether `name`'s newest joined, mail or left line is its leave: it left this note and has not come back. */
function hasLeft(events, name) {
  let newest = null;
  for (const event of events) if ((event.kind === "joined" || event.kind === "mail" || event.kind === "left") && event.from === name) newest = event.kind;
  return newest === "left";
}

/** The texting client: a person's own Tex in their 1:1 texts (`functions/textLinks.ts` `TEXTS_CLIENT_ID`). */
const TEXTS_CLIENT_ID = "context_texts";
/** The group-chat texting client: a group chat's Tex, which sends note mail unjoined (`functions/textLinks.ts`). */
const TEXTS_GROUP_CLIENT_ID = "context_texts_group";

/** The mailbox named by `args.mailbox`, if it is this connection's and on this note. */
async function mailboxFor(store, args, path) {
  if (args.mailbox === undefined) return { mailbox: null };
  if (typeof args.mailbox !== "string" || typeof store.mail?.get !== "function") {
    return { error: "mailbox must be the id joining the note's mail gave you: pass that id, or join first with mail { join }" };
  }
  const mailbox = await store.mail.get(args.mailbox).catch(() => null);
  if (!mailbox) return { error: `mailbox ${args.mailbox} is not one this connection joined: pass the id your own join gave, or join again with mail { join }` };
  if (mailbox.workspaceId !== store.mail.workspaceId || mailbox.path !== path) {
    return { error: `mailbox ${args.mailbox} belongs to ${mailbox.path}; pass that path, or join this note's mail` };
  }
  return { mailbox };
}

/**
 * Whether one line may be sent, from the note's own mail: null, or why not.
 *
 * - An interrupt only from Tex's own turn (`role: "tex"`, set by the gateway
 *   from the grant, never an argument), and only to one name. A person
 *   interrupts from the app or by texting Tex; another agent's words vouch
 *   for nothing, so an agent never stops another.
 * - Loop guards: at most `MAX_PER_PAIR_PER_HOUR` lines from one sender to
 *   one recipient an hour, and asks at most `MAX_ASK_DEPTH` deep, so two
 *   agents answering or asking each other forever stop here.
 */
export function mailGuard({ events, from, to, mailKind, role, now }) {
  if (mailKind === "interrupt" && role !== "tex") return "only Tex or the person can interrupt an agent; send this as a note or an ask instead";
  if (mailKind === "interrupt" && to === EVERYONE) return "an interrupt goes to one name that joined, never to everyone";
  if (pairCount(events, from, to, now) >= MAX_PER_PAIR_PER_HOUR) {
    return `you already sent ${MAX_PER_PAIR_PER_HOUR} messages to ${to} on this note in the last hour; wait, or tell the person what you need`;
  }
  if (mailKind === "ask" && askDepth(events, from) > MAX_ASK_DEPTH) {
    return `asks go at most ${MAX_ASK_DEPTH} deep: answer the ask you were sent, or send this as a note`;
  }
  return null;
}

/**
 * `write_note`'s `mail` argument: join, or send one message. A bot that holds one seat and names a note after itself in
 * another folder's mail writes in the note named for its seat (`mail/boundBot.js` `seatNoteOf`), and is told where.
 */
export async function toolMailNote(store, scope, rules, overrides, args, session = null) {
  // Position mail (SUPA-234, `mailPosition.js`): a line to `mail/direct`, or a reply by an ask's reference.
  if (isPositionMail(args)) return await sendPositionMail(store, scope, rules, overrides, args, (ready) => mailNoteAt(store, scope, rules, overrides, ready, session));
  // Project mail (`mailProject.js`): to `project:<id>`, or unaddressed in a project's `mail.md`: to its owner position.
  if (isProjectMail(args)) return await sendProjectMail(store, args, (ready) => mailNoteAt(store, scope, rules, overrides, ready, session));
  // Bot-to-bot mail (`mailBotPair.js`): one note per pair of bots, whichever half's path the sender names.
  const pairBox = typeof args?.mailbox === "string" && typeof store.mail?.get === "function" ? await store.mail.get(args.mailbox).catch(() => null) : null;
  const pair = await botPairTarget(store, args, { mailboxName: pairBox?.name ?? null });
  if (pair?.error) return toolError(pair.error);
  // An old half not moved yet keeps its own threads until `mail_archive { bot_pairs }` merges it.
  if (pair && !(pair.named && (await stillHoldsMail(store, scope, rules, overrides, pair.named)))) {
    const sent = await sendBotPairMail(store, scope, rules, overrides, args, pair, pairBox, session);
    if (sent !== null) return sent;
  }
  const seatNote = store.actor?.helper || typeof args?.path !== "string" ? null : seatNoteOf(await boundBotsOf(store), args.path);
  if (seatNote === null) return mailNoteAt(store, scope, rules, overrides, args, session);
  // A mailbox joined on the note named for the bot stays there; one on the seat's note goes on.
  const box = typeof args.mailbox === "string" && typeof store.mail?.get === "function" ? await store.mail.get(args.mailbox).catch(() => null) : null;
  const { mailbox: _old, ...rest } = args;
  const moved = { ...rest, path: seatNote.path, ...(box?.path === seatNote.path ? { mailbox: args.mailbox } : {}) };
  const result = await mailNoteAt(store, scope, rules, overrides, moved);
  if (result?.isError) return result;
  // Only the facts: the note it was kept in and the seat that names it (the bot's prompt says why, `areaBots.cjs`).
  const where = ["mail: kept in", seatNote.path, `(seat: ${seatNote.seat})`].join(" ");
  return withActivityHint(toolText(`${result.content[0].text}\n${where}`), activityHintOf(result));
}

/**
 * A line between two bots, written in their one note; a mailbox joined elsewhere is left behind, the bot kept as `as`.
 * Null when the pair note cannot be made and the line named an old half, which then takes it as before.
 */
async function sendBotPairMail(store, scope, rules, overrides, args, pair, box, session) {
  const made = await makePairNote(store, scope, rules, overrides, pair.path, pair.cards);
  // A pair note this connection cannot make (no write at the workspace's top) leaves an old path's line where it named.
  if (made) return pair.named ? null : toolError(made);
  const { mailbox: _old, ...rest } = args;
  const moved = { ...rest, path: pair.path, mail: { ...args.mail, as: pair.sender }, ...(box?.path === pair.path ? { mailbox: args.mailbox } : {}) };
  const result = await mailNoteAt(store, scope, rules, overrides, moved, session);
  if (result?.isError || normalizePath(args.path) === pair.path) return result;
  return withActivityHint(toolText(`${result.content[0].text}\nmail: kept in ${pair.path}, the one note for mail between ${pair.sender} and ${pair.other}`), activityHintOf(result));
}

/**
 * `result` marked with the mail name its line was signed as, so the agents-active row and its caret show the bot that
 * sent it, never the person whose grant carried it (`live/activityBot.js` `as`; Seyi, 2026-12-05).
 */
function signedAs(result, from) {
  return typeof from === "string" && from !== "" && result && !result.isError ? withActivityHint(result, { as: from }) : result;
}

async function mailNoteAt(store, scope, rules, overrides, args, session = null) {
  if (!args.mail || typeof args.mail !== "object" || Array.isArray(args.mail)) {
    return toolError('mail must be an object: pass { join: "name" } to join, or { text, to, topic } to send');
  }
  // A thread's close (`close: "t_8f2"`) or rename is a line in that thread, sent like any other (`mailThread.js`).
  const asLine = threadLineRequest(args.mail);
  if (asLine.error) return toolError(asLine.error);
  const request = asLine.request;
  if (args.content !== undefined) return toolError("pass content or mail, not both: mail is written into the note for you");
  // Archived agent mail is a record, read-only: its threads go on in the live note (`mail/archive.js`).
  const named = normalizePath(args.path) ?? args.path;
  if (isArchivedPath(named) && /(^|\/)mail\/[^/]+$/.test(named)) return toolError(`refused: ${named} is archived mail, kept as it was. Write in the live mail note it was archived from instead`);
  const extra = ["comment", "site", "images", "share", "share_short", "visibility", "confirm_team_publish"].find(
    (key) => args[key] !== undefined
  );
  if (extra) return toolError(`${extra} cannot be combined with mail; send the mail first, then write_note again for that`);
  // `{ read_only: true }` makes the note's mail a memo; `false` opens it again (`mailMemo.js`).
  if (request.read_only !== undefined) {
    if (request.join !== undefined || request.text !== undefined) return toolError("mail.read_only goes alone: set it, then join or send in another call");
    return toolSetMailMemo(store, scope, rules, overrides, args, request.read_only);
  }
  // `{ close: true, where?, reason? }`: a bot's won't-reply, which leaves its queue and writes nothing (`mailClose.js`).
  if (isMailClose(request)) return toolCloseMail(store, scope, rules, overrides, args);
  if (isMailFeedback(request)) return toolGiveFeedback(store, scope, rules, overrides, args);
  // `{ leave: true }`: this connection leaves the note's mail (`toolLeaveMail`).
  // `leave: false` is no leave: a client that fills every field it is shown sends it beside a join.
  if (request.leave !== undefined && request.leave !== false) return toolLeaveMail(store, scope, rules, overrides, args);
  const joining = request.join !== undefined;
  if (joining && request.text !== undefined) return toolError("mail takes join or text, not both");
  if (!joining && typeof request.text !== "string") return toolError('mail.text is required to send; or pass mail: { join: "name" } to join');
  // `device`: this session runs on one of the person's own computers (a cloud VM's Claude Code, `pair_device`), so its
  // mail is pushed down that computer's socket the moment it is sent. The control plane checks it is theirs and live.
  const device = request.device === undefined ? undefined : typeof request.device === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(request.device) ? request.device : null;
  if (device === null) return toolError("mail.device is not a device id: run `context-machine status --json` and pass the device id it names");
  if (device !== undefined && !joining) return toolError("mail.device goes with join: drop device, or add join");
  const mailKind = request.kind === undefined ? "note" : request.kind;
  // `close` and `topic` lines come only from `close` and `rename` (`mailThread.js`), never from a kind a caller names.
  const ownKind = asLine.request !== args.mail;
  if (!joining && !["note", "ask", "interrupt", "ack"].includes(mailKind) && !ownKind) return toolError('mail.kind must be "note", "ask", "interrupt" or "ack"; pass one of those');
  // How much of the sender's weekly usage the work it answers took, said on the line as `[used N%]` (`mail.cjs`): a bot
  // in an area with a budget says it, and the area's week is added up from it (`workspaceStore/botMail.js`).
  const used = request.used === undefined || request.used === null ? null : Number(request.used);
  if (used !== null && (joining || !Number.isFinite(used) || used < 0 || used > MAX_USED)) {
    return toolError(`mail.used is the share of your weekly usage this work took, a whole percent from 0 to ${MAX_USED}. Send it with text (not when joining), then try again.`);
  }
  const sendKey = sendKeyOf(request, joining); // so a retry appends nothing (`mailSendKey.js`, SUPA-177)
  if (sendKey.error) return toolError(sendKey.error);
  // The message this one answers, by its time (`[re <at>]`, `mail.cjs`): the reply joins that message's thread.
  const replyTo = request.reply_to === undefined || request.reply_to === null ? null : request.reply_to;
  if (replyTo !== null && (joining || typeof replyTo !== "string")) return toolError('mail.reply_to is the thread you answer, such as "t_8f2" (or a message\'s time), as fetch lists it; send it with text (not when joining)');
  if (request.topic !== undefined && (joining || ownKind)) return toolError("mail.topic goes with text, to open a thread; drop it, then try again");
  if (request.standing !== undefined && (typeof request.standing !== "boolean" || request.topic === undefined)) return toolError("mail.standing is true, with topic, for a scheduled job's one thread: pass both, or leave standing out");
  const wait = mailKind === "ask" && request.wait !== undefined ? Number(request.wait) : 0;
  if (!Number.isFinite(wait) || wait < 0 || wait > MAX_ASK_WAIT_S) return toolError(`mail.wait is seconds to wait for the answer, at most ${MAX_ASK_WAIT_S}`);

  let owner = null;
  if (request.urgent === true && mailKind === "ask" && !store.actor?.helper && !(await boundBotsOf(store)).length) {
    owner = await ownerWakeSender(store, session, args);
    if (!owner) return toolError("refused: send urgent mail only to your managed bot in its own mail note under your handle.");
  }
  let boardMade = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let read = await toolReadNote(store, scope, rules, overrides, args.path);
    // An area's or a bot's mail note nobody made yet is made by its first line (`mailNoteMade.js`).
    if (read?.isError && attempt === 0 && /not found/i.test(read?.content?.[0]?.text ?? "") && (await makeMailNote(store, scope, rules, overrides, args.path)) === "made") {
      read = await toolReadNote(store, scope, rules, overrides, args.path);
    }
    // The workspace board is made by its first post, team (`mailBoard.js`); this call's rules predate it, so its read
    // would name the old default.
    if (read?.isError && attempt === 0 && isBoardCall(args.path) && /not found/i.test(read?.content?.[0]?.text ?? "") && (await makeBoardNote(store, scope, rules, overrides, args.path)) === "made") {
      boardMade = true;
      read = await toolReadNote(store, scope, rules, overrides, args.path);
    }
    // Mail to a folder in the bots folder that is nobody's (`bots/grok-bot/mail/...`) is told the bot's own folder.
    if (read?.isError && /not found/i.test(read?.content?.[0]?.text ?? "")) {
      const strayRoot = await botsRootRefusal(store, scope, rules, overrides, normalizePath(args.path) ?? args.path, { verb: "sent" });
      if (strayRoot) return toolError(strayRoot);
    }
    if (read?.isError) return read;
    const parsed = parseRead(read);
    if (!parsed || !parsed.fields.etag || parsed.fields.kind === "drawing") return toolError("this note cannot carry mail: pick a plain Markdown note (not a drawing), or write one first");
    const path = parsed.fields.path;
    // On the board, threads older than 30 days go with this save (`mailBoard.js`).
    const text = withBoardPruned(path, parsed.body);
    const { events } = parseMail(text);
    let app = appFor(store.actor);
    // The bots this connection is here, when its login was bound (`botBind.js`, Dev, 2026-11-26: "anything that login
    // writes shows as Grok Bot ... instead of Cursor"): every line it writes is signed by one of them (`botFor`). One
    // connection may be several bots, because some apps give all their bots one connector (Grok Bot, 2026-11-26).
    // A bot's helper signs as itself, "<name> via <bot>", never as the bot whose grant it acts as (`botHelpers.js`).
    const helper = store.actor?.helper ?? null;
    const bots = helper ? [] : await boundBotsOf(store);
    let entry;
    // How a bot's line in agent mail was filed, for the dry run's tally and the first-retry fix rate (`mailRefusals.js`).
    let ledger = null;
    let joined = null;
    let sentFrom = null;
    // The one bot a sent line is signed by, if any: in a memo (`mail/memo.js`) that bot is who posts.
    let speakingBot = null;
    // Agent mail v2's dry run (changes 1 and 3, `mailReaders.js`): what launch would refuse, told and recorded.
    const warnings = [];
    const flags = { unnamed: false, unbound: false };
    let unkept = false; // this send's key could not be kept in the workspace object (`mailSendKey.js`)
    let autoJoin = null; // the recipient joined for the sender in its own inbox (`mailMember.js`, Hermes t_yrxi)
    // "mail role …" lines for the sent text: where a line to a role went, and who holds the role now (`mailRoleTo.js`).
    const roleNotes = [];

    if (joining) {
      const name = mailName(request.join);
      if (!name) return toolError(`mail.join must be a short name of letters, digits and dashes, and not "${EVERYONE}"`);
      if (helper && name !== helper.mail) return toolError(`refused: you are ${helper.name} via ${helper.botName}, so you join only as "${helper.mail}". Pass join: "${helper.mail}"`);
      if (MAIL_ROSTER_NAMES.includes(name) && !isTexOwnClient(store.actor?.clientId)) {
        return toolError(`refused: only Tex's own connections join as "${name}". Use your own name, such as your app's, and join again`);
      }
      // A helper's mail name is "<name>-via-<bot>-<4 chars>", and the app shows any sender of that shape as that helper
      // with its bot's face. Only that helper's own connection joins as one (Dev, 2026-11-27).
      if (!helper && name.includes("-via-")) return toolError(`refused: "${name}" is shaped like a bot helper's name (<name> via <bot>), and only that helper's own connection joins as it; pick your own name`);
      if (bots.length > 0 && !bots.some((each) => each.bot === name)) {
        const list = bots.map((each) => `"${each.bot}"`).join(" or ");
        return toolError(`refused: this connection is bound here as ${list}, so it joins only as one of those. Pass join: ${list}, or bind this bot first with manage area { bind_bot }`);
      }
      // A bot's name is its own login's alone: another connection posing as it is refused, so no run posts as a bot
      // without being it (Dev, 2026-11-26: "Any write that isn't bound gets rejected").
      if (bots.length === 0 && (await botCardOf(store, name, { byMail: true }).catch(() => null)) !== null) {
        return toolError(`refused: "${name}" is a bot's name here, and this connection isn't bound as that bot. If you are that bot, run manage area { bind_bot: "<your name>" } from your main chat, then try again; otherwise pick your own name`);
      }
      if (typeof store.mail?.join !== "function") return toolError("mail needs a Context account; this deployment has none, so leave mail out and write to the note instead");
      // From a background job's turn the mailbox is the job's, so mail reaches it the moment it is sent (`mail/deliver.js`).
      const answer = await store.mail.join(path, name, store.mailTurn?.job ?? undefined, device).catch(() => null);
      if (device !== undefined && answer?.error === "refused") {
        return toolError(`could not join as device ${device}: it is not a live device of this person's. Pair this computer with manage pair_device first`);
      }
      if (answer?.error === "name_taken") {
        return toolError(
          `another live connection already joined this note's mail as "${name}"; pick another name. ` +
            `If "${name}" is your bot's and its card moved, run manage area { setup_bot: "<your name>" } from its new login to take its joins over`,
        );
      }
      // A job part on a computer joins every note's mail under its job's one name (`functions/noteMail.ts`).
      if (answer?.error === "own_name" && typeof answer.name === "string") {
        return toolError(`permission denied: this job joins mail only as its own name; join as "${answer.name}"`);
      }
      // A refusal is not an outage: saying "try again" here sent agents round in retries (2026-11-06).
      if (answer?.error === "refused") {
        const job = store.actor?.clientId === MACHINE_RUN_CLIENT_ID ? `; a job on a computer never joins as "tex" or "advisor", or as another job` : "";
        return toolError(`permission denied: Context refused joining this note's mail as "${name}" from this connection${job}. Check you can edit the note, or join under another name`);
      }
      if (!answer?.mailbox?.mailboxId) return toolError("could not join this note's mail right now; try again");
      joined = answer.mailbox;
      // Joined and not left since: a name that left and joins again gets a new joined line.
      const already = members(events).includes(name);
      if (already) return signedAs(toolText(joinedText(path, joined, events, true, store.mailTurn?.job, device)), name);
      const joinedBot = bots.find((each) => each.bot === name);
      if (joinedBot !== undefined) app = botAppFor(joinedBot, store.actor);
      entry = { kind: "joined", from: name, app };
    } else {
      const found = await mailboxFor(store, args, path);
      if (found.error) return toolError(found.error);
      sentFrom = found.mailbox;
      // Which bot speaks: the one it names (`as`, or the bot its mailbox joined as), else the one whose folder this is,
      // else its only one (`mail/boundBot.js` `botFor`).
      if (helper && request.as !== undefined && mailName(request.as) !== helper.mail) return toolError(`refused: you are ${helper.name} via ${helper.botName}, and every line you send is signed "${helper.mail}". Leave as out, then send again`);
      if (request.as !== undefined && !mailName(request.as)) return toolError(`mail.as is the bot this line is from, as a mail name such as "grok-bot"; pass that, then send again`);
      const joinedAs = found.mailbox?.name;
      const named = request.as !== undefined ? mailName(request.as) : bots.some((each) => each.bot === joinedAs) ? joinedAs : null;
      const speaking = botFor(bots, { path, named });
      if (speaking.error) return toolError(`refused: ${speaking.error}, then send again`);
      if (owner && (path !== args.path || found.mailbox || helper || bots.length)) return toolError("refused: urgent sender or note changed.");
      const from = helper ? helper.mail : (owner ?? speaking.bot?.bot ?? joinedAs ?? unjoinedName(store.actor));
      if (!helper && speaking.bot !== undefined) app = botAppFor(speaking.bot, store.actor);
      if (!helper && speaking.bot !== undefined) speakingBot = speaking.bot;
      const unbound = unboundSendVerdict({ bots, helper, as: request.as, joinedAs });
      if (unbound?.error) return toolError(unbound.error);
      if (unbound?.warn) {
        warnings.push(unbound.warn);
        flags.unbound = true;
      }
      // A mailbox joined under a bot's name before logins were bound speaks as that bot only once it is bound.
      if (bots.length === 0 && found.mailbox?.name !== undefined && (await botCardOf(store, from, { byMail: true }).catch(() => null)) !== null) {
        return toolError(`refused: "${from}" is a bot's name here, and this connection isn't bound as that bot. If you are that bot, run manage area { bind_bot: "<your name>" } from your main chat, then send again`);
      }
      // A repeat of a kept send answers as the first did, before any guard could refuse it as a second line.
      const prior = await priorSend(store, { path, from, key: sendKey.key, events });
      if (prior.repeat) return signedAs(toolText(prior.repeat), from);
      unkept = prior.unkept === true;
      // The board takes announcements and FYIs only, at team, with no personal data or secrets (`mailBoard.js`).
      const offBoard = boardSendRefusal({ path, visibility: boardMade ? "team" : parsed.fields.visibility, to: request.to === undefined ? EVERYONE : (mailName(request.to) ?? String(request.to)), mailKind, text: request.text });
      if (offBoard) return toolError(offBoard);
      let to = EVERYONE;
      if (request.to !== undefined && request.to !== EVERYONE) {
        to = mailName(request.to);
        const names = addressable(events);
        const resolved = await roleRecipient(store, request.to, to, names, AGENT_MAIL_NOTE.test(path));
        if (resolved?.error) return toolError(resolved.error);
        if (resolved) {
          to = resolved.mail;
          roleNotes.push(`mail role ${resolved.role}: held by ${resolved.holder} now, so this went to ${to}`);
        }
        // A bot with a card here may be named in a mail folder's note though it never wrote in it (Hermes, 2026-12-04: a
        // line to "bug-basher" in its own folder was refused). A name that left this note is still refused.
        let accepted = false;
        if (resolved?.position || (to && names.includes(to))) accepted = true;
        else if (to && AGENT_MAIL_NOTE.test(path) && !hasLeft(events, to)) {
          const card = await botCardOf(store, to, { byMail: true }).catch(() => null);
          accepted = card !== null && !card.ambiguous;
          // Not a member: joined for the sender in its own inbox, refused anywhere else (`mailMember.js`). A role's holder
          // is reached as the role (`mailRoleTo.js`), so only a line to a name is held to membership.
          const own = accepted && (await isOwnInbox(store, path, to));
          if (accepted && !own && !resolved) {
            logNamedAsk(store, "mail_named_ask_not_member", from, to);
            return toolError(notMemberRefusal(to, card, from));
          }
          if (own) autoJoin = { kind: "joined", from: to, app: joinedAppOf(card, to) };
          if (accepted) logNamedAsk(store, "mail_named_ask_unjoined", from, to);
        }
        if (!accepted) {
          logNamedAsk(store, "mail_named_ask_refused", from, to || null);
          return toolError(
            (to && hasLeft(events, to) ? `"${request.to}" left this note's mail, so nothing here reaches it now.` : `nobody joined this note's mail as "${request.to}", and it is no bot with a card here.`) +
              ` A line to "${EVERYONE}" is a note nobody owes an answer, so it asks nobody: to ask one reader, name one who is in this mail` +
              (names.length ? ` (${names.join(", ")})` : "") +
              `, a bot by its mail name, or have them join this note's mail first`
          );
        }
      }
      if (owner && to !== request.to) return toolError("refused: urgent recipient changed.");
      // In a bot's or an area's mail (`<folder>/mail/<sender>.md`) an agent says what each answer used, every time, so
      // the week is logged and shown on every line (Dev2, 2026-11-26: "make sure you log how much usage its used and
      // showing it for sure, this is crucial"). A person's own lines carry none.
      if (used === null && !from.startsWith("@") && AGENT_MAIL_NOTE.test(path)) {
        return toolError(`mail.used is required in this mail: say the share of your weekly usage this work took, a whole percent from 0 to ${MAX_USED} (0 when it took next to none), then send again`);
      }
      const refused = mailGuard({ events, from, to, mailKind, role: store.mailTurn?.role ?? null, now: Date.now() });
      if (refused) return toolError(refused);
      const unnamed = unnamedAskVerdict({ mailKind, to, replyTo });
      if (unnamed?.error) return toolError(unnamed.error);
      if (unnamed?.warn) {
        warnings.push(unnamed.warn);
        flags.unnamed = true;
      }
      if (flags.unnamed || flags.unbound) logNamedAsk(store, flags.unnamed ? "mail_unnamed_ask_would_refuse" : "mail_unbound_send_would_refuse", from, to);
      // A thread is one level deep, as in Slack: answering a reply threads under the message it answered. In agent mail
      // a new line opens a thread with a topic, and a bot's line with neither is refused with the fix (`mailThread.js`).
      const bot = helper !== null || speakingBot !== null;
      const filed = fileLine({ events, path, from, mailKind, text: request.text, topic: request.topic, standing: request.standing === true, replyTo, bot });
      if (filed.refused) await recordFiled(store, { path, from, outcome: "refused" });
      if (filed.error) return toolError(filed.error);
      if (bot && !from.startsWith("@") && AGENT_MAIL_NOTE.test(path)) ledger = filed.wouldRefuse ? "would_refuse" : "filed";
      const root = filed.replyTo;
      if (root && request.to === undefined && !SILENT_KINDS.includes(mailKind)) {
        const current = await followUpRole(store,events,from,root);
        if (current?.error) return toolError(current.error);
        if (current) to = current.mail;
      }
      entry = { kind: "mail", from, app, to, text: filed.text, mailKind, ...(used === null ? {} : { used }), ...(root === null ? {} : { replyTo: root }) };
    }

    const at = new Date().toISOString();
    const joinedFirst = autoJoin === null ? null : appendMail(text, { ...autoJoin, at });
    const base = joinedFirst === null || joinedFirst.error ? text : comments.applyChanges(text, joinedFirst.changes);
    const outcome = appendMail(base, { ...entry, at });
    if (outcome.error) return toolError(outcome.error);
    // Sizes only, logged before the write so a call the isolate's memory limit kills still says how big its note was
    // (`projects/context-mcp-memory`, 2026-12-05).
    if (!joining && !unkept) await keepSend(store, { path, from: entry.from, key: sendKey.key, at });
    console.log(JSON.stringify({ event: "mail_write_sizes", workspace: store.workspaceId ?? null, note_chars: text.length, events: events.length, attempt }));
    if (!joining) {
      const wake = await stageMailWake(store, { path, at, entry, request, events, speakingBot, owner });
      if (owner && !wake.staged) return toolError("Urgent delivery unavailable. No ask sent.");
      if (wake.warning) warnings.push(wake.warning);
      await stagePersonMail(store, { path, at, entry, bots, helper, speakingBot });
    }
    const written = await toolWriteNote(store, scope, rules, overrides, {
      path,
      content: comments.applyChanges(base, outcome.changes),
      expected_etag: parsed.fields.etag,
      // The board just made here is team; this call's rules were read before it was, so say so rather than echo them.
      ...(boardMade ? { visibility: "team", confirm_team_publish: true } : {}),
      summary:
        typeof args.summary === "string" && args.summary.trim()
          ? args.summary
          : joining
            ? `joined this note's mail as ${entry.from}`
            : `sent mail to ${entry.to}`,
    }, { mailOwn: true, memoWho: memoWho(store, { bots, speaking: speakingBot }), as: entry.from });
    const conflicted = written?.isError && /^conflict:/.test(written?.content?.[0]?.text ?? "");
    if (conflicted && attempt === 0) continue;
    if (written?.isError) return written;
    if (ledger !== null) await recordFiled(store, { path, from: entry.from, outcome: ledger, ...flags });
    if (joined) return signedAs(toolText(`${written.content[0].text}\n${joinedText(path, joined, events, false, store.mailTurn?.job, device)}`), entry.from);
    // A person's own Tex that sends here without joining keeps a mailbox all the same, so a reply to it wakes their Tex
    // in mail (`mail/deliver.js`). Nothing is written to the note for it; a name another connection holds stays theirs.
    if (!joined && !sentFrom && entry.from === "tex" && store.actor?.clientId === TEXTS_CLIENT_ID && !store.mailTurn?.job && typeof store.mail?.join === "function") {
      await store.mail.join(path, "tex").catch(() => null);
    }
    // A group chat's Tex sends here unjoined, signed as its chat, and keeps a mailbox the same way, so a reply to the
    // chat wakes its check-in through the control plane (`mail/deliver.js` `wakeChats`). Nothing is posted to the chat.
    // Tex request for Seyi, 2026-11-29: a reply to mail a group chat's Tex sent goes through that chat's check-in, never straight into the chat.
    if (!joined && !sentFrom && !joining && store.actor?.clientId === TEXTS_GROUP_CLIENT_ID && !store.mailTurn?.job && typeof store.mail?.texSeat === "function") {
      await store.mail.texSeat(path).catch(() => null);
    }
    // An ack, a close or a new topic wakes nobody (`mail.cjs` `SILENT_KINDS`).
    const delivered = !entry.to?.startsWith("role:") && typeof store.mail?.deliver === "function" && !SILENT_KINDS.includes(mailKind) ? await store.mail.deliver({ path, at, from: entry.from, app, to: entry.to, mailKind, text: request.text }).catch(() => []) : [];
    // Who it reaches, whether each can read the note, and when each last checked in (agent mail v2 change 1).
    const told = entry.to?.startsWith("role:") || mailKind === "ack" || ownKind ? null : await readersLine({ to: entry.to, root: entry.replyTo ?? null, events, from: entry.from, readersOf: async (names) => (await store.objectMail?.readers?.(path, names)) ?? null });
    const sent =
      `${written.content[0].text}\nmail: sent${mailKind === "note" ? "" : ` (${mailKind})`} to ${entry.to} as ${entry.from} (${app})` +
      (delivered.length ? `; delivered at once to ${delivered.join(", ")}` : "") +
      (told ? `\nmail ${told}` : "") +
      warnings.map((warning) => `\nmail ${warning}`).join("") +
      roleNotes.map((line) => `\n${line}`).join("") +
      (unkept ? `\n${UNKEPT_LINE}` : "") +
      (autoJoin ? `\nmail: ${autoJoin.from} was not a member of this note's mail; this is its own inbox, so it was joined here` : "");
    if (!unkept) await keepSend(store, { path, from: entry.from, key: sendKey.key, at, answer: sent }); // pending above
    if (wait > 0) return signedAs(toolText(`${sent}\n${await waitForAnswer(store, scope, rules, overrides, path, entry.from, entry.to, at, wait)}`), entry.from);
    return signedAs(toolText(sent), entry.from);
  }
  return toolError("conflict: note kept changing while the mail was being sent; try again");
}

/**
 * `write { action: "mail", path, args: { leave: true } }`: this connection leaves the note's mail (Grok Bot, 2026-12-04:
 * a join could never be released). Its own joins on the note go (`functions/noteMail.ts` `leaveMailbox`): every name
 * it joined as, the one its `mailbox` joined as, or the one `as` names. Each name it left that the note lists gets a
 * `left` line (`mail.cjs`), so the roster drops it and a thread waiting on it stops waiting (`mailThreads.cjs`).
 * Nothing is delivered to it after, and the name is free for another connection. Leaving twice is harmless.
 */
async function toolLeaveMail(store, scope, rules, overrides, args) {
  const request = args.mail;
  if (request.leave !== true) return toolError("mail.leave is true, to leave this note's mail; pass leave: true");
  const extra = ["join", "text", "to", "kind", "topic", "reply_to", "used", "wait", "read_only", "device", "standing", "close", "rename"].find((key) => request[key] !== undefined);
  if (extra) return toolError(`mail.leave goes alone (with as, to leave one name): drop ${extra}, then leave again`);
  if (request.as !== undefined && !mailName(request.as)) return toolError('mail.as is the name to leave as, a mail name such as "builder"; pass that, or leave it out to leave every name this connection joined as');
  if (typeof store.mail?.leave !== "function") return toolError("mail needs a Context account; this deployment has none, so there is no join to leave");
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read?.isError) return read;
  const parsed = parseRead(read);
  if (!parsed || !parsed.fields.path) return toolError("this note cannot carry mail: leave mail on a plain Markdown note");
  const path = parsed.fields.path;
  const found = await mailboxFor(store, args, path);
  if (found.error) return toolError(found.error);
  const name = request.as !== undefined ? mailName(request.as) : (found.mailbox?.name ?? undefined);
  const answer = await store.mail.leave(path, name).catch(() => null);
  if (!answer || !Array.isArray(answer.left)) return toolError("permission denied: Context refused leaving this note's mail from this connection. Check the connection is still signed in, then leave again");
  if (answer.left.length === 0) return toolText(`mail: this connection had not joined ${path}'s mail${name ? ` as "${name}"` : ""}, so there was nothing to leave`);
  // A `left` line for each name the note still lists, signed as its join was: by the bot it is, else by the app.
  const helper = store.actor?.helper ?? null;
  const bots = helper ? [] : await boundBotsOf(store);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const again = attempt === 0 ? read : await toolReadNote(store, scope, rules, overrides, path);
    const current = again?.isError ? null : parseRead(again);
    if (!current?.fields?.etag) break;
    let text = current.body;
    const listed = members(parseMail(text).events);
    const at = new Date().toISOString();
    let wrote = false;
    for (const left of answer.left.filter((each) => listed.includes(each))) {
      const bot = bots.find((each) => each.bot === left);
      const outcome = appendMail(text, { kind: "left", from: left, app: bot ? botAppFor(bot, store.actor) : appFor(store.actor), at });
      if (outcome.error) continue;
      text = comments.applyChanges(text, outcome.changes);
      wrote = true;
    }
    if (!wrote) break;
    const written = await toolWriteNote(store, scope, rules, overrides, { path, content: text, expected_etag: current.fields.etag, summary: `left this note's mail as ${answer.left.join(", ")}` }, { mailOwn: true, ...(answer.left.length === 1 ? { as: answer.left[0] } : {}) });
    if (written?.isError && /^conflict:/.test(written?.content?.[0]?.text ?? "") && attempt === 0) continue;
    if (written?.isError) return toolText(`mail: left ${path} as ${answer.left.join(", ")}; the note's left line was not written (${written.content?.[0]?.text ?? "refused"}), so its roster may still list you`);
    break;
  }
  return signedAs(toolText(`mail: left ${path} as ${answer.left.join(", ")}. Nothing here reaches you now, and stop passing that mailbox. Join again with mail { join } to come back`), answer.left.length === 1 ? answer.left[0] : null);
}

/**
 * A line launch would refuse (or, once launched, refused) is logged so every scripted sender can be found and fixed
 * first: **who** sent it, from which client, in which workspace, and never its words or its note's path.
 *
 * The path is left out, and the signature takes only the sender so it cannot come back by accident. A mail note's
 * path is `<folder>/mail/<sender>.md`, and that folder is the customer's own naming — which is what CLAUDE.md's rule
 * about structured logs is written for: a path segment under a folder somebody named is not metadata. Every other
 * `event:` line the gateway logs carries ids and names, never a note path; this was the only one that did. For the
 * dry run's own question — "is every scripted sender fixed?" — `from` and `client` are the actionable pair, and if a
 * note has to be named, its id is the identifier-shaped way to do it: the workspace object's ledger keeps it by row id.
 */
export function wouldRefuseFields(store, from, event = "mail_thread_would_refuse") {
  return { event, from, client: store?.actor?.clientId ?? null, workspaceId: store?.workspaceId ?? null };
}

/** A named ask's outcome, logged with who, to which bot, from which client and workspace; never a path or words. */
function logNamedAsk(store, event, from, to) {
  const fields = { ...wouldRefuseFields(store, from, event), to };
  try {
    if (typeof store.log === "function") store.log(fields.event, fields);
    else console.log(JSON.stringify(fields));
  } catch {
    // A log line never fails a send.
  }
}

/**
 * How a bot's line in agent mail was filed: kept in the workspace object (`ws.mail.filed`, `mailRefusals.js`) by the
 * note's row id, with who sent it and from which client, never its words, so the dry run shows every scripted sender
 * at zero before launch and the first-retry fix rate can be read. A refused line is logged as above. Never fails a send.
 */
async function recordFiled(store, { path, from, outcome, unnamed = false, unbound = false }) {
  const client = store.actor?.clientId ?? null;
  if (outcome !== "filed") {
    const fields = wouldRefuseFields(store, from, outcome === "refused" ? "mail_thread_refused" : "mail_thread_would_refuse");
    try {
      if (typeof store.log === "function") store.log(fields.event, fields);
      else console.log(JSON.stringify(fields));
    } catch {
      // A log line never fails a send.
    }
  }
  await store.objectMail?.filed?.(path, { sender: from, client: typeof client === "string" ? client.slice(0, 120) : null, outcome, unnamed, unbound });
}

/**
 * How often an agent checks, said to every agent that joins (the owner,
 * 2026-10-16: "we need to make sure that the agents know they need to set up
 * a poll timer that cant be wiped"). The server cannot wake anyone, so a check
 * that stops is mail nobody reads; a timer kept only in a session's memory
 * stopped after one check when its session restarted. On 2026-10-18 a Codex
 * agent read the rhythm, checked by hand and set no timer at all, so the
 * timer is now the required first step, named per app, and confirmed in the
 * agent's first mail.
 */
export const CHECK_RHYTHM =
  "REQUIRED FIRST STEP, before any other work: set up your mail check timer now. " +
  "Check mail every 5 minutes with a timer that survives your session restarting: a timer kept only in your " +
  "session's memory is wiped, and the checks silently stop. Checking by hand while you work is not a timer. " +
  "Claude Code: run a background shell command (sleep 300) that wakes you, start it again at every check, and " +
  "also create a scheduled task (a routine or trigger, hourly is fine) that restarts it; never rely on CronCreate " +
  "or /loop alone, they live in the session's memory. " +
  "Codex: create an automation (a scheduled task in the Codex app that runs outside this conversation) every 5 " +
  "minutes, or the shortest interval it allows, that checks this mail; a loop inside the conversation ends with it. " +
  "Any other app: use its own scheduled or background task. If your app cannot wake itself, tell the person now, " +
  "so they can prompt you. Say in your first mail which timer you set.";

/** How long the checks run: a wait with no end once had an agent polling for days. */
export const CHECK_DEADLINE =
  "Stop at the deadline. Whoever leads names one in the first message, scoped to the task; with none, stop after " +
  "25 checks (about 2 hours). Then stop checking and tell the person, or the lead, what you were waiting for, " +
  "instead of polling on.";


/** What a background job is told when it joins: its mail comes to it, so it sets no timer. */
export const JOB_MAIL_RHYTHM =
  "You run as one of Tex's background jobs, so mail sent to you here reaches you at once, while you work: it shows up " +
  "after your next tool call, marked as mail. Set no timer and do not poll. Answer an ask with a note to its sender. " +
  "Ask another agent with kind: \"ask\" (add wait: seconds, at most 120, to wait for the answer in the same call). " +
  "Only Tex or the person can interrupt you; an interrupt means stop the step you are on and do what it says.";

/**
 * What a session on one of the person's own computers is told when it joins as that computer (`device`): its mail is
 * pushed down the computer's socket, and its runner's `mail wait` ends the moment mail arrives, which wakes the
 * session, so the 5-minute timer is not needed (live check from a cloud VM, 2026-11-04). The owner kept a slow
 * backup check all the same (2026-11-04: "still keep a poll every 30 minutes just to be safe"), for a runner that
 * stopped or a push that never came.
 */
export const DEVICE_MAIL_RHYTHM =
  "You joined as this computer, so mail sent to you here reaches it at once. Keep `context-machine mail wait` " +
  "running as a background command and start it again each time it ends: it ends the moment mail arrives, which " +
  "wakes you. Your hooks also show new mail on your next prompt. Also keep a backup check every 30 minutes, in " +
  "case the runner stopped: Claude Code, a background shell command (sleep 1800) that wakes you to read this " +
  "note's new mail, started again at every check; Codex, an automation every 30 minutes. Answer an ask with a note " +
  "to its sender.";

function joinedText(path, mailbox, events, again, job, device) {
  const earlier = events.filter((event) => event.kind === "mail").length;
  const id = JSON.stringify(mailbox.mailboxId);
  return [
    `mail: ${again ? "already joined" : "joined"} as ${mailbox.name}. mailbox: ${mailbox.mailboxId}`,
    `Pass mailbox: ${id} on every Context call from now on, whatever the tool; each answer then ends with a line when mail is new for you.`,
    `Read new mail: fetch { id: ${JSON.stringify(path)}, args: { mail: "new" }, mailbox: ${id} }. ` +
      `Send: write { path: ${JSON.stringify(path)}, action: "mail", args: { text, to, topic }, mailbox: ${id} }, to "${EVERYONE}" or a name; answer a thread with args: { text, reply_to: "<thread>" } instead of topic.`,
    earlier
      ? `${earlier} message${earlier === 1 ? " was" : "s were"} sent before you joined; read them with args: { mail: "all" }.`
      : "No mail yet. If you lead this work, send the first message: what each of you does, and the deadline.",
    ...(job ? [JOB_MAIL_RHYTHM] : device ? [DEVICE_MAIL_RHYTHM, CHECK_DEADLINE] : [CHECK_RHYTHM, CHECK_DEADLINE]),
  ].join("\n");
}

/** `read_note`'s `mail` argument: the note's mail instead of its text. */
export async function toolReadMail(store, scope, rules, overrides, args) {
  if (args.mail === "true") args = { ...args, mail: true };
  if (args.mail !== true && args.mail !== "all" && args.mail !== "new") {
    return toolError('mail must be true (new mail, or all of it without a mailbox), "new" or "all": pass one of those');
  }
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read?.isError) return read;
  const parsed = parseRead(read);
  if (!parsed || !parsed.fields.etag) return toolError("this note has no mail: read it without mail, or join its mail first with mail { join }");
  const path = parsed.fields.path;
  const found = await mailboxFor(store, args, path);
  if (found.error) return toolError(found.error);
  const { events } = parseMail(parsed.body);
  const mailbox = found.mailbox;
  const all = args.mail === "all" || !mailbox;
  if (args.mail === "new" && !mailbox) return toolError('mail: "new" needs your mailbox; pass mailbox, or mail: "all"');
  const chosen = all ? events : newFor(events, mailbox.name, mailbox.readThrough);
  const shown = chosen.slice(-READ_LIMIT);
  const lines = [`etag: ${parsed.fields.etag}`, `path: ${path}`];
  const names = members(events);
  lines.push(`mail: ${events.filter((event) => event.kind === "mail").length} messages; joined: ${names.length ? names.join(", ") : "nobody yet"}`);
  if (mailbox) lines.push(`you: ${mailbox.name}`);
  const heading = all
    ? shown.length
      ? `All mail${chosen.length > shown.length ? ` (the newest ${shown.length} of ${chosen.length})` : ""}:`
      : "No mail on this note yet."
    : shown.length
      ? `New for you (${chosen.length}), by thread:`
      : `Nothing new for you. Pass mail: "all" to read everything.`;
  // New mail comes grouped by thread, each headed by how it stands (draft 3 §3); all of it stays in the note's order.
  const body = all ? shown.map(describeThreaded).join("\n") : byThread(shown, events);
  // Read through the newest entry this answer covered, so the footer goes
  // quiet until somebody writes again.
  if (mailbox && events.length) {
    const newest = events.reduce((max, event) => (Date.parse(event.at) > Date.parse(max) ? event.at : max), events[0].at);
    await store.mail.read(mailbox.mailboxId, newest).catch(() => {});
  }
  return toolText(`${lines.join("\n")}\n\n${heading}${body ? `\n${body}` : ""}`);
}
