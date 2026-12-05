/**
 * `manage area { bind_bot }`: a bot's own connection says which bot it is in this workspace, and Context mails it a
 * check (Dev, 2026-11-26: "At connect time Context should bind the bot's connector login to its bot card ... Context
 * sends one test mail as the last step and marks the connection healthy only when the reply comes from the bot's own
 * identity within a few minutes"; `packages/shared/src/botRelay.cjs`).
 *
 *   - The card must be there (`bots/<owner>/<bot>/about.md`, or where bots lived before), found for this connection's
 *     own person first, and a card that names whose bot it
 *     is (`belongs_to:`) is bound only by that person's own connection, or an owner's.
 *   - Only an owner's or editor's connection binds, and only itself. The workspace's own object keeps the binding by
 *     grant (`mail/boundBot.js`, `workspaceStore/mailBots.js`), never the control plane (Dev, 2026-11-26: Convex is
 *     for sign-in, everything else on Cloudflare).
 *   - The check is a mail line from `context` in `<card folder>/mail/context.md`, which the workspace object tells
 *     the bot's webhook like any other (`workspaceStore/botMail.js`). The bot answers there, signed by its bound name;
 *     the app reads that note to say "not answering" (`apps/mobile/.../areas/areaMail.ts` `checkOf`).
 */

import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { isSpeaker, lookUpBot } from "./botCards.js";
// `setArea.js` imports this file too; `change` is only called once both have loaded.
import { change as changeNote } from "./setArea.js";
import areaBots from "../../../../../packages/shared/src/areaBots.cjs";
import { toolError, toolText } from "../results.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";
import comments from "../../../../../packages/shared/src/comments.cjs";
import { bindBot } from "../../mail/boundBot.js";
import botRelay from "../../../../../packages/shared/src/botRelay.cjs";
import botApps from "../../../../../packages/shared/src/botApps.cjs";

const { botRef, cardByMailName, cardMailName, cardName, cardOwner, mailNameTaken, newBotMailName } = botFolders;
const { appendMail, parseMail } = mail;
const { setupAnswer } = botRelay;
const { reachOf } = botApps;
const { mailJoinName } = areaBots;

/** How the check starts, as the app reads it (`areaMail.ts` `CHECK_START`). */
const CHECK_START = "Setup check from Context";

/**
 * The setup check's thread (`projects/mail-threading/about.md` §5): the first check opens it with this topic, a check
 * sent while it is still open is a line in it, and the bot answers with `topic: CHECK_TOPIC, standing: true`, which
 * files the answer in the open one. Exported for the instruction texts that tell bots how to answer.
 */
export const CHECK_TOPIC = "Setup check";

const CHECK_TEXT =
  "Setup check from Context: answer here with one line from your main chat, as yourself, so Context knows your webhook relay wakes you and your login is bound. If no answer comes within 5 minutes, your card says you are not answering.";

const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

/**
 * The card a bot's name has here, as this connection sees it: `{path, props, mail}`, `{ambiguous: [labels]}` where
 * the name is two other owners' bots, or null. The connection's own person's bot of that name comes first
 * (`botFolders.cjs` `findBotCard`; Dev2, 2026-11-28: when Shyoh says "Muse" it is `bots/shyoh/...`). `byMail` is for
 * a name that is a mail name (a mail line's sender, a bound login's bot), which names its one bot whoever reads it.
 */
export async function botCardOf(store, name, { owner = "", byMail = false } = {}) {
  const found = await lookUpBot(store, name, { owner, byMail });
  if (found.ambiguous) return { ambiguous: found.ambiguous.map((card) => botRef(cardName(card), cardOwner(card))) };
  if (found.card === null) return null;
  const taken = mailNameTaken(found.cards, found.card);
  return {
    path: found.card.path,
    props: found.card.props,
    mail: cardMailName(found.card),
    ...(taken === null ? {} : { taken: taken.path, freeMail: newBotMailName(found.cards, cardName(found.card), cardOwner(found.card)) }),
    slug: found.card.slug,
    cards: found.cards,
  };
}

/** The refusal for a name two other owners' bots share, naming both. */
export function ambiguousRefusal(name, field, labels) {
  return toolError(`refused: ${labels.join(" and ")} are both called ${name}. Pass ${field}: "${labels[0]}" (the bot and whose it is), then try again.`);
}

