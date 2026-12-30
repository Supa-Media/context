/**
 * `tex_bot`: A BOT'S SETTINGS AND ITS RUNS' GRANTS, FOR TEX'S OWN WORKER (SUPA-367,
 * `docs/decisions/app-and-console/bot-door.md`; the shapes are `texContract/botDoor.cjs`).
 *
 * An action of the Tex service's door (`session.js` `callTexAction`), never a tool: only Tex's Worker holds the binding.
 *
 *   - `settings`: the engine lines of a bot's card, read now, or with no `bot` the person's own in `tex/about.md`.
 *   - `grant`: one more run's grant for a bot Tex runs, minted as the runner's gate mints one (`gate.js` `openForBot`).
 *     The grant the call came with stays live: a slow run ends when it says so, not when the next one starts.
 *   - `runners`: where the bot can run its threads, and what each place can do (`botRunner/botRunners.js`).
 *   - `end`: a run's grants end, by name. An end that names none would end every run of the bot's, so it is refused.
 *
 * WHO MAY ASK. The person's own texting grant, for any bot of theirs in a workspace they reach; or a bot's own run grant,
 * for itself, in its own workspace. Holding the binding is never enough: a grant is minted for the person the call's own
 * token stands for, and one that turned out to be anybody else's is ended and refused.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { cardEnvironment } from "../../../../packages/shared/src/botEnvironment.cjs";
import { BOT_ACTION, MAX_ENDED_GRANTS } from "../../../../packages/shared/src/texContract/botDoor.cjs";
import { engineLinesOf } from "../../../../packages/shared/src/texContract/engineChoice.cjs";
import { botRunners } from "../botRunner/botRunners.js";
import { bindRetried, openForBot } from "../botRunner/gate.js";
import { runnerCard } from "../botRunner/cards.js";
import { asPerson, BOT_NAME, botOfRun, inOwnPersonalWorkspace, ownBotCard, readNoteText, texBotCard } from "../botRunner/texBotCard.js";
import { attachLinkCalls } from "../http/routing.js";
import { noteProperties } from "../lists/properties.js";
import { TEXTS_CLIENT_ID } from "../machines/reach.js";
import { bindBot } from "../mail/boundBot.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { hasScope, resolveSession, SCOPE_READ, SCOPE_WRITE, storeForSession } from "../session.js";
import { speakerOf } from "./notes/botCards.js";
import { toolError } from "./results.js";

const PERSON_NOTE = "tex/about.md";
const TOKEN_HASH = /^[0-9a-f]{64}$/;
const KEYS = { settings: ["op", "bot", "context"], runners: ["op", "bot", "context"], grant: ["op", "bot", "context"], end: ["op", "bot", "context", "grants"] };
const SHAPE = `${BOT_ACTION} takes { op: "settings" | "grant" | "runners", bot, context? } or { op: "end", bot, grants: [<sha256>], context? }. Pass one of those, then try again.`;

const REFUSED = {
  off: "Bots on Tex are not on for this person.",
  unread: "The bot's card couldn't be read just now. Try again in a few seconds.",
  "no such bot": "No bot of theirs by that name. Check the name, then try again.",
  "not on tex": "That bot doesn't run on Tex.",
  paused: "That bot is paused.",
};
/** A refusal as words, with its `why` for Tex's code to read. */
const no = (why) => ({ ...toolError(REFUSED[why]), structuredContent: { why } });
const ok = (data, said = data) => ({ content: [{ type: "text", text: JSON.stringify(said) }], structuredContent: data });
const isPersonsTexting = (session) => session?.actorClientId === TEXTS_CLIENT_ID && !session.texChatId && !session.helper;

