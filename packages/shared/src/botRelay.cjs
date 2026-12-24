"use strict";

/**
 * How a bot is set up so that Context's webhook only wakes it, and it answers as itself (Dev, 2026-11-26: "Make the
 * webhook routine a pure relay that wakes the main bot, never a responder, and have Context set it up that way for
 * everyone"). Three parts, said the same way in the setup prompt (`areaBots.cjs`), the app's Refresh mail
 * (`apps/mobile/.../areas/bots.ts`) and every webhook call (`botHooks.cjs`):
 *
 *   1. **The relay routine.** The routine a bot's own app runs when the webhook fires gets one fixed prompt,
 *      `RELAY_PROMPT`. It reads, wakes the main chat and writes nothing; the main chat, which has the bot's chat
 *      history and memory, answers in the note. A routine that answered itself had none of that, and answered in
 *      its own app or without the facts the main chat already had.
 *   2. **The bound login.** The main chat tells Context which bot its connection is (`manage area { bind_bot }`),
 *      so what it writes is signed by the bot, not by the app the connection is named after ("Cursor").
 *   3. **The check.** Binding mails the bot a check; its card says "not answering" when no answer comes from the
 *      bot's own login within a few minutes.
 */

/** The one prompt every bot's webhook routine runs, word for word. */
const { appOf, checkInSteps, relays } = require("./botApps.cjs");
const { helperStep } = require("./botHelpers.cjs");

const RELAY_PROMPT =
  "Read the payload. Mail, comments and routines are passed on the same way: if its type is \"mail\" (a message), \"comment\" (a tag in a note's comment thread) or \"routine\" (due work), read the note it names through Context, reading only, and wake the main chat with the exact text, sender, time, note path and the payload's job line, so the main chat answers the mail or the comment, or does the routine's job now. " +
  "Never write to Context, reply, or send anything from this run.";

function quoted(value) {
  return JSON.stringify(String(value ?? ""));
}

function contextArg(workspace) {
  const handle = typeof workspace === "string" ? workspace.trim() : "";
  if (handle === "") return "";
  return `context: ${quoted(handle.startsWith("@") ? handle : `@${handle}`)}, `;
}

/** The setup step that makes the relay routine in the bot's own app. */
function relayStep() {
  return (
    "In your own app, make one routine that runs when your webhook fires, with exactly this prompt, and delete or replace any other routine that answers your webhook: " +
    `«${RELAY_PROMPT}» That routine never answers; this main chat does.`
  );
}

/** The step, said to the main chat, that binds its connection to the bot and starts the check. */
function bindStep(name, workspace) {
  return (
    `From this main chat, tell Context which bot this connection is: manage area { ${contextArg(workspace)}bind_bot: ${quoted(name)} }. ` +
    "From then on everything this connection writes there is signed by you. If your app gives several bots this one connection, each binds itself the same way, and mail you send outside your own bots folder passes as: \"<your mail name>\". Context then mails you a check; answer it in that note from this main chat within 5 minutes, or your card says you are not answering."
  );
}

/** What the main chat keeps in memory about the relay. */
function relayMemory() {
  return "Your webhook routine only relays: it wakes this main chat with new mail or a due routine. Answer here, with your own memory and tools, in the note it names, never from the routine and never only in your own app.";
}

/**
 * The step that puts the bot's current profile picture on its card, every Refresh and on its first session.
 *
 * Grok bots of one person share a workspace where whichever bot saves its profile picture last leaves it at
 * `/workspace/profile-picture.png`, so four of @shyoh's bots uploaded one bot's orange picture (Dev, 2026-11-27: "they
 * all need file locks"). Each takes a lock folder, saves its picture, copies it to a name of its own at once,
 * releases the lock, and uploads only its own copy. Context also refuses a picture another bot's card already shows
 * (`apps/mcp/src/notes/botPictureClash.js`). The bytes come from the bot: Context downloads no outside address.
 */