/** How long an answered check still counts, so running setup_bot again does not ask it again. */
const ANSWER_COUNTS_MS = 60 * 60 * 1000;

/**
 * When the newest check in `body` was answered by the bot itself (a line from one of `names` after it), within the
 * last hour; null otherwise. The app reads the same note the same way (`areaMail.ts` `threadOf`, `checkHealth`), so a
 * check answered here is one the card already says is answering.
 */
export function answeredCheck(body, names, now = Date.now()) {
  const messages = parseMail(body).events.filter((event) => event.kind === "mail");
  let at = -1;
  messages.forEach((event, index) => {
    if (event.from === "context" && isCheckLine(event.text)) at = index;
  });
  if (at === -1) return null;
  const answer = messages.slice(at + 1).find((event) => names.includes(event.from));
  if (!answer) return null;
  const when = Date.parse(answer.at ?? "");
  return Number.isFinite(when) && now - when < ANSWER_COUNTS_MS ? answer.at : null;
}

/** Whether a line is a setup check, with the check's topic in front or not (`areaMail.ts` reads it the same way). */
const isCheckLine = (text) => String(text ?? "").replace(/^\[topic: [^\]\n]*\] /, "").startsWith(CHECK_START);

/** The check as the line it appends: a line in the open check thread, or the opener of a new one. */
export function checkEntry(body, at) {
  const open = mailThreads.openWithTopic(mailThreads.threadsOf(parseMail(body).events, Date.parse(at)), CHECK_TOPIC);
  const entry = { from: "context", app: "Context", kind: "mail", to: "everyone", at };
  return open ? { ...entry, replyTo: open.at, text: CHECK_TEXT } : { ...entry, text: `[topic: ${CHECK_TOPIC}] ${CHECK_TEXT}` };
}

/** Appends the check line to `path`, made when missing: `{failed}` (null, or why not) or `{answered}` when it needn't. */
async function mailCheck(store, scope, rules, overrides, path, holder, names) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const read = await toolReadNote(store, scope, rules, overrides, path);
    const text = textOf(read);
    const missing = read.isError && /not found/i.test(text);
    if (read.isError && !missing) return { failed: text };
    let body = `# Mail with ${holder}\n`;
    let etag;
    if (!missing) {
      const split = text.indexOf("\n\n");
      body = split === -1 ? "" : text.slice(split + 2);
      etag = /^etag:\s*(\S+)/m.exec(split === -1 ? text : text.slice(0, split))?.[1];
      const answered = names === null ? null : answeredCheck(body, names);
      if (answered !== null) return { failed: null, answered };
    }
    const outcome = appendMail(body, checkEntry(body, new Date().toISOString()));
    if (outcome.error) return { failed: outcome.error };
    const written = await toolWriteNote(
      store,
      scope,
      rules,
      overrides,
      { path, content: comments.applyChanges(body, outcome.changes), ...(etag ? { expected_etag: etag } : {}), summary: "Context's setup check" },
      { mailOwn: true },
    );
    if (written.isError && /^conflict/.test(textOf(written)) && attempt === 0) continue;
    return { failed: written.isError ? textOf(written) : null };
  }
  return { failed: "the note kept changing" };
}

