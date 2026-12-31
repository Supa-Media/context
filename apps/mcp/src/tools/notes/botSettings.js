/**
 * Bots' half of `manage area` (`setArea.js`): a bot's card, `bots/<bot>/about.md` beside the Areas folder (or in it, where
 * bots lived first, or its older `people/<bot>.md`, changed where it is), its name on the areas' `agents:` list, and its
 * webhook, which goes sealed to the control plane (`/gateway/bots/hook`, `apps/convex/functions/botHooks.ts`).
 * It takes nothing from Areas' half (`docs/decisions/app-and-console/areas-apart.md`).
 */

import areaBots from "../../../../../packages/shared/src/areaBots.cjs";
import areaRoutines from "../../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { asksRunLines, runLines } from "../../botRunner/cardLines.js";
import { boundBotsOf } from "../../mail/boundBot.js";
import { normalizePath } from "../../notes/paths.js";
import { isVisibleTextFile } from "../../orient/survey.js";
import { factProps } from "../../tree/facts.js";
import { toolError } from "../results.js";
import { isSpeaker, lookUpBot, speakerOf } from "./botCards.js";
import { characterLines } from "./botCharacter.js";
import { change, openNote } from "./noteChange.js";

const { BOT_KINDS, botLabel, mailJoinName } = areaBots;
const { botShortName, botsHome, parseWorksInEntry, worksInLine } = areaRoutines;
const { botRef, cardMailName, cardName, cardOwner, handleOf, newBotMailName, newCardPath, parseBotRef } = botFolders;

const REACHES = new Set(["webhook", "mail"]);

/** Nothing more is done: `refused` is the answer. */
const refuse = (words) => ({ refused: toolError(words) });