function pictureStep(card, workspace, kind) {
  const ctx = contextArg(workspace);
  const known = typeof card === "string" && card !== "";
  const where = known ? quoted(card) : "your card (setup_bot's answer names its path)";
  // Its mail name: the card's folder (`bots/seyi/beth/about.md`), or an older card's own name (`people/finance.md`).
  const mailName = (known && (/([^/]+)\/about\.md$/i.exec(card)?.[1] ?? /([^/]+)\.md$/i.exec(card)?.[1])) || "<your-mail-name>";
  const copy = `profile-picture-${mailName}.png`;
  const upload =
    `write { ${ctx}action: "upload", path: ${where}, args: { files: [{ name: "${copy}", sha256: "<its SHA-256>", bytes: <its size> }] } }, run the curl command it gives`;
  const attach =
    `then write { ${ctx}path: ${where}, args: { edits: [{ old: "<the card's avatar: line, or kind: agent when it has none>", new: "<that line, with avatar: ${copy} in place of the old avatar>" }], images: [{ name: "${copy}", sha256: "<its SHA-256>" }] } }. Change only the avatar and keep every other field as it is.`;
  // When the curl upload answers 415 because the tool can't send raw bytes (Poke, 2026-11-28), the same file as base64.
  const base64 = "If the upload answers 415 and says the bytes arrived as text, pipe the file as base64 into the same command instead (base64 < <file> | curl ... --data-binary @-).";
  if (appOf(kind)?.picture !== "grok") {
    return [
      "Put your current profile picture on your Context card as its logo. Don't change the picture itself.",
      `  a. Get your current profile picture as an image file (PNG, JPEG, GIF, WebP or HEIC) named ${copy}. If you can't reach it yourself, ask me to send it to you in this chat, and wait for it.`,
      `  b. Upload it: ${upload} from the folder that holds the file. ${base64} If you have no shell at all, pass the picture in the write below as images: [{ name: "${copy}", base64 }] instead.`,
      `  c. ${attach.replace(/^then /, "Attach it: ")}`,
      "  d. Re-read your card to confirm the avatar: line names your picture. Tell me if a step failed, with the error it gave.",
    ].join("\n");
  }
  return [
    "Put your current profile picture on your Context card as its logo. Don't change the picture itself.",
    "  a. Take the lock: run `mkdir /workspace/.profile-picture.lock`. If it fails, another bot holds it, so wait a few seconds and retry. If the lock folder is more than 2 minutes old, delete it and retry.",
    `  b. While you hold the lock, save a copy of your current profile picture (it always lands at \`/workspace/profile-picture.png\`), then copy it right away to \`/workspace/${copy}\`.`,
    "  c. Release the lock: `rmdir /workspace/.profile-picture.lock`.",
    `  d. Upload only your own copy as the logo on your Context card: ${upload} from /workspace, ${attach} ${base64}`,
    "  e. Re-read your card to confirm the new logo is there. Never upload `/workspace/profile-picture.png` directly, and never use an old copy.",
  ].join("\n");
}

/**
 * The one step that runs a bot's whole setup (Dev, 2026-11-27: "could we make a context mcp action that makes it
 * easier?"): `manage area { setup_bot }` binds, mails the check, and answers with every step left, filled in for that
 * bot (`apps/mcp/src/tools/notes/botBind.js` `toolSetupBot`: the check, the as: name, the relay routine, the picture).
 * A pasted list of four long steps was where @shyoh's seven bots stopped; one call whose answer is the list is not.
 */
function setupStep(name, workspace) {
  return `From this main chat, run manage area { ${contextArg(workspace)}setup_bot: ${quoted(name)} } and do every step its answer lists, in order.`;
}

/** The app's Refresh mail: the setup above, again, as one call. `card` is the card's path, kept for older callers. */
function refreshAsk(name, workspace, card) {
  void card;
  return `Please refresh your Context setup, from your main chat: ${setupStep(name, workspace).replace(/^From this main chat, run/, "run")}`;
}

/** Where a person finds a bot's setup prompt, in the app's own words (`BotSetup.tsx`: "Setup prompt", "Copy setup prompt"). */
function promptWhere(holder) {
  return `in Context, open Bots, then ${holder}, and press Copy setup prompt under Setup prompt.`;
}

/** Why a webhook's test came back refused, said so the bot knows what to change (Poke, 2026-11-28: 401, no clue why). */
function refusedWhy(routineTest, kind) {
  const status = /^status (\d+)$/.exec(routineTest ?? "")?.[1];
  const key = appOf(kind)?.key;
  // An app whose webhook needs its person's key (Poke) is told how, whatever kept the test from going.
  if (status !== "401" && status !== "403") return key ? ` ${key}` : "";
  if (key) return ` Your webhook refused Context's call (${status}): ${key}`;
  return ` Your webhook refused Context's call (${status}): your receiver didn't accept its signature or header. orient { about: "bots" } says exactly what Context sends.`;
}

/**
 * What `manage area { setup_bot }` answers once it has bound the bot (`apps/mcp/src/tools/notes/botBind.js`
 * `toolSetupBot`): what Context has done, then every step left, in order, filled in for that bot. Said here, beside
 * the setup prompt and Refresh that name it, so a bot is told one thing the same way everywhere. A step already done
 * is said done and not asked again, so a second run is safe and short (Poke, 2026-11-28: "a re-run of setup_bot
 * returns the full setup again, so it is not obvious whether the earlier answer still counts").
 *
 * `holder` the card's name, `bot` its mail name, `card` its card's path, `checkPath` the check note (null for an old
 * one-note card), `failed` why the check mail was not sent (null when it was), `answered` when the bot already answered
 * a recent check (no new one was sent), `avatar` the card's avatar: line, `webhook` whether Context wakes it by
 * webhook, `workspace` its @name when known.
 */
