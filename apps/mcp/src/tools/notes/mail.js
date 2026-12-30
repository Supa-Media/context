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

import { mailRowsOn } from "../../workspaceStore/mailRows/switch.js";
import mail from "../../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import comments from "../../../../../packages/shared/src/comments.cjs";
import { humanMailUrgentOn, ownerWakeSender, personSend, stageMailWake, stagePersonMail } from "./urgentMail.js";
import { toolError, toolText, writePermissionError } from "../results.js";
import { activityHintOf, withActivityHint } from "../../live/activityHint.js";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";
import { takeRead } from "./readAhead.js";
import { toolWriteNote } from "./write.js";
import { MACHINE_RUN_CLIENT_ID } from "../machineRun.js";
import { botCardOf } from "./botBind.js";
import { speakersOf } from "./botCards.js";
import { followUpRole, roleRecipient } from "./mailRoleTo.js";
import { alsoOfRequest, resolveAlso } from "./mailAlso.js";
import { isDmNote, privateLine, privateOfRequest } from "./mailPrivate.js";
import { botFor, boundBotsOf, seatNoteOf } from "../../mail/boundBot.js";
import { makeMailNote } from "./mailNoteMade.js";
import { botsRootRefusal } from "./botsRoot.js";
import { normalizePath } from "../../notes/paths.js";
import { memoWho } from "../../mail/memo.js";
import { lineKey } from "../../mail/lineKey.js";
import { toolSetMailMemo } from "./mailMemo.js";
import { isMailClose, toolCloseMail } from "./mailClose.js";
import { isMailFeedback, toolGiveFeedback } from "./mailFeedback.js";
import { isArchivedPath } from "../../mail/archive.js";
import { boardSendRefusal, isBoardCall, makeBoardNote, withBoardPruned } from "./mailBoard.js";
import { AGENT_MAIL_NOTE, fileLine, threadLineRequest } from "./mailThread.js";
import { readersLine, unboundSendVerdict, unnamedAskVerdict } from "./mailReaders.js";
import { HEARTBEAT_CLIENT_ID, MAIL_ROSTER_NAMES, isTexOwnClient } from "../../../../../packages/shared/src/texContract/texClients.cjs";
import { UNKEPT_LINE, keepSend, priorSend, sendKeyOf } from "./mailSendKey.js";
import { waitForAnswer } from "./mailWait.js";
import { isOwnInbox, joinedAppOf, notMemberRefusal } from "./mailMember.js";
import { mailAskRefusal } from "../../asks/askPolicy.js";
import { appSigner, isPersonConnection, personThreadRefusal, withSentLine } from "./mailPerson.js";
import { archivedReply } from "./mailArchived.js";
import { ASKS_PERSON, ESCALATION, resolutionOf, AS_SEAT, FOUR_KINDS, REPLIED_TO, fourMessagesOn, personNamed, planLine } from "./fourMessages.js";
import { mailGuard } from "./mailGuard.js";
import { FROM_CONTEXT, humanLine } from "./humanLine.js";
import { AS_IS, MORE, SETTLES, moreMail, stageMore, withLanded } from "./moreLines.js";
import { isPositionMail, sendPositionMail } from "./mailPosition.js";
import { isProjectMail, sendProjectMail } from "./mailProject.js";
import { sendBotPairMail } from "./mailBotPair.js";
import { sendBotGroupMail } from "./mailBotGroup.js";
import { groupMembersOf, isGroupNote } from "../../mail/botGroups.js";
import { sendAreaMail } from "./mailArea.js";
import { toolLeaveMail } from "./mailLeave.js";
import { escalationOf, reachCheck, sendEscalationCopy } from "./mailReachCheck.js";
import { seatedBotVerdict } from "./mailSeatHint.js";
import { joinedText } from "./mailJoinedText.js";
import { conversationSides } from "../../../../../packages/shared/src/texShared/mailConversation.cjs";
export { CHECK_DEADLINE, CHECK_RHYTHM, DEVICE_MAIL_RHYTHM, JOB_MAIL_RHYTHM } from "./mailJoinedText.js";
const { isSettledNote } = mailThreads;
const { EVERYONE, SILENT_KINDS, MAX_USED, appendMail, describeEntry, joinedNames, mailName, parseMail } = mail;

