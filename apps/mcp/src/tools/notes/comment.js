/**
 * `write_note`'s `comment` argument: add a comment thread, reply, resolve,
 * reopen or delete, without the caller rewriting the note.
 *
 * Delete is an agent taking back its own words: the latest comment signed with
 * this connection's name in that thread, and the whole thread when that
 * comment started it. People's comments are deleted in the app, by their
 * author or a workspace owner; an agent has no owner's reach here.
 *
 * Comments live in the note's own file (`packages/shared/src/comments.cjs` has
 * the format and the reasons). An agent could maintain that block by hand with
 * an ordinary `write_note`, and nothing stops it; this is the path that gets it
 * right every time, because the gateway places the anchor and writes the log
 * line itself.
 *
 * Two things are decided here and not by the caller:
 *
 *  - **Who wrote it.** A connection bound as a bot (`manage area { bind_bot }`)
 *    signs as that bot's own name ("Steve Jobs", "Grok Bot"), the identity its
 *    mail uses; `comment.as` names which bot when the connection is bound as
 *    several, and in a bot's own folder it is that bot without it. A bot's
 *    helper signs as its bot. Any other connection signs as the person it is
 *    for, "@seyi", exactly as the presence caret names it, never with its client
 *    name ("Claude", "Cursor"; Seyi, 2026-12-05, following #280). Either way the
 *    name is the gateway's word, never free text: `as` only picks among the bots
 *    this connection is bound as (or its own person's bot cards), and the person
 *    is the session's own `@handle`, so an agent cannot post as another person or
 *    as a bot it is not (Seyi, 2026-12-03: "bots aren't commenting as their
 *    identity and instead commenting as their models ... i need pictures and
 *    names").
 *  - **Everything else about the write.** The new text goes through
 *    `toolWriteNote` unchanged, so visibility, encryption, collaboration merge,
 *    the activity line and the presence broadcast are the same as any edit.
 *    Commenting therefore needs write access to the note, which is the default
 *    Dev2 chose (2026-09-27).
 */

import comments from "../../../../../packages/shared/src/comments.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import areaRoutines from "../../../../../packages/shared/src/areaRoutines.cjs";
import htmlMocks from "../../../../../packages/shared/src/htmlMocks.cjs";
import mockPins from "../../../../../packages/shared/src/mockPins.cjs";
import { isDrawingPath } from "../../../../../packages/drawings/src/excalidraw.js";
import { toolError, toolText } from "../results.js";
import { normalizePath } from "../../notes/paths.js";
import { isSheetPath } from "../../sheets/csv.js";
import { toolReadNote } from "./read.js";
import { toolCommentSheet } from "./sheetComment.js";
import { toolWriteNote } from "./write.js";
import { MORE, withLanded } from "./moreLines.js";
import { boundBotsOf, botFor } from "../../mail/boundBot.js";
import { botCards, speakersOf } from "./botCards.js";
import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { answeredComment, delegateAuthor, followComments, FOLLOW_ACTIONS, refusedMention, refusedResolve, withMentions } from "./commentPeople.js";

const { cardName, cardOwner, findBotCard, handleOf } = botFolders;
const { addThread, appendEvent, applyChanges, deleteComment, parseComments, sanitizeAuthor } = comments;
const { mailName } = mail;
const { botShortName } = areaRoutines;

const ACTIONS = new Set(["add", "reply", "resolve", "reopen", "delete"]);

/**
 * The author written into the log for a connection bound as no bot: the person it is for, "@seyi", never the app it
 * came through (Seyi, 2026-12-05, following #280: an unbound connection shows as its person everywhere, comments
 * included). Never taken from arguments: `actor.name` is the person's own personal workspace's `@handle`, which the
 * gateway's session derives (`texContract/identity.cjs` `personalNameFor`), not the name the client registered. Tex is
 * a bot of its own and keeps its name. With no person to name (a system job), "An agent".
 */
export function commentAuthor(actor) {
  const client = typeof actor?.client === "string" ? actor.client.trim() : "";
  if (client === "Tex" || client === "Texts (iMessage)") return "Tex";
  const person = personHandle(actor?.name);
  return person ?? "An agent";
}

/** The name an unbound connection signed with before it signed as its person ("Cursor"), so it can take those back. */
export function commentClientName(actor) {
  if (actor?.client) return agentName(actor.client);
  return commentAuthor(actor);
}

/** `@handle` when `name` is one, else null. */
function personHandle(name) {
  if (typeof name !== "string") return null;
  const handle = name.trim();
  return /^@[a-z0-9][a-z0-9_.-]{0,63}$/i.test(handle) ? sanitizeAuthor(handle) : null;
}