/** `@dev2` → `dev2`, `Finance Bot` → `finance-bot`: the note a holder's card is kept under, as the app names it. */
export function cardSlug(holder) {
  const slug = String(holder ?? "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "someone" : slug;
}

/**
 * `bot.works_in` as the card writes it: a list of `{area, cap?}` or `"<area> · 20%"`, each under the Areas folder,
 * an empty list (or null) for none. `{lines}` or `{error}`.
 */
function worksInOf(value, root) {
  if (value === null) return { lines: [] };
  if (!Array.isArray(value) || value.length > 50) return { error: 'invalid: bot.works_in is a list of the areas it may work in, each { area, cap } (cap a whole percent of its week, or left out for none), like [{ area: "areas/finance", cap: 20 }]. Pass it that way, then try again.' };
  const lines = [];
  for (const item of value) {
    const entry =
      typeof item === "string"
        ? parseWorksInEntry(item)
        : item && typeof item === "object" && typeof item.area === "string"
          ? { area: normalizePath(item.area.replace(/\/about\.md$/i, "").replace(/\/+$/, "")), cap: item.cap === undefined || item.cap === null ? null : Number(item.cap) }
          : null;
    if (entry === null || entry.area === "" || /[\r\n·]/.test(entry.area)) return { error: 'invalid: each bot.works_in entry is { area, cap? }, like { area: "areas/finance", cap: 20 }. Fix that entry, then try again.' };
    if (entry.cap !== null && (!Number.isInteger(entry.cap) || entry.cap < 0 || entry.cap > 100)) return { error: `invalid: the cap for ${entry.area} is a whole percent of the bot's week, from 0 to 100. Pass it that way, then try again.` };
    if (entry.area !== root && !entry.area.startsWith(`${root}/`)) return { error: `invalid: ${entry.area} is not under the areas folder (${root}/). Pass an area as orient { area } lists it, then try again.` };
    const line = worksInLine(entry);
    if (!lines.some((seen) => seen.toLowerCase().split(" · ")[0] === entry.area.toLowerCase())) lines.push(line);
  }
  return { lines };
}

/** The bot's card, and its name on the agents list: `{done, problems}`, or `{refused}`. `root` is the Areas folder. */
export async function setBotCard({ store, scope, rules, overrides, root }, args) {
  const done = [];
  const problems = [];
  const bot = args.bot ?? {};
  const name = typeof bot.name === "string" ? bot.name.trim() : "";
  if (name === "" || name.startsWith("@") || name.length > 60) return refuse("invalid: bot.name is the bot's name, not an @handle. Pass it like Finance.");
  const kind = bot.kind === undefined ? "grok" : String(bot.kind).toLowerCase();
  if (!BOT_KINDS.includes(kind)) return refuse(`invalid: bot.kind is one of ${BOT_KINDS.join(", ")}. Pick one, or leave it out for grok.`);
  if (bot.reach !== undefined && !REACHES.has(bot.reach)) return refuse('invalid: bot.reach is "webhook" or "mail". Pick one, then try again.');
  const whose = bot.whose === undefined ? undefined : String(bot.whose).trim();
  if (whose !== undefined && whose !== "" && !/^@[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(whose)) return refuse("invalid: bot.whose is the @handle of the person it belongs to. Pass it like @seyi.");
  const card = [["kind", "agent"], ["bot", kind]];
  if (bot.reach !== undefined) card.push(["reach", bot.reach]);
  // Its logo, stored in the workspace by the write itself: `avatar:` names it, as a page's photo: does (`uploadedImages.js`).
  // `avatar-dark:` is the logo drawn on a dark screen, for a logo that does not read on both (Dev, 2026-11-27: a black
  // mark vanishes on dark, a white one on light); `avatar:` draws wherever no dark one is named.
  let images;
  for (const [field, key, leaf] of [["avatar", "avatar", "logo"], ["avatar_dark", "avatar-dark", "logo-dark"]]) {
    if (bot[field] === undefined) continue;
    const from = bot[field] ?? {};
    const url = typeof from.url === "string" ? from.url.trim() : "";
    const data = typeof from.data === "string" ? from.data.trim() : "";
    if ((url === "") === (data === "")) return refuse(`invalid: bot.${field} takes url (an https address) or data (base64), one of them. Pass one, then try again.`);
    card.push([key, leaf]);
    (images ??= []).push({ name: leaf, ...(url !== "" ? { url } : { data }) });
  }
  // Where it works and how much of its week each area may spend: the whole list, as its person sets it.
  let works;
  if (bot.works_in !== undefined) {
    const worksIn = worksInOf(bot.works_in, root);
    if (worksIn.error) return refuse(worksIn.error);
    works = worksIn.lines;
    card.push(["works_in", works.length === 0 ? null : works]);
  }
  // Its Cloudflare run lines: mail batch window and environment (`botRunner/cardLines.js`).
  const run = runLines(bot);
  if (run.error) return refuse(run.error);
  card.push(...run.lines);
  // A bot's card is `bots/<owner>/<bot>/about.md` beside the Areas folder (Dev2, 2026-11-28: bots grouped by owner),
  // found for this connection's person first, or for `whose` when it is passed; one still in an older home (`bots/<bot>/`,
  // or the Areas folder's `bots/` or `people/`) is changed where it is.
  // `whose` says whose the bot is to be (it hands a bot on), so it never picks the card: `Muse (@shyoh)` does.
  const visible = (path) => isVisibleTextFile(path, scope, rules, overrides);
  const looked = await lookUpBot(store, name, { visible });
  if (looked.ambiguous) {
    const labels = looked.ambiguous.map((each) => botRef(cardName(each), cardOwner(each)));
    return refuse(`refused: ${labels.join(" and ")} are both called ${name}. Pass bot.name as "${labels[0]}" (the bot and whose it is), then try again.`);
  }
  // What it is drawn as with no picture (`botCharacter.js`): the pick is made here, where every bot's card is known.
  const drawn = characterLines(bot, looked.card, looked.cards);
  if (drawn?.error) return refuse(drawn.error);
  if (drawn !== null) card.push(...drawn.lines);
  const ref = parseBotRef(name);
  // A new card goes in its person's folder, `whose` or this connection's own, with the mail name it signs with:
  // its own name's, or `<bot>-<owner>` where another owner's bot already has that one.
  const newOwner = handleOf(ref.owner ?? "") || handleOf(whose ?? "") || handleOf(speakerOf(store));
  const cardAt = looked.card?.path ?? newCardPath(botsHome(root), ref.name, newOwner);
  const found = new Map(looked.card ? [[looked.card.path, { props: { properties: looked.card.props } }]] : []);
  if (looked.card === null) {
    card.push(["mail_name", newBotMailName(looked.cards, ref.name, newOwner)]);
    if (whose === undefined && newOwner !== "") card.push(["belongs_to", newOwner]);
  }
  const said = found?.get(cardAt)?.props?.properties?.holder;
  if (typeof said !== "string" || said.trim() === "") card.unshift(["holder", ref.name]);
  // Its kind likewise: left as the card says unless it is new or bot.kind was passed.
  const saidKind = found?.get(cardAt)?.props?.properties?.bot;
  if (bot.kind === undefined && typeof saidKind === "string" && saidKind.trim() !== "") card.splice(card.findIndex(([key]) => key === "bot"), 1);
  /*
    WHOSE BOT IT IS IS NOT ANOTHER EDITOR'S TO SAY (2026-11-27). `bind_bot` binds a card to the connection the card
    names, and to nobody else's (`botBind.js`): what that connection writes is signed by the bot, and its reads say
    the bot. So `belongs_to` on a card already here is the owner's line, or the line of the person it names, who may
    clear it or hand the bot on. An editor who could rewrite it on somebody else's card would bind their bot, and a
    card that names nobody is an owner's to bind, so claiming one is an owner's too. A card this call makes says
    whom it was made for.
  */
  const already = found?.get(cardAt)?.props?.properties ?? null;
  if (whose !== undefined && already !== null) {
    const named = typeof already.belongs_to === "string" ? already.belongs_to.trim().toLowerCase() : "";
    if (store.actor?.role !== "owner" && !isSpeaker(store, named)) {
      return refuse(
        named === ""
          ? `refused: ${name}'s card is already here and names nobody, so only an owner of this workspace says whose bot it is. Ask an owner to set belongs_to.`
          : `refused: ${name} is ${already.belongs_to}'s bot, so only they or an owner change that. Ask one of them, then try again.`,
      );
    }
  }
  // Its run settings are its own person's to set ("Only you", `projects/bot-runner`), never another editor's.
  if (asksRunLines(bot) && already !== null && !isSpeaker(store, typeof already.belongs_to === "string" ? already.belongs_to : "")) {
    return refuse(`refused: ${name}'s run settings are its own person's to change. Ask ${typeof already.belongs_to === "string" && already.belongs_to.trim() !== "" ? already.belongs_to.trim() : "its person"}, then try again.`);
  }
  if (whose !== undefined) card.push(["belongs_to", whose === "" ? null : whose]);
  // A cards folder inside the Areas folder says `area: false`, so it is never drawn as an area; the one beside it needs none.
  const folderOf = (path) => path.split("/").slice(0, path.endsWith("/about.md") ? -2 : -1).join("/");
  const cardsFolder = folderOf(cardAt);
  if (!cardAt.startsWith(`${botsHome(root)}/`)) {
    const folderAbout = await openNote(store, scope, rules, overrides, `${cardsFolder}/about.md`);
    if (folderAbout.missing) await change(store, scope, rules, overrides, `${cardsFolder}/about.md`, [["area", "false"]], { create: true });
  }
  const wrote = await change(store, scope, rules, overrides, cardAt, card, { create: true, images });
  if (wrote.error) return refuse(wrote.error);
  const listing = await openNote(store, scope, rules, overrides, `${root}/about.md`);
  const agents = (await factProps(store, [`${root}/about.md`]))?.get(`${root}/about.md`)?.props?.properties?.agents;
  const have = Array.isArray(agents) ? agents.map(String) : typeof agents === "string" ? agents.split(",").map((item) => item.trim()).filter(Boolean) : [];
  // Listed once, by its folder's name: `Tex Quality · Tex reply quality` is already there as Tex Quality.
  const listed = botShortName(ref.name) ?? ref.name;
  const known = (agent) => [ref.name, listed].some((each) => agent.toLowerCase() === each.toLowerCase());
  if (!have.some(known) && !listing.error) {
    const added = await change(store, scope, rules, overrides, `${root}/about.md`, [["agents", [...have, listed]]], { create: true });
    if (added.error) problems.push(added.error);
  }
  done.push(`${typeof said === "string" && said.trim() !== "" ? said.trim() : name}: ${botLabel(bot.kind === undefined && typeof saidKind === "string" && saidKind.trim() !== "" ? saidKind.trim() : kind)}${whose ? ` of ${whose}` : ""}${bot.reach ? `, reached by ${bot.reach === "webhook" ? "its webhook" : "checking its mail"}` : ""}${images ? ", with its logo" : ""}${drawn === null ? "" : `, ${drawn.words}`}${run.words.map((each) => `, ${each}`).join("")}${works === undefined ? "" : works.length === 0 ? ", working wherever an area names it" : `, working in ${works.join(", ")}`} (card ${cardAt})`);
  return { done, problems };
}

/** The bot's webhook saved, removed or tested; its secrets are never echoed. `{done, problems}`, or `{refused}`. */
export async function setBotHook({ store, scope, rules, overrides }, args) {
  const done = [];
  const problems = [];
  const hookBot = args.webhook?.bot ?? args.bot?.name ?? args.test_webhook;
  if (args.webhook !== undefined || args.test_webhook !== undefined) {
    if (typeof store?.botHooks !== "function") return refuse("bot webhooks are not available on this connection. Ask the person to set it in the Context app's area panel, under the bot's Reach.");
    if (typeof hookBot !== "string" || hookBot.trim() === "") return refuse("invalid: name the bot (webhook.bot, or bot.name)");
  }
  // A webhook is kept under the bot's mail name, so the name is this connection's own bot of it first (Shyoh's "Muse"
  // is `muse-shyoh`); a mail name no bot is called names its one bot (`botFolders.cjs`).
  let hookCard = null;
  let hookName = typeof hookBot === "string" ? hookBot.trim() : "";
  // A removal names the row by its stored name exactly, never through anyone's card or binding: Grok Bot removing the
  // stale `poke` row was sent to `poke-seyi` instead, the caller's own Poke (2026-11-30, #4870).
  if (hookName !== "" && args.webhook?.remove === true) hookName = mailJoinName(hookName);
  else if (hookName !== "" && (args.webhook !== undefined || args.test_webhook !== undefined)) {
    const looked = await lookUpBot(store, hookName, { visible: (path) => isVisibleTextFile(path, scope, rules, overrides) });
    if (looked.ambiguous) {
      const labels = looked.ambiguous.map((each) => botRef(cardName(each), cardOwner(each)));
      return refuse(`refused: ${labels.join(" and ")} are both called ${hookName}. Name the bot by its mail name (${looked.ambiguous.map(cardMailName).join(" or ")}), then try again.`);
    }
    hookCard = looked.card;
    if (hookCard !== null) hookName = cardMailName(hookCard);
  }
  if (args.webhook?.remove === true) {
    // A bot, or its person, takes a webhook down through the door (Seyi, 2026-11-30: a stale `poke` row could not be
    // removed from MCP). The control plane lets whoever set it, an owner, or the connection bound as that bot.
    if (hookName === "") return refuse('invalid: webhook.remove needs the bot, like webhook: { bot: "Poke", remove: true }.');
    if (args.webhook.address !== undefined) return refuse("invalid: webhook.remove takes only bot. Leave address out, then try again.");
    const bound = await boundBotsOf(store).catch(() => []);
    const answer = await store
      .botHooks({ action: "remove", bot: hookName, bound: bound.some((each) => mailJoinName(each.bot) === hookName) })
      .catch(() => ({ error: "the control plane could not be reached. Wait a moment, then try again." }));
    if (answer?.error) return refuse(`webhook not removed: ${answer.error}`);
    done.push(answer?.removed === true ? `${hookBot}: webhook removed (${hookName}).` : `${hookBot}: no webhook saved under ${hookName}, so nothing was removed.`);
  } else if (args.webhook !== undefined) {
    const hook = args.webhook ?? {};
    if (typeof hook.address !== "string") return refuse("invalid: webhook is { address, header?, signing_key? }, or { bot, remove: true }. Pass the bot's https address.");
    if (hook.header_from_shell !== undefined) {
      // The bot sends the header's value itself, from its shell, so no model or chat sees it (`http/botHookUpload.js`).
      const headerName = String(hook.header_from_shell).trim();
      if (hook.header || hook.signing_key) return refuse("invalid: header_from_shell replaces header and signing_key. Leave those out, pass only the header's name (Authorization), then try again.");
      if (!/^[A-Za-z0-9-]{1,64}$/.test(headerName)) return refuse("invalid: header_from_shell is the header's name, like Authorization. Pass just the name, then try again.");
      if (typeof store.botHookUrl !== "string") return refuse("sending a header from a shell isn't available on this connection. Ask the person to set it in the Context app's area panel, under the bot's Reach.");
      const minted = await store.botHooks({ action: "ticket", bot: hookName, address: hook.address, headerName }).catch(() => ({ error: "the control plane could not be reached. Wait a moment, then try again." }));
      if (minted?.error || typeof minted?.ticket !== "string") return refuse(`webhook not saved: ${minted?.error ?? "no command was made."} Fix that, then try again.`);
      done.push(
        `${hookBot}: nothing saved yet. Run this once in your shell within ${minted.minutes ?? 10} minutes, with $WEBHOOK_SECRET replaced by the environment variable that holds your secret (keep the double quotes, and never print it):\n` +
          `  curl -sS --fail-with-body -X PUT -H 'Authorization: Bearer ${minted.ticket}' --data-binary "Bearer $WEBHOOK_SECRET" ${store.botHookUrl}\n` +
          `It sends ${headerName}: Bearer <your secret> straight to Context, which seals it; drop "Bearer " if your webhook takes the bare secret. Then call manage area with test_webhook: "${hookName}".`,
      );
    } else {
      const answer = await store
        .botHooks({ action: "set", bot: hookName, address: hook.address, ...(hookCard !== null && cardOwner(hookCard) !== "" ? { owner: cardOwner(hookCard) } : {}), ...(hook.header ? { header: String(hook.header) } : {}), ...(hook.signing_key ? { signingKey: String(hook.signing_key) } : {}) })
        .catch(() => ({ error: "the control plane could not be reached. Wait a moment, then try again." }));
      if (answer?.error) return refuse(`webhook not saved: ${answer.error} Fix that, then try again.`);
      done.push(
        `${hookBot}: webhook saved sealed for ${answer.host}${answer.headerEnds ? ` (header ends ${answer.headerEnds})` : ""}. ` +
          (answer.keyMade
            ? "Context made its signing key, which nobody can see: to let the bot check signatures, set one with webhook.signing_key (ctxbot_ and 64 hex characters from a random source) or press Replace on the area panel."
            : "Calls are signed with the key you passed."),
      );
    }
  }
  if (args.test_webhook !== undefined) {
    const answer = await store.botHooks({ action: "test", bot: hookName }).catch(() => ({ error: "the control plane could not be reached. Wait a moment, then try test_webhook again." }));
    if (answer?.error) problems.push(`test: ${answer.error}`);
    else done.push(answer.ok ? `${hookBot}: test call answered (${answer.status})` : `${hookBot}: test call ${answer.status === 0 ? "didn't reach it" : `answered ${answer.status}`}`);
    // A webhook that answers its test is how Context reaches the bot, so its card says so: a bot set up from its
    // prompt saved the webhook but never wrote `reach: webhook`, and its card went on saying it checks its mail (Dev,
    // 2026-11-27: "these bots say they setup their webhooks but it still shows as setup in mail").
    if (answer?.ok === true) {
      if (hookCard !== null && hookCard.props?.reach !== "webhook") {
        const wrote = await change(store, scope, rules, overrides, hookCard.path, [["reach", "webhook"]]);
        if (wrote.error) problems.push(`card: ${wrote.error}`);
      }
    }
  }
  return { done, problems };
}