/** The longest an ask's sender may wait for its answer in one call, in seconds. */
export const MAX_ASK_WAIT_S = 120;

/** The app a message is signed with: the connection's client name, and the `@handle` of the person whose it is. */
export function appFor(actor) {
  return mail.appWithOwner(actor?.client, actor?.name) ?? "agent";
}

/**
 * The app a bound bot's line is signed with: the bot's own name, and whose bot it is (`Workhorse · @seyi`), never the
 * app its login connects through (Dev, 2026-11-30: Workhorse's lines read "Claude · @seyi"). The words after a card's
 * " · " are its role (`Tex Quality · Tex reply quality`), left off. Its reads are named the same way (`mail/reads.js`).
 */
export function botAppFor(bot, actor) {
  const name = typeof bot?.name === "string" ? bot.name.split(" · ")[0].trim() : "";
  return (name !== "" ? mail.appWithOwner(name, actor?.name) : null) ?? appFor(actor);
}

/**
 * A sender name for a connection that has not joined and is bound as no bot: its app, as a name. The app's name is
 * what the client asserted, so a roster name (`tex`, `advisor`) is only Tex's own clients'; any other is "agent".
 * A check-in answers what a position Tex holds was sent (`workspaceStore/texInbox.js`), as the Tex its person texts.
 */
function unjoinedName(actor) {
  if (actor?.clientId === HEARTBEAT_CLIENT_ID) return "tex";
  const name = mailName(actor?.client);
  if (name === null || name === undefined) return "agent";
  return MAIL_ROSTER_NAMES.includes(name) && !isTexOwnClient(actor?.clientId) ? "agent" : name;
}