/** The short name of the bot card `asked` names among the connection's own person's bots, or null. */
async function ownBotCard(store, asked) {
  try {
    // `name` and `owners` let `botCards` read this person's card at its own path: a tool call's store has no
    // `treeEntries` (orient's does), so without them nothing is listed and every `as` falls back to the person.
    const cards = await botCards(store, { name: asked, owners: speakersOf(store) });
    const found = findBotCard(cards, mailName(asked), { speaker: speakersOf(store) });
    if (!found?.card) return null;
    const mine = new Set(speakersOf(store).map((handle) => handleOf(handle)));
    if (!mine.has(cardOwner(found.card))) return null;
    const full = String(cardName(found.card) ?? "").replace(/^[@\s]+/, "").trim();
    return full === "" ? null : (botShortName(full) ?? full);
  } catch {
    return null;
  }
}

/**
 * Who signs this write: `{ author, client }`, or `{ error }`. A connection bound as a bot signs as the bot's name (the
 * `name` it was bound with, the same word a delegate's reply is signed with: `delegateAuthor`); `client` is the name
 * it signed with before, so a bot can still take back an old comment of its own. A helper signs as its bot; a
 * connection bound as no bot signs as its person ("@seyi"); if such a connection passed `as`, the answer says nothing
 * was bound, so the agent learns why it is not signed as the bot. Signed as its person, a connection may take back
 * that person's own comment: it is the person's grant, acting for them. Which bot: `as`, else the bot whose folder the note is in, else its one bot
 * (`botFor`, as mail does it).
 */
export async function commentSigner(store, path, request, args = {}) {
  const client = commentClientName(store.actor);
  const person = commentAuthor(store.actor);
  const asked = request?.as ?? args?.as;
  if (asked !== undefined && !mailName(asked)) return { error: `comment.as is the bot this comment is from, as a mail name such as "grok-bot"; pass that, then comment again` };
  if (store.actor?.helper) return helperSigner(store.actor.helper, client, person);
  const bots = await boundBotsOf(store).catch(() => []);
  const speaking = botFor(bots, { path, named: asked === undefined ? null : mailName(asked) });
  if (speaking.error) return { error: `refused: ${speaking.error}, then comment again` };
  if (speaking.bot === undefined) {
    // Not bound here, but `as` names a bot card of the connection's own person: the connection is that person's, so it
    // may sign as their bot (an unbound `grok-bot` resolving a thread reads "Grok Bot", not "Cursor").
    const own = asked === undefined ? null : await ownBotCard(store, asked);
    if (own !== null) return { author: sanitizeAuthor(own), client };
    const hint = asked === undefined ? null : `this connection isn't bound as a bot here, so this is signed ${person}. If you are ${asked}, run manage area { bind_bot: "<your name>" } from your main chat, then comment again`;
    return { author: person, client, hint };
  }
  // The short name the activity line and the live caret show (`Pablo · Social Strategist` → `Pablo`).
  const full = String(speaking.bot.name ?? "").replace(/^[@\s]+/, "").trim();
  const name = full === "" ? "" : (botShortName(full) ?? full);
  return name === "" ? { author: person, client } : { author: sanitizeAuthor(name), client };
}

/** A bot's helper signs as its bot, by the bot's short name ("Grok Bot"), the name its activity shows (Seyi, 2026-12-05). */
function helperSigner(helper, client, person) {
  const full = String(helper?.botName ?? "").replace(/^[@\s]+/, "").trim();
  const name = full === "" ? "" : (botShortName(full) ?? full);
  return name === "" ? { author: person, client } : { author: sanitizeAuthor(name), client };
}

/**
 * An agent's name, which may never read as a person's.
 *
 * The console tells a person from an agent by the `@` alone — `isPerson` in
 * `comments/model.ts` is `author.startsWith("@")`, and it draws a person's
 * circle with no "agent" tag. **The name signed here is the connection's
 * client name, and that is client-asserted**: RFC 7591 registration is
 * unauthenticated by construction (`adminFns/census.ts` says so at length), so
 * a client can call itself `@dev2` and every line it wrote would read as that
 * person's, to the people in the margin and to the next agent that reads the
 * note. So a leading `@` is removed here, where the agent's name is decided.
 *
 * This is the half a gateway can hold. The block is plain Markdown in the
 * note, by design (non-negotiable #3), so anybody who may write the note may
 * also type any line into it by hand — including one that looks like a
 * colleague's. The audit trail, not the note, is where authorship is a claim
 * the product makes.
 */