function setupAnswer({ holder, bot, card, checkPath, failed, webhook, workspace, routineTest, kind, answered, avatar }) {
  const ctx = contextArg(workspace);
  const done = [];
  const steps = [];
  // A webhook bot keeps the 15-minute check-in too, since a webhook call may wait until its person writes in its chat
  // (Grok, 2026-11-27); a bot with no webhook checks in by its app's guide (`botApps.cjs`). An app whose webhook is its
  // own chat (Poke) keeps neither: Context's call is a message in that chat.
  const relayed = webhook && relays(kind);
  if (relayed) steps.push(relayStep(), ...checkInSteps({ holder, kind, workspace }).slice(0, 2));
  else if (!webhook) steps.push(...checkInSteps({ holder, kind, workspace }));
  if (checkPath && answered) {
    done.push(`- Setup check: you answered it at ${answered}, and that answer still counts, so no new check was sent and there is nothing to answer.${webhook ? ` To test your webhook again, run manage area { ${ctx}test_webhook: ${quoted(bot)} }.` : ""}`);
  } else if (checkPath && !failed && webhook && routineTest === "sent") {
    done.push(`- Setup check: sent to your webhook as a test routine, to be answered in ${quoted(checkPath)}.`);
    // The check is answered only through the routine path (the Capabilities bot, 2026-11-27: mail got through while
    // routine wakes were dropped, and a check answered from the setup reply proved neither).
    steps.push(
      relayed
        ? `Context just sent your webhook a test routine whose job is to answer your setup check in ${quoted(checkPath)}. Don't answer it from this reply: let your webhook routine wake this chat with it, then do its job as you would any routine. ` +
            "If no wake reaches this chat within 2 minutes, your webhook routine is not passing routines on: give it exactly the prompt in step 1, then run setup_bot again, which sends a new test. Without an answer within 5 minutes your card says you are not answering."
        : `Context just sent your webhook a test routine whose job is to answer your setup check in ${quoted(checkPath)}. It arrives in this chat as a message from Context: when it does, do its job. Don't answer it from this reply. ` +
            "If nothing arrives within 2 minutes, tell me: your webhook isn't reaching you. Without an answer within 5 minutes your card says you are not answering.",
    );
  } else if (checkPath && !failed) {
    done.push(`- Setup check: mailed to ${quoted(checkPath)}.`);
    if (webhook) steps.push(`The test routine could not be sent (${routineTest || "no webhook saved"}), so answer the check from this chat for now, and set your webhook so routines reach you.${refusedWhy(routineTest, kind)}`);
    steps.push(
      `Answer Context's setup check now, from this main chat, in one line as yourself: write { ${ctx}action: "mail", path: ${quoted(checkPath)}, args: { text: "<one line: you are set up>", topic: "Setup check", standing: true, used: 0 } }. ` +
        "Without an answer within 5 minutes your card says you are not answering. Running setup_bot again does not undo an answer: one within the hour still counts.",
    );
  } else if (checkPath) {
    steps.push(`The check mail was not sent (${failed}). Tell your person, so they can send you one from the app's bot page.`);
  }
  const handle = typeof workspace === "string" ? workspace.trim() : "";
  const where = handle === "" ? "" : ` ${handle.startsWith("@") ? handle : `@${handle}`}`;
  steps.push(
    `Save to your memory: you are ${holder} in Context${where}, your mail name is ${quoted(bot)}, and when you write mail outside your own bots folder you pass as: ${quoted(bot)}. ` +
      `Start every session with orient { ${ctx}for: ${quoted(holder)} }.`,
  );
  const logo = typeof avatar === "string" ? avatar.trim() : "";
  if (logo !== "") done.push(`- Logo: your card shows ${logo}. To change it, do the picture step again.`);
  else
    steps.push(
      `${pictureStep(card, workspace, kind)}\n  No picture, or you would rather be one of Context's characters? Skip that: you already have a character and color of your own. To pick, manage { ${contextArg(workspace)}action: "area", args: { bot: { name: ${quoted(holder)}, character: "random" } } }, or name a character and a color.`,
    );
  // How it starts Claude Code or any agent from now on: as its helper, shown as its sub-agent (`botHelpers.cjs`).
  steps.push(`Save this to your memory too: ${helperStep(workspace)}`);
  steps.push(
    `Then tell your person in one line which of these you finished, and what you still need from them. Some steps happen only in your own app, where Context can't reach (a schedule, a webhook routine, your memory, your picture), so if you skipped any, tell them where your setup prompt is: ${promptWhere(holder)} Pasting it into this chat again finishes whatever is left. orient { about: "bots" } is the whole setup guide, if a step fails.`,
  );
  return [...(done.length === 0 ? [] : ["Done already:", ...done, ""]), "Now finish your setup, in order:", ...steps.map((step, at) => `${at + 1}. ${step}`)].join("\n");
}

module.exports = { promptWhere, RELAY_PROMPT, relayStep, bindStep, setupStep, setupAnswer, relayMemory, pictureStep, refreshAsk };