/** Binds this connection to the card named `raw` and mails it the check: `{refused}` (its answer) or `{holder, bot, card, checkPath, failed}`. */
async function bindCard(store, scope, rules, overrides, raw, field) {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name === "" || name.startsWith("@") || name.length > 60) return { refused: toolError(`invalid: ${field} is the bot's name as its card says it. Pass it like ${field}: "Grok Bot", then try again.`) };
  // Setting up a workspace's bots is an owner's or an editor's, as setting their webhooks is.
  if (store?.actor?.role !== "owner" && store?.actor?.role !== "editor") return { refused: toolError("refused: only an owner or editor of this workspace binds its bots. Ask one to bind it, or to make you an editor.") };
  const card = await botCardOf(store, name);
  if (card?.ambiguous) return { refused: ambiguousRefusal(name, field, card.ambiguous) };
  if (card === null) return { refused: toolError(`no card for ${name} here, or this connection can't see it. Make it first with manage area { bot: { name: "${name}" } }, then try again.`) };
  // A mail name is the bot's identity. One written on the card that another owner's bot already signs with is refused:
  // binding it would let this login speak as that bot. One only taken from the folder's name (two owners' Pokes, both
  // `poke`) is this card's to change, so it gets `<bot>-<owner>` written on it, as a new bot of a shared name does.
  const ownMail = typeof card?.props?.mail_name === "string" && card.props.mail_name.trim() !== "";
  if (card?.taken && ownMail) return { refused: toolError(`refused: ${card.path} signs its mail "${card.mail}", which ${card.taken} already signs with. Give it a mail_name of its own on its card, then try again.`) };
  // A card that says whose bot it is is that person's to bind (or an owner's): nobody else's login becomes their bot.
  // A card that names nobody is an owner's, because binding is an identity: what the bound login writes is signed by
  // the bot, its reads say the bot, and its answer marks the bot answering, so any connection that could see an
  // unnamed card would have spoken as it.
  const whose = typeof card.props.belongs_to === "string" ? card.props.belongs_to.trim().toLowerCase() : "";
  // Its person by their name now or a former one, which stays theirs (`username-changes.md`).
  if (!isSpeaker(store, whose) && store.actor?.role !== "owner") {
    return {
      refused: toolError(
        whose === ""
          ? `refused: ${name}'s card names nobody, so only an owner's connection binds it. Put belongs_to on the card as whose bot it is, or ask an owner to bind it.`
          : `refused: ${name} is ${card.props.belongs_to}'s bot, so only their own connection binds it. Ask them to connect it.`,
      ),
    };
  }
  const holder = typeof card.props.holder === "string" && card.props.holder.trim() !== "" ? card.props.holder.trim() : name;
  // Its mail name is its card's `mail_name:`, else its folder's (`bots/tex-quality/about.md` → `tex-quality`), whatever
  // words it was called by (`botFolders.cjs` `cardMailName`).
  let bot = card.mail;
  let renamed = null;
  if (card.taken) {
    const written = await changeNote(store, scope, rules, overrides, card.path, [["mail_name", card.freeMail]]);
    if (written.error) return { refused: toolError(written.error) };
    renamed = { from: card.mail, to: card.freeMail, other: card.taken };
    bot = card.freeMail;
  }
  // A login bound under the folder's name while that name was another owner's bot's stops being it, so its check-ins
  // and its mail are this bot's alone (Poke, 2026-11-29: Seyi's Poke saw Sayo's Poke's mail).
  const folderMail = mailJoinName(card.slug ?? "");
  const folderHolder = folderMail !== bot ? cardByMailName(card.cards ?? [], folderMail) : null;
  const drop = folderHolder !== null && folderHolder.path !== card.path && !isSpeaker(store, cardOwner(folderHolder)) ? [folderMail] : [];
  const answer = await bindBot(store, { bot, name: holder, drop });
  if (answer.ok !== true) return { refused: toolError(`not bound: ${answer.error}. Fix that, then try again.`) };
  // The joins its earlier card left under this mail name (the card moved to this person's folder, or the old one was
  // archived) are this login's now, so it joins those notes again as itself (Grok Bot, 2026-12-04): only those held by
  // connections bound here as this bot (`answer.logins`) or dead ones. Only from the card's own person's login: an
  // owner binding someone else's bot takes nobody's joins (`handOverBotJoins`).
  const handedOver = isSpeaker(store, cardOwner(card.cards?.find((each) => each.path === card.path) ?? { props: card.props })) ? await handOverJoins(store, bot, answer.logins ?? []) : 0;
  // Its webhook moves with its mail name, or is dropped where the new name has one, so mail to the name it leaves
  // (another owner's bot's now) never reaches it (Poke, 2026-11-29). Best effort: setup_bot can be run again.
  const left = [...new Set([...(renamed ? [renamed.from] : []), ...drop])].filter((name) => name !== bot);
  if (typeof store.botHooks === "function") {
    for (const from of left) await store.botHooks({ action: "carry", bot, from }).catch(() => null);
  }
  // A card in a folder (`bots/<bot>/about.md`) has its mail beside it; an old one-note card has none, so no check.
  const folder = card.path.endsWith("/about.md") ? card.path.slice(0, -"/about.md".length) : null;
  if (folder === null) return { holder, bot, card, renamed, handedOver, checkPath: null, failed: null };
  const checkPath = `${folder}/mail/context.md`;
  // setup_bot asks again only when no answer from the bot counts yet; bind_bot always sends a fresh check.
  const names = field === "setup_bot" ? [...new Set([bot, mail.mailName?.(holder) ?? holder.toLowerCase()])] : null;
  const { failed, answered = null } = await mailCheck(store, scope, rules, overrides, checkPath, holder, names);
  return { holder, bot, card, renamed, handedOver, checkPath, failed, answered };
}