function agentName(raw) {
  // The emptiness test is on the stripped name rather than on what
  // `sanitizeAuthor` returns for nothing, so this does not depend on that
  // function's choice of word for an anonymous author.
  const bare = String(raw ?? "").replace(/^[@\s]+/, "").trim();
  return bare ? sanitizeAuthor(bare) : "An agent";
}

/**
 * Split `read_note`'s answer into its header fields and the note text.
 *
 * Reading through `toolReadNote` rather than beside it is deliberate: that
 * function is where visibility, forwarding, moves, encryption and the
 * collaboration document are resolved at equal cost for every refusal, and a
 * second reader here would be a second opinion about all of it.
 */
export function parseRead(result) {
  const text = result?.content?.[0]?.text;
  if (typeof text !== "string") return null;
  const split = text.indexOf("\n\n");
  if (split === -1) return null;
  const fields = {};
  for (const line of text.slice(0, split).split("\n")) {
    const colon = line.indexOf(": ");
    if (colon > 0) fields[line.slice(0, colon)] = line.slice(colon + 2);
  }
  return { fields, body: text.slice(split + 2) };
}

/**
 * The activity line. It names the act and never the quoted words: the feed
 * describes what changed, and the note's own text stays in the note.
 */
function summaryFor(action) {
  if (action === "add") return "commented on this note";
  if (action === "reply") return "replied to a comment";
  if (action === "resolve") return "resolved a comment";
  if (action === "delete") return "deleted a comment";
  return "reopened a comment";
}

/** The other replies of one save, `{ thread, text }` each, all by one author: `{ changes, threads, at }` (`moreLines.js`). */
function moreReplies(text, asked, author) {
  const at = new Date().toISOString();
  const all = asked.map(({ thread, text: body }) => ({ thread, outcome: appendEvent(text, { thread, kind: "comment", author, body, at }) }));
  const gone = all.filter((each) => each.outcome.error === undefined);
  return { changes: gone.flatMap((each) => each.outcome.changes), threads: gone.map((each) => each.thread), at: all.map((each) => (each.outcome.error === undefined ? at : null)) };
}