function log(event, fields) {
  try {
    console.log(JSON.stringify({ event, ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

/** The ask, or null for anything malformed: unknown keys are refused. */
function askOf(args) {
  if (args === null || typeof args !== "object" || Array.isArray(args) || !Object.hasOwn(KEYS, args.op ?? "")) return null;
  if (Object.keys(args).some((key) => !KEYS[args.op].includes(key))) return null;
  if (args.context !== undefined && (typeof args.context !== "string" || args.context.trim() === "" || args.bot === undefined)) return null;
  if (args.bot === undefined) return args.op === "settings" ? args : null;
  if (typeof args.bot !== "string" || !BOT_NAME.test(args.bot)) return null;
  if (args.op !== "end") return args;
  const { grants } = args;
  const named = Array.isArray(grants) && grants.length > 0 && grants.length <= MAX_ENDED_GRANTS && grants.every((each) => typeof each === "string" && TOKEN_HASH.test(each));
  return named ? args : null;
}

/** One `tex_bot` call on the door's session and store. `door` hands it this deployment's env and control plane. */
export async function texBotAction(store, session, args, door = {}, deps = {}) {
  if (!hasScope(session, SCOPE_READ)) return toolError(`${BOT_ACTION} needs a grant that reads.`);
  const ask = askOf(args ?? null);
  if (ask === null) return toolError(SHAPE);
  const person = isPersonsTexting(session);
  if (ask.bot === undefined) return person ? personSettings(store, session, deps) : toolError("Only a person's own texting grant reads their own settings.");
  if (!person && botOfRun(session) !== ask.bot) return toolError(`${BOT_ACTION} answers the person's own texting grant, or that bot's own run. Use one of those, then try again.`);
  if (ask.context !== undefined && !person) return toolError("A bot's run stays in its own workspace. Leave out context, then try again.");
  let at = { session, store };
  if (ask.context !== undefined) {
    // The person's own reach there and no more; a name they don't reach reads as a bot that isn't there.
    try {
      at = await store.openContext(ask.context);
    } catch {
      return no("no such bot");
    }
  }
  if (ask.op === "settings") return botSettings(at, ask.bot, deps);
  if (ask.op === "runners") return runners(at, ask.bot, door, deps);
  if (!hasScope(at.session, SCOPE_WRITE)) return toolError(`${BOT_ACTION} ${ask.op} needs a grant that writes.`);
  return ask.op === "grant" ? runGrant(at, ask.bot, door, deps) : endRun(at, ask, door, deps);
}

/** A person's own lines. A note that isn't there chooses nothing; one that couldn't be read is an error, never a default. */
async function personSettings(store, session, { readNote } = {}) {
  if (!inOwnPersonalWorkspace(session)) return toolError("A person's own settings are in their personal workspace.");
  let note;
  try {
    note = await readNoteText(store, session, PERSON_NOTE, readNote);
  } catch {
    return no("unread");
  }
  const props = note === null ? {} : { ...noteProperties(note.text) };
  return ok(settingsOf({ props, source: "person" }));
}

async function botSettings({ store, session }, bot, deps) {
  const started = Date.now();
  const found = await ownBotCard(store, session, bot, deps);
  log("tex_bot_settings", { workspaceId: session.workspaceId, bot, ms: Date.now() - started, cached: found.cached ?? null, ...(found.why ? { why: found.why } : {}) });
  return found.card === undefined ? no(found.why) : ok(settingsOf({ ...found.card, source: "bot", bot }));
}

/** A computer's health readings for the log: numbers and times, and how many processes it listed, never which. Null if none came. */
function healthLine(health) {
  if (!health || health.state === "missing") return null;
  const { state, sampledAtMs, receivedAtMs, cpu, memory, rootDisk, processes } = health;
  const space = ({ totalMiB, availableMiB, usedPercent }) => ({ totalMiB, availableMiB, usedPercent });
  return { state, sampledAtMs, receivedAtMs, cpuPercent: cpu.percent, memory: space(memory), rootDisk: space(rootDisk), processes: processes.available ? processes.items.length : null };
}

/** Where a bot on Tex can run its threads. One that couldn't all be read is an error, never a shorter list. */
async function runners({ store, session }, bot, { env = null } = {}, deps) {
  if (env === null) return toolError("No environment here. Call it over the TexMcp binding instead.");
  const found = await texBotCard(store, session, bot, deps);
  if (found.card === undefined) return no(found.why);
  try {
    const listed = await botRunners({ store: await asPerson(store, session, bot), session, env, bot, card: found.card }, deps);
    log("tex_bot_runners", { workspaceId: session.workspaceId, bot, runners: listed.map(({ id, online, room, freeMb, closed, load, freeDiskMb, health }) => ({ id, online, room, freeMb, closed, load: load ?? null, freeDiskMb: freeDiskMb ?? null, health: healthLine(health) })) });
    return ok({ runners: listed });
  } catch {
    log("tex_bot_runners", { workspaceId: session.workspaceId, bot, why: "unread" });
    return no("unread");
  }
}

function settingsOf({ props, source, bot = null, botId = null, name = null, owner = null, path = null }) {
  const { system, choice, onlyMine, problems } = engineLinesOf(props, source);
  const environment = cardEnvironment(props);
  return {
    bot,
    botId,
    name,
    owner,
    path,
    system: source === "bot" ? system : null,
    choice,
    onlyMine,
    problems,
    environment: typeof environment === "string" ? environment : null,
    paused: source === "bot" && props.paused === "true",
    model: source === "bot" ? botRunner.ourModelOf(props) : null,
    helperLimit: source === "bot" ? botRunner.runSettings(props).helperLimit : null,
  };
}

/** One more run of a bot Tex runs: its grant, bound as the bot, for the person this call's own token stands for. */
async function runGrant({ store, session }, bot, { env = null, controlPlane = null } = {}, { openStore = storeForSession, resolve = resolveSession, attach = attachLinkCalls, bind = bindBot, wait, ...deps } = {}) {
  if (env === null || typeof controlPlane?.botRunGrant !== "function") return toolError("No control plane here. Call it over the TexMcp binding instead.");
  const found = await texBotCard(store, session, bot, deps);
  if (found.card === undefined) return no(found.why);
  const owner = found.card.owner.replace(/^@/, "");
  const asked = { workspaceId: session.workspaceId, bot, botName: found.card.name };
  const opened = await openForBot(asked, owner, { owner: `@${owner}`, bot }, env, { controlPlane, openStore, resolve, findCard: deps.findCard ?? runnerCard, attach }).catch(() => ({ skipped: true }));
  if (opened.skipped) return toolError("The bot's run couldn't be signed in just now. Try again in a minute.");
  const giveUp = async (reason) => {
    await controlPlane.botRunEnd(session.workspaceId, opened.mine).catch(() => null);
    log("tex_bot_grant", { workspaceId: session.workspaceId, bot, refused: reason });
    return toolError("The bot's run couldn't be signed in just now. Try again in a minute.");
  };
  if (opened.session.actorUserId !== session.actorUserId || opened.session.workspaceId !== session.workspaceId) return giveUp("somebody else");
  const bound = await bindRetried(() => bind(opened.store, { bot, name: opened.card.name }), wait);
  if (bound?.ok !== true) return giveUp("not bound");
  log("tex_bot_grant", { workspaceId: session.workspaceId, bot, grantId: opened.session.grantId ?? null });
  const answer = { accessToken: opened.grant.accessToken, expiresAt: Number.isFinite(opened.grant.expiresAt) ? opened.grant.expiresAt : null, grant: opened.mine.grants[0], workspaceId: session.workspaceId };
  // The token is in the data for Tex's code alone, never in the words a model could be shown.
  return ok(answer, { grant: answer.grant, expiresAt: answer.expiresAt });
}

/**
 * A run's own grants end, named by the caller's own handle, so it can only be the caller's bot whatever `bot` says. No
 * card is read for it and no flag is asked: a bot renamed, moved or paused mid-run never leaves a run's grant live.
 */
async function endRun({ store, session }, { bot, grants }, { controlPlane = null, env = null } = {}, { openWorkspace = workspaceClient } = {}) {
  if (typeof controlPlane?.botRunEnd !== "function") return toolError("No control plane here. Call it over the TexMcp binding instead.");
  const owner = await asPerson(store, session, bot).then((as) => speakerOf(as), () => "");
  if (owner === "") return no("unread");
  const ended = await controlPlane.botRunEnd(session.workspaceId, { owner, bot, grants }).catch(() => null);
  const status = ["ended", "none"].includes(ended?.status) ? ended.status : "unknown";
  // A turn whose grant ends is over, for what Agent Mail shows of the bot (`workspaceStore/texSigns.js`).
  if (status !== "unknown" && env !== null) await Promise.resolve(openWorkspace(env, session.workspaceId)?.texGiven({ act: "over", bot, runs: grants })).catch(() => null);
  log("tex_bot_end", { workspaceId: session.workspaceId, bot, grants: grants.length, ended: status });
  return ok({ ended: status });
}