/**
 * How many joins under `bot` this login took over from its earlier logins, `logins` (the connections the workspace's
 * object has bound as that bot), and from dead connections (`functions/noteMail.ts` `handOverBotJoins`); 0 when none.
 */
async function handOverJoins(store, bot, logins) {
  if (typeof store.mail?.handOver !== "function") return 0;
  const answer = await store.mail.handOver(bot, logins).catch(() => null);
  return Number.isInteger(answer?.moved) && answer.moved > 0 ? answer.moved : 0;
}

const boundLine = ({ holder, bot, renamed, handedOver = 0 }) =>
  [
    `- ${holder}: this connection is now ${holder} here (as well as any bot it was already); what it writes in ${holder}'s folder is signed ${holder}, and elsewhere it passes as: "${bot}" when it is several bots (on mail, and on comment: { as }; its comments and activity lines carry ${holder}'s name and picture, not the app's).`,
    ...(renamed ? [["- mail_name:", renamed.to, `(was ${renamed.from},`, `${renamed.other})`].join(" ")] : []),
    ...(handedOver > 0 ? [`- mail: took over ${handedOver} ${handedOver === 1 ? "join" : "joins"} your earlier card left as "${bot}"; join those notes again with mail { join: "${bot}" } for their mailbox ids.`] : []),
  ].join("\n");

export async function toolBindBot(store, scope, rules, overrides, raw) {
  const bound = await bindCard(store, scope, rules, overrides, raw, "bind_bot");
  if (bound.refused) return bound.refused;
  if (bound.checkPath === null) return toolText(boundLine(bound));
  return toolText(
    [
      boundLine(bound),
      bound.failed === null
        ? `- check: mailed to ${bound.checkPath}. Answer it there from your main chat within 5 minutes: write { action: "mail", path: "${bound.checkPath}", args: { text, topic: "${CHECK_TOPIC}", standing: true, used } }.`
        : `- not done: the check mail (${bound.failed}). Ask the person to mail you from the app's bot page instead.`,
    ].join("\n"),
  );
}

/**
 * `manage area { setup_bot }`: the whole of a bot's setup in one call (Dev, 2026-11-27: "could we make a context mcp
 * action that makes it easier?", after none of @shyoh's seven bots finished the pasted steps). It binds as `bind_bot`
 * does, mails the check, and answers with every step left, filled in for this bot: answer the check, the `as:` name
 * to keep, the relay routine when its card says `reach: webhook`, and its picture (`botRelay.cjs` `pictureStep`, the
 * same words the app's Refresh used). The pasted prompt and Refresh are one line that names this call.
 */
export async function toolSetupBot(store, scope, rules, overrides, raw) {
  const bound = await bindCard(store, scope, rules, overrides, raw, "setup_bot");
  if (bound.refused) return bound.refused;
  const slug = typeof store?.actor?.workspaceSlug === "string" ? store.actor.workspaceSlug.trim().replace(/^@/, "") : "";
  // Its card's reach, else its app's way (`botApps.cjs`: Grok by webhook, Muse and Instinct by checking in).
  const webhook = reachOf(bound.card.props.reach, bound.card.props.bot) === "webhook";
  // A bot Context wakes by webhook gets its check as a test routine, so setup passes only when a routine wake reaches
  // its main chat and gets done (`/gateway/bots/hook` `routine: true`, which names only this bot's check note).
  let routineTest;
  if (webhook && bound.checkPath !== null && bound.failed === null && bound.answered === null && typeof store.botHooks === "function") {
    const sent = await store.botHooks({ action: "test", bot: bound.bot, routine: true }).catch(() => null);
    // Why not, as the control plane said it, or the status the webhook gave; `setupAnswer` words the rest.
    routineTest = sent?.ok === true ? "sent" : typeof sent?.error === "string" ? sent.error : sent === null ? "" : `status ${sent.status ?? 0}`;
  }
  const avatar = typeof bound.card.props.avatar === "string" ? bound.card.props.avatar : "";
  const rest = setupAnswer({ ...bound, card: bound.card.path, kind: bound.card.props.bot, webhook, workspace: slug === "" ? undefined : `@${slug}`, routineTest, avatar });
  return toolText([boundLine(bound), "", rest].join("\n"));
}