export async function toolCommentNote(store, scope, rules, overrides, args) {
  const request = args.comment;
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return toolError("comment must be an object: { action, quote | thread, text }");
  }
  if (args.content !== undefined) {
    return toolError("pass content or comment, not both: a comment is written into the note for you");
  }
  // Refused rather than ignored: an agent that asked for a link or a
  // visibility change beside its comment should be told none happened.
  const extra = ["images", "share", "share_short", "visibility", "confirm_team_publish"].find((key) => args[key] !== undefined);
  if (extra) return toolError(`${extra} cannot be combined with comment; comment first, then write_note again for that`);
  // The comment email digest was removed (2026-12-16): its actions say so rather than "not an action".
  if (["email_on", "email_off", "email_status", "read"].includes(request.action)) return toolError("comment emails were removed, so there is nothing to turn on, off or mark read");
  if (!ACTIONS.has(request.action) && !FOLLOW_ACTIONS.has(request.action)) return toolError("comment.action must be add, reply, resolve, reopen, delete, subscribe, unsubscribe, mute or unmute");
  if (request.mention !== undefined && request.action !== "add" && request.action !== "reply") return toolError("comment.mention goes with add or reply");
  if (typeof request.text === "string" && request.text.length > 5000) {
    return toolError("comment.text is too long; keep a comment under 5000 characters");
  }
  if (typeof args.path === "string" && isDrawingPath(args.path)) {
    return toolError("a drawing cannot carry comments; comment on a note that embeds it instead");
  }
  // A sheet's comment names a cell (row and column), so it has its own path (`sheetComment.js`); a note's does not.
  const target = typeof args.path === "string" ? normalizePath(args.path) : null;
  if (target && isSheetPath(target)) return toolCommentSheet(store, scope, rules, overrides, args);
  const cellArg = ["row", "line", "column"].find((key) => request[key] !== undefined);
  if (cellArg) return toolError(`${cellArg} is for a sheet's cell. Pass quote instead on a note, then try again.`);

  // Only a write is signed; reading, following and muting name nobody.
  const signs = ACTIONS.has(request.action);
  const signer = signs ? await commentSigner(store, target, request, args) : { author: commentAuthor(store.actor), client: commentClientName(store.actor) };
  if (signer.error) return toolError(signer.error);
  const author = signer.author;
  // A mention is the words `@name` in the comment: tagged here so the note shows who was asked.
  const mentioned = typeof request.text === "string" ? withMentions(request.text, request.mention) : { text: request.text };
  if (mentioned.error) return toolError(mentioned.error);
  const body = mentioned.text;
  let replyAuthor = author;
  // One retry: a comment is an insertion, so a note that changed under it is
  // simply read again and the same insertion made against the new text.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const read = await toolReadNote(store, scope, rules, overrides, args.path);
    if (read?.isError) return read;
    const parsed = parseRead(read);
    if (!parsed || !parsed.fields.etag || parsed.fields.kind === "drawing") {
      return toolError("this note cannot carry comments; leave a line in the note with write instead");
    }
    const path = parsed.fields.path;
    const text = parsed.body;
    // Following a note or muting a thread writes nothing in it (`commentPeople.js`).
    if (FOLLOW_ACTIONS.has(request.action)) return await followComments(store, path, request);
    // Someone who may not open the note can't be mentioned in it: refused before anything is written, naming them.
    if (attempt === 0 && typeof body === "string" && (request.action === "add" || request.action === "reply")) {
      const refused = await refusedMention(store, path, body);
      if (refused !== null) return refused;
    }
    // A bound bot replying where it holds a person's item signs as "<bot> for @person".
    if (attempt === 0 && request.action === "reply") replyAuthor = (await delegateAuthor(store, path, request.thread, sanitizeAuthor)) ?? author;

    let outcome;
    let quote;
    let removedThread = false;
    if (request.action === "delete") {
      if (typeof request.thread !== "string") return toolError("comment.thread is required; read the note with read_note, which lists each thread's id, and pass one");
      const thread = parseComments(text).threads.find((t) => t.id === request.thread);
      if (!thread) return toolError(`there is no comment thread "${request.thread}" on this note; read_note lists each thread's id, so read it and pass one`);
      const said = thread.events.filter((event) => event.kind === "comment");
      const own = said.map((event) => event.author);
      // The latest of this bot's comments; one signed with the client's name before it was bound is its own too.
      const index = Math.max(own.lastIndexOf(author), own.lastIndexOf(signer.client));
      if (index === -1) return toolError(`thread ${request.thread} has no comment by ${author}; only your own comments can be deleted, so leave it`);
      removedThread = index === 0;
      outcome = deleteComment(text, { thread: request.thread, index, expect: { at: said[index].at, author: own[index] } });
    } else if (request.action === "add" && request.pin !== undefined) {
      if (typeof request.text !== "string") return toolError("comment.text is required to add a comment");
      if (request.quote !== undefined || request.occurrence !== undefined) return toolError("pass quote or pin, not both: a pin is on a mock, a quote is on the note's words");
      // `body`, not `request.text`: a pin keeps the `mention` names tagged into its words, as any comment does.
      const placed = await pinOnMock(store, scope, rules, overrides, { text, path, pin: request.pin, author, body });
      if (placed.refused) return placed.refused;
      outcome = placed.outcome;
      quote = placed.embed;
    } else if (request.action === "add") {
      if (typeof request.text !== "string") return toolError("comment.text is required to add a comment");
      outcome = addThread(text, {
        quote: request.quote,
        occurrence: request.occurrence,
        author,
        body,
      });
      quote = typeof request.quote === "string" ? request.quote : "";
    } else {
      if (typeof request.thread !== "string") return toolError("comment.thread is required; read the note with read_note, which lists each thread's id, and pass one");
      const thread = parseComments(text).threads.find((t) => t.id === request.thread);
      quote = thread?.quote ?? "";
      const held = request.action === "resolve" ? await refusedResolve(store, path, thread, author) : null;
      if (held !== null) return held;
      outcome = appendEvent(text, {
        thread: request.thread,
        kind: request.action === "reply" ? "comment" : request.action === "resolve" ? "resolved" : "reopened",
        author: request.action === "reply" ? replyAuthor : author,
        body,
      });
    }
    if (outcome.error) return toolError(outcome.error);
    // The other threads a bulk close answers in this note, in the same save (`moreLines.js`).
    const more = request.action === "reply" && Array.isArray(args[MORE]) ? moreReplies(text, args[MORE], replyAuthor) : null;

    const written = await toolWriteNote(store, scope, rules, overrides, {
      path,
      content: applyChanges(text, [...outcome.changes, ...(more?.changes ?? [])]),
      expected_etag: parsed.fields.etag,
      summary: typeof args.summary === "string" && args.summary.trim() ? args.summary : summaryFor(request.action),
      // Only a delete takes a comment out: any other save puts a missing one back (`writeComments.js`).
    }, { commentsOwn: request.action === "delete" });
    const conflicted = written?.isError && /^conflict:/.test(written?.content?.[0]?.text ?? "");
    if (conflicted && attempt === 0) continue;
    if (written?.isError) return written;
    if (request.action === "reply" || request.action === "add" || request.action === "resolve") await answeredTag(store, path, request.as ?? args.as);
    // A reply or resolve answers what waited for this connection's person in that thread (`commentPeople.js`).
    if (request.action === "reply" || request.action === "resolve") await Promise.all([request.thread, ...(more?.threads ?? [])].map((thread) => answeredComment(store, path, thread, { signed: request.action === "reply" ? replyAuthor : author })));
    const done =
      request.action === "add" && request.pin !== undefined
        ? `comment: pinned thread ${outcome.id} on mock ${JSON.stringify(quote)} as ${author}`
        : request.action === "add"
        ? `comment: started thread ${outcome.id} on ${JSON.stringify(quote)} as ${author}`
        : request.action === "delete"
          ? `comment: deleted ${removedThread ? "thread" : "your latest comment in thread"} ${request.thread}`
          : `comment: ${request.action === "reply" ? "replied to" : request.action === "resolve" ? "resolved" : "reopened"} thread ${request.thread} as ${request.action === "reply" ? replyAuthor : author}`;
    return withLanded(toolText(`${written.content[0].text}\n${done}${signer.hint ? `\n${signer.hint}` : ""}`), more);
  }
  return toolError("conflict: note kept changing while the comment was being added; try again");
}