/** Who is in the note's mail now: joined, and not left since (`mail.cjs` `joinedNames`). */
export function members(events) {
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
export async function mailboxFor(store, args, path) {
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
 * `write_note`'s `mail` argument: join, or send one message. A bot that holds one seat and names a note after itself in
 * another folder's mail writes in the note named for its seat (`mail/boundBot.js` `seatNoteOf`), and is told where.
 */
export async function toolMailNote(store, scope, rules, overrides, args, session = null) {
  // `private: true`: a DM to one bot by name, in the pair note (SUPA-234, `mailPrivate.js`), checked before routing.
  const dm = privateOfRequest(args);
  if (dm.error) return toolError(dm.error);
  args = dm.args;
  // `also`: the other positions one line is owed by (SUPA-234, `mailAlso.js`), checked before it is routed anywhere.
  const also = alsoOfRequest(args);
  if (also.error) return toolError(also.error);
  args = also.args;
  // Position mail (SUPA-234, `mailPosition.js`): a line to `inbox/mail/direct`, or a reply by an ask's reference.
  if (isPositionMail(args)) return await sendPositionMail(store, scope, rules, overrides, args, (ready) => mailNoteAt(store, scope, rules, overrides, ready, session));
  // Project mail (`mailProject.js`): to `project:<id>`, or unaddressed in a project's `mail.md`: to its owner position.
  if (isProjectMail(args)) return await sendProjectMail(store, args, (ready) => mailNoteAt(store, scope, rules, overrides, ready, session));
  // Areas take no mail (`mailArea.js`; Dev2, 2026-12-16): a line in an area's mail goes to a position, a bot, a routine's
  // own note or the note its thread moved to, or is refused with where to write instead.
  const areaSent = await sendAreaMail(store, scope, rules, overrides, args, (moved) => toolMailNote(store, scope, rules, overrides, moved, session));
  if (areaSent !== null) return areaSent;
  // Bot-to-bot mail (`mailBotPair.js`): one note per pair of bots, whichever half's path the sender names.
  // Three or more, bots and people (`mailBotGroup.js`): one named group note, started with its name and members.
  const groupSent = await sendBotGroupMail(store, scope, rules, overrides, args, (ready) => mailNoteAt(store, scope, rules, overrides, ready, session));
  if (groupSent !== null) return groupSent;
  const pairSent = await sendBotPairMail(store, scope, rules, overrides, args, (ready) => mailNoteAt(store, scope, rules, overrides, ready, session));
  if (pairSent !== null) return args.mail?.private === true && !pairSent.isError ? withActivityHint(toolText(`${pairSent.content[0].text}\n${privateLine(args.mail.to)}`), activityHintOf(pairSent)) : pairSent;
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
 * `result` marked with the mail name its line was signed as, so the agents-active row and its caret show the bot that
 * sent it, never the person whose grant carried it (`live/activityBot.js` `as`; Seyi, 2026-12-05).
 */
export function signedAs(result, from) {
  return typeof from === "string" && from !== "" && result && !result.isError ? withActivityHint(result, { as: from }) : result;
}

async function mailNoteAt(store, scope, rules, overrides, args, session = null) {
  if (!args.mail || typeof args.mail !== "object" || Array.isArray(args.mail)) {
    return toolError('mail must be an object: pass { join: "name" } to join, or { text, to, topic } to send');
  }
  // A thread's close (`close: "t_8f2"`) or rename is a line in that thread, sent like any other (`mailThread.js`).
  const asLine = threadLineRequest(args.mail);
  if (asLine.error) return toolError(asLine.error);
  const sentRequest = asLine.request;
  let request = sentRequest;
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
  if (isMailClose(request)) return toolCloseMail(store, scope, rules, overrides, args, { send: (line) => mailNoteAt(store, scope, rules, overrides, line, session) });
  if (isMailFeedback(request)) return toolGiveFeedback(store, scope, rules, overrides, args);
  // `{ leave: true }`: this connection leaves the note's mail (`toolLeaveMail`).
  // `leave: false` is no leave: a client that fills every field it is shown sends it beside a join.
  if (request.leave !== undefined && request.leave !== false) return toolLeaveMail(store, scope, rules, overrides, args);
  const joining = request.join !== undefined;
  if (joining && request.text !== undefined) return toolError("mail takes join or text, not both");
  if (!joining && typeof request.text !== "string" && !(request.kind === "accept" && request.text === undefined && fourMessagesOn(store.env))) return toolError('mail.text is required to send; or pass mail: { join: "name" } to join');
  // `device`: this session runs on one of the person's own computers (a cloud VM's Claude Code, `pair_device`), so its
  // mail is pushed down that computer's socket the moment it is sent. The control plane checks it is theirs and live.
  const device = request.device === undefined ? undefined : typeof request.device === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(request.device) ? request.device : null;
  if (device === null) return toolError("mail.device is not a device id: run `context-machine status --json` and pass the device id it names");
  if (device !== undefined && !joining) return toolError("mail.device goes with join: drop device, or add join");
  // An approval is an ask for a yes (`mail.cjs` `approvalOf`), so it needs no `kind` beside it, and somebody to give it.
  if (request.approval !== undefined && typeof request.approval !== "boolean") return toolError("mail.approval is true or left out");
  const approval = request.approval === true;
  if (approval && (joining || (request.kind !== undefined && request.kind !== "ask"))) return toolError('mail.approval goes with text and kind "ask"');
  if (approval && (request.to === undefined || request.to === EVERYONE)) return toolError("mail.approval needs mail.to: name whose yes you need");
  const passedKind = approval ? "ask" : request.kind;
  // Every line is an Ask, an Answer, an Accept or an Update (`fourMessages.js`), but where it settles by itself.
  const four = !joining && args[AS_IS] !== true && fourMessagesOn(store.env);
  const sentKind = passedKind === undefined || (four && FOUR_KINDS.includes(passedKind)) ? "note" : passedKind;
  let mailKind = sentKind;
  // `close` and `topic` lines come only from `close` and `rename` (`mailThread.js`), never from a kind a caller names.
  const ownKind = asLine.request !== args.mail;
  if (!joining && !["note", "ask", "interrupt", "ack"].includes(mailKind) && !ownKind) return toolError(fourMessagesOn(store.env) ? 'mail.kind is "ask", "answer", "accept" or "update"; pass one of those' : 'mail.kind must be "note", "ask", "interrupt" or "ack"; pass one of those');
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
  const escalation = escalationOf(request);
  if (escalation.error || (joining && escalation.reason !== null)) return toolError(escalation.error ?? "mail.escalation goes with text, not with join");

  let owner = null;
  if (request.urgent === true && mailKind === "ask" && !store.actor?.helper && !(await boundBotsOf(store)).length) {
    owner = await ownerWakeSender(store, session, args);
    // With automatic urgent on, a person's send to any bot they can mail is urgent anyway (SUPA-267), so urgent:true
    // outside the owner path is no longer refused: it takes the person path below, or goes as normal mail.
    if (!owner && !humanMailUrgentOn(store.env)) return toolError("refused: send urgent mail only to your managed bot in its own mail note under your handle.");
  }
  store.actLaps?.lap("ready");
  let boardMade = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // What the line is follows from the note as it stands, so a second try reads it again.
    request = sentRequest;
    mailKind = sentKind;
    // A caller that has just read it hands it on (`readAhead.js`); a note changed since is a conflict, read afresh here.
    let read = (attempt === 0 ? takeRead(store, args.path) : null) ?? (await toolReadNote(store, scope, rules, overrides, args.path));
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
    let plans = null; // who sends, as `fourMessages.js` takes it, for the lines that ride with this one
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
    // An escalation past the sender's manager, whose copy goes to that manager once the line is written (`mailReachCheck.js`).
    let escalationCopy = null;
    let refiled = false; // an archived thread's plain note, kept for everyone and delivered to nobody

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
      // Joining writes a line in the note, so a note this connection only reads is refused before a mailbox is made.
      if (store.readOnlyAt?.(path) === true) return writePermissionError("write destination");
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
      if (already) return signedAs(toolText(joinedText(path, joined, events, true, store.mailTurn?.job, device, store.explicitToolContract?.next)), name);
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
      // With new Agent Mail on, the app's lines are signed `@handle` and people's mail is held to its rules.
      const live = mailRowsOn(store.env);
      const from = helper ? helper.mail : (owner ?? speaking.bot?.bot ?? joinedAs ?? (live ? appSigner(store, { bots, helper }) : null) ?? unjoinedName(store.actor));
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
      if (prior.repeat) return withSentLine(signedAs(toolText(prior.repeat), from), store, { path, at: prior.at, text: () => text });
      unkept = prior.unkept === true;
      // The board takes announcements and FYIs only, at team, with no personal data or secrets (`mailBoard.js`).
      const offBoard = boardSendRefusal({ path, visibility: boardMade ? "team" : parsed.fields.visibility, to: request.to === undefined ? EVERYONE : (mailName(request.to) ?? String(request.to)), mailKind, text: request.text });
      if (offBoard) return toolError(offBoard);
      let to = EVERYONE;
      // A position conversation (`inbox/mail/direct/pos-A--pos-B.md`): its two sides are positions, and a person there is
      // signed by their `@handle`, which `to` could not name (`mailName` drops the `@`, and no bot card answers to it):
      // a bot's `to: "@seyi"` was refused as "nobody joined this note's mail as" (Grok Bot, 2026-12-23). The handle, with
      // or without its `@`, names that person's side, as `role:pos-N` does.
      const sides = conversationSides(events, path);
      let asked = request.to;
      if (sides !== null && typeof asked === "string" && asked.trim() !== EVERYONE) {
        const person = sides.personSide(asked);
        if (person !== null) asked = person;
      }
      const asksPerson = args[ASKS_PERSON] ?? (four && sides === null && AGENT_MAIL_NOTE.test(path) ? personNamed(asked, { events, members: isGroupNote(path) ? groupMembersOf(parsed.body) : [] }) : null);
      if (asksPerson !== null) asked = undefined;
      if (asked !== undefined && asked !== EVERYONE) {
        to = mailName(asked);
        const names = addressable(events);
        const resolved = await roleRecipient(store, asked, to, names, AGENT_MAIL_NOTE.test(path));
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
          const own = accepted && (await isOwnInbox(store, path, to, { text }));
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
              (sides !== null ? ` In this conversation the other side is ${sides.pair.map((id) => `"role:${id}"`).join(" or ")}.` : "") +
              ` A line to "${EVERYONE}" is a note nobody owes an answer, so it asks nobody: to ask one reader, name one who is in this mail` +
              (names.length ? ` (${names.join(", ")})` : "") +
              `, a bot by its mail name, or have them join this note's mail first`
          );
        }
      }
      if (owner && to !== request.to) return toolError("refused: urgent recipient changed.");
      const person = isPersonConnection(store, { bots, helper });
      const own = speakingBot === null && helper === null && typeof store.actor?.userId === "string" && store.actor.clientId !== TEXTS_GROUP_CLIENT_ID;
      const planning = { events, path, from, names: own ? speakersOf(store) : [], bot: helper ? helper.bot : (speakingBot?.bot ?? null), person };
      plans = planning;
      // Internal only. Recheck on every write retry, including a concurrent answer.
      const turn = args.mail[ESCALATION];
      const resolution = turn && ownKind && mailKind === "close" ? resolutionOf(events, path, args.mail.close, turn) : null;
      const plan = resolution ?? (four ? await planLine(store, { ...planning, kind: passedKind, mailKind, text: request.text, to, named: asked !== undefined, replyTo, cant: request.cant === true || request.decline === true, closing: ownKind && mailKind === "close", asksPerson, asSeat: args[AS_SEAT] ?? null, repliedTo: args[REPLIED_TO] ?? null }) : null);
      if (plan?.error) return toolError(plan.error);
      if (plan !== null) {
        mailKind = plan.mailKind;
        if (plan.to !== undefined) to = plan.to;
        request = { ...request, text: plan.text ?? request.text ?? "", kind: mailKind, ...(plan.to === undefined ? {} : { to }) };
        if (plan.said) warnings.push(plan.said);
      }
      // In a bot's or an area's mail (`<folder>/mail/<sender>.md`) an agent says what each answer used, every time, so
      // the week is logged and shown on every line (Dev2, 2026-11-26: "make sure you log how much usage its used and
      // showing it for sure, this is crucial"). A person's own lines carry none.
      if (used === null && !from.startsWith("@") && AGENT_MAIL_NOTE.test(path)) {
        return toolError(`mail.used is required in this mail: say the share of your weekly usage this work took, a whole percent from 0 to ${MAX_USED} (0 when it took next to none), then send again`);
      }
      const refused = mailGuard({ events, from, to, mailKind, role: store.mailTurn?.role ?? null, now: Date.now(), settles: args[SETTLES] === true || plan?.answer !== undefined || plan?.accepted === true, replyTo });
      if (refused) return toolError(refused);
      const unnamed = plan?.asks !== undefined ? null : unnamedAskVerdict({ mailKind, to, replyTo });
      if (unnamed?.error) return toolError(unnamed.error);
      if (unnamed?.warn) {
        warnings.push(unnamed.warn);
        flags.unnamed = true;
      }
      if (flags.unnamed || flags.unbound) logNamedAsk(store, flags.unnamed ? "mail_unnamed_ask_would_refuse" : "mail_unbound_send_would_refuse", from, to);
      // A thread is one level deep, as in Slack: answering a reply threads under the message it answered. In agent mail
      // a new line opens a thread with a topic, and a bot's line with neither is refused with the fix (`mailThread.js`).
      const bot = helper !== null || speakingBot !== null;
      const line = { events, path, from, mailKind, text: request.text, topic: request.topic, standing: request.standing === true, replyTo, bot, tex: isTexOwnClient(store.actor?.clientId), subjects: live };
      let filed = fileLine(line);
      // A thread closed for a week is in the archive: a reply to it opens a new one with its subject (`mailArchived.js`).
      const moved = live && filed.unknown ? await archivedReply(store, scope, rules, overrides, line) : null;
      if (moved) filed = moved.filed;
      // A bot's plain note on an archived thread would open a new one to its reader, which is an ask: it is kept for
      // everyone instead, and delivered to nobody (SUPA-459).
      refiled = Boolean(moved) && !filed.replyTo && bot && mailKind === "note" && request.also === undefined && !from.startsWith("@");
      if (refiled) to = EVERYONE;
      if (moved?.said) warnings.push(moved.said);
      if (filed.refused) await recordFiled(store, { path, from, outcome: "refused" });
      if (filed.error) return toolError(filed.error);
      if (bot && !from.startsWith("@") && AGENT_MAIL_NOTE.test(path)) ledger = filed.wouldRefuse ? "would_refuse" : "filed";
      const root = filed.replyTo;
      // A person renames a thread of their own mail only (`mailPerson.js`). Whoever may edit the note may close one in it
      // (Seyi, 2026-12-22, `docs/decisions/note-mail-rows.md`).
      if (live && mailKind === "topic" && ownKind && isPersonConnection(store, { bots, helper })) {
        const notTheirs = await personThreadRefusal(store, { path, events, root, from });
        if (notTheirs) return toolError(notTheirs);
      }
      if (root && request.to === undefined && !SILENT_KINDS.includes(mailKind)) {
        const current = await followUpRole(store,events,from,root);
        if (current?.error) return toolError(current.error);
        if (current) to = current.mail;
      }
      // A position conversation: a reply there that is an ask and names nobody asks the other side, so it is kept as
      // `to role:<them>` rather than to everyone, which asks nobody (Seyi, 2026-12-23).
      if (sides !== null && root && request.to === undefined && mailKind === "ask") {
        const other = sides.otherSideOf(from);
        if (other !== null) to = other;
      }
      // The workspace's asks policy (`asks/askPolicy.js`): an ask's thread closes, and an approval is answered, by whom it allows.
      const speaker = helper ? helper.bot : (speakingBot?.bot ?? null);
      const notAllowed = plan?.mailKind === "close" ? null : await mailAskRefusal(store, { events, root, mailKind, reason: args.mail.reason, actor: { bot: speaker, person: store.actor?.userId ?? null, names: speaker === null ? [from, ...speakersOf(store)] : [] } });
      if (notAllowed) return toolError(notAllowed);
      // Who a bot may mail (Dev2, 2026-12-16; `organization/policies/company/mail.md`): the org chart and the policy note, read now.
      const reach = await reachCheck(store, { bot: helper ? helper.bot : (speakingBot?.bot ?? null), to, events, root, escalation: escalation.reason });
      if (reach.error) return toolError(reach.error);
      if (reach.warn) warnings.push(reach.warn);
      escalationCopy = reach.copy ?? plan?.copy ?? null;
      // A new line to a bot by name when the chart seats it is refused, naming its position and the call (SUPA-275,
      // `mailSeatHint.js`); with CONTEXT_MAIL_SEAT_REFUSE=off it is sent with that as a hint.
      // A private DM (`mailPrivate.js`) is the one new named line to a seated bot that goes: chosen out loud, between two bots.
      const seated = request.private === true && isDmNote(path) ? null : await seatedBotVerdict(store, { bot: helper ? helper.bot : (speakingBot?.bot ?? null), to, root });
      if (seated?.error) return toolError(seated.error);
      if (seated?.warn) warnings.push(seated.warn);
      // The other positions this line is owed by, each read from the live chart as `to` was (`mailAlso.js`).
      const alsoTo = await resolveAlso(store, request.also, { to, names: addressable(events), folder: AGENT_MAIL_NOTE.test(path), silent: SILENT_KINDS.includes(mailKind) });
      if (alsoTo.error) return toolError(alsoTo.error);
      // Each other position is held to who this bot may mail, as `to` was above.
      for (const other of alsoTo.also) {
        const reached = await reachCheck(store, { bot: helper ? helper.bot : (speakingBot?.bot ?? null), to: other, events, root, escalation: escalation.reason });
        if (reached.error) return toolError(`${other}: ${reached.error}`);
        if (reached.warn) warnings.push(reached.warn);
        if (reached.copy && !escalationCopy) escalationCopy = reached.copy;
      }
      // Last, so a line that would be refused anyway is not read first: a person reads this one (`humanLine.js`).
      const human = await humanLine(store, scope, rules, overrides, { request, bot: planning.bot, to, asks: plan?.asks, reader: plan?.reader, mailKind, root, events, fromContext: args[FROM_CONTEXT] === true || args[AS_IS] === true || isTexOwnClient(store.actor?.clientId) });
      if (human.error) return toolError(human.error);
      entry = { kind: "mail", from, app, to, text: filed.text, mailKind, ...(plan?.answer === undefined ? {} : { answer: plan.answer }), ...(plan?.accepted === true ? { accepted: true } : {}), ...(plan?.asks === undefined ? {} : { asks: plan.asks }), ...(request.approval === true && !four ? { approval: true } : {}), ...(alsoTo.also.length ? { also: alsoTo.also } : {}), ...(used === null ? {} : { used }), ...(root === null ? {} : { replyTo: root }) };
    }

    const at = new Date().toISOString();
    const joinedFirst = autoJoin === null ? null : appendMail(text, { ...autoJoin, at });
    const base = joinedFirst === null || joinedFirst.error ? text : comments.applyChanges(text, joinedFirst.changes);
    const outcome = appendMail(base, { ...entry, at });
    if (outcome.error) return toolError(outcome.error);
    // The other threads a bulk close ends in this note, in the same save (`moreLines.js`).
    const more = joining ? null : await moreMail(base, args[MORE], { plan: four ? (line) => planLine(store, { ...plans, ...line }) : null, request, events, path, entry, at, bot: helper !== null || speakingBot !== null, tex: isTexOwnClient(store.actor?.clientId), subjects: mailRowsOn(store.env) });
    const next = comments.applyChanges(base, [...outcome.changes, ...(more?.changes ?? [])]);
    // Sizes only, logged before the write so a call the isolate's memory limit kills still says how big its note was
    // (`projects/context-mcp-memory`, 2026-12-05).
    if (!joining && !unkept) await keepSend(store, { path, from: entry.from, key: sendKey.key, at });
    console.log(JSON.stringify({ event: "mail_write_sizes", workspace: store.workspaceId ?? null, note_chars: text.length, events: events.length, attempt }));
    let appReplyToBot = false;
    if (!joining) {
      // A person's own send to a bot with a card here is urgent, with no toggle (SUPA-267 rule 2). So is what they type
      // in the app to a position, for whichever bot holds it when the line lands (`mailUrgency.js`).
      const typed = appSigner(store, { bots, helper }) === entry.from;
      const person = !owner && personSend(store, { bots, helper, speakingBot }) && typeof entry.to === "string" && entry.to !== EVERYONE && (entry.to.startsWith("role:") ? typed : typeof (await botCardOf(store, entry.to, { byMail: true }).catch(() => null))?.path === "string");
      // Reuse the resolved card. If urgent mail is off, keep the sequential path without another lookup.
      appReplyToBot = typed && person && !!entry.replyTo && entry.to !== "tex" && !entry.to.startsWith("role:");
      const staged = stageMailWake(store, { path, at, entry, request, events, speakingBot, owner, person, typed });
      // An owner's send that can't be urgent is not sent, so nothing else is staged for it first. Any other asks both at once.
      if (owner && !(await staged).staged) return toolError("Urgent delivery unavailable. No ask sent.");
      const [wake] = await Promise.all([staged, stagePersonMail(store, { path, at, entry, bots, helper, speakingBot })]);
      if (wake.warning) warnings.push(wake.warning);
      await stageMore(store, more, { path, bots, helper, speakingBot });
    }
    store.actLaps?.lap("checks");
    const written = await toolWriteNote(store, scope, rules, overrides, {
      path,
      content: next,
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
    // A write that met another's change goes round again: its second round gets a lap of its own (step 1, SUPA-430).
    store.actLaps?.lap(attempt === 0 ? "write" : "write_again");
    const conflicted = written?.isError && /^conflict:/.test(written?.content?.[0]?.text ?? "");
    if (conflicted && attempt === 0) continue;
    if (written?.isError) return written;
    if (ledger !== null) await recordFiled(store, { path, from: entry.from, outcome: ledger, ...flags });
    if (joined) return signedAs(toolText(`${written.content[0].text}\n${joinedText(path, joined, events, false, store.mailTurn?.job, device, store.explicitToolContract?.next)}`), entry.from);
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
    // A bot's settled note is delivered to nobody, so it wakes no session, machine or Tex (SUPA-459).
    const sentEvents = (helper !== null || speakingBot !== null) && mailKind === "note" ? parseMail(next).events : [];
    const settled = isSettledNote(sentEvents, sentEvents.find((event) => event.kind === "mail" && event.at === at && event.from === entry.from), path);
    const delivery = !settled && !refiled && !entry.to?.startsWith("role:") && typeof store.mail?.deliver === "function" && !SILENT_KINDS.includes(mailKind)
      ? store.mail.deliver({ path, at, from: entry.from, app, to: entry.to, mailKind, text: request.text, key: await sentKey(next, at, entry) }).catch(() => [])
      : null;
    // A named bot's receipt reads just that bot. Start the informational read while delivery runs,
    // then wait for both before keeping or returning the answer. Tex depends on the actual wake result.
    const readers = async (names) => (await store.objectMail?.readers?.(path, names)) ?? null;
    const readerLookup = delivery && appReplyToBot && mailKind !== "ack" && !ownKind ? readers([entry.to]).catch(() => null) : null;
    const delivered = delivery === null ? [] : await delivery;
    const told = entry.to?.startsWith("role:") || mailKind === "ack" || ownKind ? null : await readersLine({
      to: entry.to, root: entry.replyTo ?? null, events, from: entry.from, texStarted: delivered.includes("tex"),
      personal: store.actor?.workspaceKind === "personal", readersOf: readerLookup === null ? readers : () => readerLookup,
    });
    const copied = escalationCopy ? await sendEscalationCopy((next) => toolMailNote(store, scope, rules, overrides, next, session), { copy: escalationCopy, path, as: helper ? undefined : (speakingBot?.bot ?? undefined) }) : null;
    if (copied) roleNotes.push(copied);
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
    return withLanded(withSentLine(signedAs(toolText(sent), entry.from), store, { path, at, text: () => next }), more);
  }
  return toolError("conflict: note kept changing while the mail was being sent; try again");
}

/** The digest of the line just written, read back as the note's parser reads it (`mail/lineKey.js`). */
async function sentKey(noteText, at, entry) {
  const line = parseMail(noteText).events.findLast((event) => event.kind === "mail" && event.at === at && event.from === entry.from && event.to === entry.to);
  return line === undefined ? undefined : lineKey(line);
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