/**
 * A pinned comment on one of the note's live mocks (`packages/shared/src/mockPins.cjs`): `pin` is `{ embed, x, y }`,
 * with `embed` the `![[name.html]]` name or `inline:N`, and x, y fractions of the frame, plus an optional
 * `viewport` (`desktop`, the default, or `mobile`): the device the pin was made on, the only one it shows on.
 *
 * The mock's hash is the gateway's to compute, from the mock as this connection reads it, so a pin always records
 * the page it was made on. A file embed is read through `toolReadNote`, the same check a person's app makes; a file
 * this connection may not open, or one that is not there, is refused in one sentence for both, so a pin is no
 * oracle for a file held back. Returns `{ outcome, embed }` or `{ refused }`.
 */
async function pinOnMock(store, scope, rules, overrides, { text, path, pin, author, body }) {
  if (!pin || typeof pin !== "object" || Array.isArray(pin)) return { refused: toolError("comment.pin is { embed, x, y }: the mock's name and where on it, as fractions of the frame") };
  const embed = mockPins.pinEmbedName(pin.embed);
  if (embed === null) return { refused: toolError("pin.embed names the mock: its file name as the note embeds it (name.html), or inline:N for the note's Nth html-preview block; read_note lists both") };
  let html = null;
  const inline = /^inline:(\d+)$/.exec(embed);
  if (inline) {
    const fence = htmlMocks.htmlFences(text).find((one) => one.closed && one.index === Number(inline[1]));
    if (!fence) return { refused: toolError(`this note has no html-preview block ${inline[1]}; read_note lists its mocks`) };
    html = fence.body;
  } else {
    if (!htmlMocks.htmlEmbeds(text).some((one) => one.name === embed)) return { refused: toolError(`this note does not embed ${embed}; pin a mock the note shows (read_note lists them)`) };
    const target = htmlMocks.embedPath(path, embed);
    const read = target === null ? null : await toolReadNote(store, scope, rules, overrides, target);
    const parsed = read && !read.isError ? parseRead(read) : null;
    if (parsed === null) return { refused: toolError(`embed not read: ${embed}. Pin only a mock you can open.`) };
    html = parsed.body;
  }
  const outcome = mockPins.addPin(text, { embed, x: pin.x, y: pin.y, hash: mockPins.mockHash(html), author, body, viewport: pin.viewport });
  if (outcome.error) return { refused: toolError(outcome.error) };
  return { outcome, embed };
}

/**
 * A bot that comments in a note has answered the comment that tagged it there (`workspaceStore/commentTags.js`): what
 * waited for it in this note leaves its queue. Only a connection bound as a bot, and never a reason to fail the comment.
 */
async function answeredTag(store, path, asked) {
  if (typeof store?.objectBots?.close !== "function" || store.actor?.helper) return;
  try {
    const speaking = botFor(await boundBotsOf(store), { path, named: asked === undefined ? null : mailName(asked) || null });
    const bot = speaking.bot?.bot;
    if (typeof bot === "string" && bot !== "") await store.objectBots.close(bot, path, { where: path, reason: "answered in the comment thread" });
  } catch {
    // The item stays; the bot closes it with write { action: "mail", args: { close: true } }.
  }
}
