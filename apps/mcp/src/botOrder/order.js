/**
 * A bot's run order: the two `bot_run` operations behind the "Run order" row in its Setup (SUPA-359;
 * `docs/decisions/app-and-console/bot-run-order.md`), the same for the app's `/app/bots/run` and for an agent.
 *
 * - `{op: "order", bot, environment?}` (null for none) → the providers in the order the bot's runs try them (`chain.js`), what each
 *   signs in with, the ones that could be added, and the card's `revision`. With `environment`, as they would be on
 *   that one of its person's environments: the Environment row says which backups a change would lose.
 * - `{op: "order-save", bot, backups, revision}` → the backups in that order on the card's `fallbacks:` line. The
 *   main provider is never part of it. No backups writes the main provider's own name: an empty list would put the
 *   bot's own sign-in first again. A card without the line starts using its environment's shared logins by this.
 *
 * Provider names and counts only: never a token, an account slot or an account id. Only the bot's own person saves,
 * from the app or an owner connection no bot is bound to, because a save can change whose plan pays. Somebody else's
 * bot reads as its card's names alone; what its person has signed in is theirs.
 *
 * It stands beside `botRunner/` and reads through its exports, so the runner's own
 * files don't change for it.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { BUSY, runnerOn, unboundOwner } from "../botRunner/appRoute.js";
import { runnerCard } from "../botRunner/cards.js";
import { environmentSignInsOn } from "../botRunner/environmentSignIns.js";
import { noteProperties } from "../lists/properties.js";
import { setNoteProperty } from "../lists/setProperty.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { openNote } from "../tools/notes/noteChange.js";
import { toolWriteNote } from "../tools/notes/write.js";
import { PROVIDERS, providerSteps, savedLogins } from "./chain.js";
import { canChangeOf, environmentOfCard, sharedHarnessOn } from "../botRunner/sharedHarness.js";
import { withPayer } from "../botRunner/workspaceEnvironments.js";

const { cardEnvironment, environmentRef } = botEnvironment;
const { fallbacksOf, runSettings, runsOnCloudflare, sharesAccounts } = botRunner;

const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const IDS = PROVIDERS.map((each) => each.id);
const byHarness = (harness) => PROVIDERS.find((each) => each.harness === harness) ?? null;
const byId = (id) => PROVIDERS.find((each) => each.id === id);
const nameOf = (id) => byId(id).name;

const ok = (body) => [body, 200];
const refused = (message, extra = {}) => [{ error: "refused", message, ...extra }, 409];
const STALE = "This bot's setup changed since you opened it. Reload to see it now.";
const stale = () => refused(STALE, { stale: true });

/** Whether `ask` is one of the two operations, well formed or not. */
export const isOrderAsk = (ask) => ask !== null && typeof ask === "object" && (ask.op === "order" || ask.op === "order-save");

/** Whether an operation's fields are exactly its own, and shaped as they should be. */
export function validOrderAsk(ask) {
  const allowed = ask.op === "order" ? ["op", "bot", "environment"] : ["op", "bot", "backups", "revision"];
  if (Object.keys(ask).some((key) => !allowed.includes(key)) || typeof ask.bot !== "string" || !BOT.test(ask.bot)) return false;
  if (ask.op === "order") return ask.environment === undefined || ask.environment === null || (typeof ask.environment === "string" && environmentRef(ask.environment) !== null);
  return typeof ask.revision === "string" && ask.revision !== "" && ask.revision.length <= 512 &&
    Array.isArray(ask.backups) && ask.backups.length < IDS.length && ask.backups.every((id) => IDS.includes(id)) && new Set(ask.backups).size === ask.backups.length;
}

/** "2 shared logins, then this bot's own sign-in". */
export function usesWords(uses) {
  const words = uses.map((use) => (use.kind === "own" ? "this bot's own sign-in" : `${use.count} shared login${use.count === 1 ? "" : "s"}`));
  return words.join(", then ");
}

/** The card's environment, as a run reads it: its name, or null for none, a bad one, or shared logins switched off. */
function environmentIn(props, env) {
  const name = environmentSignInsOn(env) ? cardEnvironment(props) : null;
  return typeof name === "string" ? name : null;
}

/** What on a card its order is read from, and whose bot it is. */
const READ_FROM = ["runs_on", "harness", "billing", "environment", "fallbacks", "fallback", "coordinator", "belongs_to", "mail_name"];

/**
 * The version a save names: of those lines alone, not of the whole card. A new model or daily limit, or a bot writing
 * in its own card, changes nothing about the order, so it never refuses a ranking somebody is part-way through.
 */
async function revisionOf(props) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(READ_FROM.map((key) => props[key] ?? null))));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The word the card already uses for a provider (`claude-haiku` picks a model `claude` does not), or its plain one. */
function cardWord(props, id) {
  const said = [props.fallbacks, props.fallback].flatMap((line) => (Array.isArray(line) ? line : typeof line === "string" ? line.replace(/^\s*\[|\]\s*$/g, "").split(",") : []));
  const harness = byId(id).harness;
  // Which provider a word names is the card reader's to say, asked on a card whose main one is another.
  const probe = { ...props, harness: harness === "codex" ? "claude-code" : "codex" };
  return said.map((word) => word.trim().toLowerCase()).find((word) => /^[a-z-]+$/.test(word) && fallbacksOf({ ...probe, fallbacks: [word] })[0]?.harness === harness) ?? id;
}

/** Why a bot's order can't be set here, or null: it is for a bot Context runs on a plan's sign-in. */
function notOrdered(props) {
  if (!runsOnCloudflare(props)) return "Run order is only for a bot Context runs.";
  if (runSettings(props).billing !== botRunner.CLAUDE_SIGN_IN) return "This bot pays with its own API key, so it has no run order.";
  return null;
}

/** The whole answer to `order`, for the card at `path` with `props`, on `environment`. */
async function orderOf({ props, path, bot, store, env, session, environment }) {
  const { name = null } = environmentRef(environment) ?? {};
  const flagOn = sharedHarnessOn(session);
  const cardRaw = cardEnvironment(props);
  let logins;
  let harnessLogins;
  if (flagOn) {
    // Under the shared-login Harness flag the environment note must be readable as the session, as status and switch read it.
    const preview = environment === null
      ? null
      : await environmentOfCard({ props: environment === cardRaw ? props : { ...props, environment }, path, store, session, env });
    logins = await savedLogins(store, bot, preview === null ? null : preview.name, preview?.payer);
    const own = cardRaw === null ? null : environment === cardRaw ? preview : await environmentOfCard({ props, path, store, session, env });
    harnessLogins = own === preview ? logins : await savedLogins(store, bot, own === null ? null : own.name, own?.payer);
  } else {
    // Another member's (`workspaceEnvironments.js`): theirs are the logins it counts, and none once they have left.
    const whose = name === null ? null : await withPayer({ name }, path, environment, { env, store });
    logins = await savedLogins(store, bot, whose === null ? null : name, whose?.payer);
    harnessLogins = logins;
  }
  const main = byHarness(runSettings(props).harness);
  const read = (each) => providerSteps({ props: each, bot, logins, environment, env, session });
  const now = await read(props);
  const others = IDS.filter((id) => id !== main.id);
  // What each provider would sign in with once the card has its line, for the ones not in use.
  const possible = await read({ ...props, fallbacks: [main.id, ...others.map((id) => cardWord(props, id))] });
  const position = (id) => now.findIndex((row) => row.harness === byId(id).harness);
  const onCard = fallbacksOf(props).map(({ harness }) => byHarness(harness).id);
  const row = (id, from) => {
    const uses = from.find((each) => each.harness === byId(id).harness)?.uses ?? [];
    return { id, name: nameOf(id), uses, words: uses.length === 0 ? (environment === null ? "no login" : `no login in ${environment}`) : usesWords(uses) };
  };
  const inUse = now.map(({ harness }) => byHarness(harness).id);
  const shared = Object.values(logins.shared).reduce((sum, accounts) => sum + accounts.length, 0);
  // A coordinating bot's first Codex run had no tools (SUPA-325): not offered to one until a real run is proven.
  const held = props.coordinator === "on" ? ["codex"] : [];
  return {
    main: { ...row(main.id, now), position: position(main.id) === -1 ? null : position(main.id) + 1 },
    backups: inUse.filter((id) => id !== main.id).map((id) => ({ ...row(id, now), position: position(id) + 1 })),
    // On the card, with nothing to sign in with: never tried, so never numbered, and gone from the card on a save.
    drops: onCard.filter((id) => !inUse.includes(id)).map((id) => ({ id, name: nameOf(id) })),
    available: others.filter((id) => !onCard.includes(id) && !held.includes(id) && possible.some((each) => each.harness === byId(id).harness)).map((id) => row(id, possible)),
    // Whether the card has its line: without it the bot's own sign-in goes first, and the first save changes that.
    sharing: sharesAccounts(props),
    environment,
    sharedLogins: shared,
    // A bot whose bot's own sign-in is what Setup tests can change its main provider; with the shared-login Harness
    // flag on, any bot with a login (own or shared) can (SUPA-361).
    harnessChanges: flagOn ? canChangeOf(props, harnessLogins) : logins.own[main.harness] === true,
  };
}

/** One operation: `[body, status]`. `store.actor` is the session's person. */
export async function orderAct(ask, store, session, env, { consoleDoor = false } = {}) {
  if (!hasScope(session, SCOPE_READ)) return [{ error: "forbidden" }, 403];
  if (!validOrderAsk(ask)) return [{ error: "invalid_request" }, 400];
  if (!runnerOn(env)) return ok({ on: false });
  const saving = ask.op === "order-save";
  if (saving && !hasScope(session, SCOPE_WRITE)) return [{ error: "forbidden" }, 403];
  const card = await runnerCard(store, ask.bot).catch(() => undefined);
  if (card === undefined) return refused(BUSY);
  if (card === null) return refused("Add the bot first.");
  const person = consoleDoor && session?.actorClientId === "context_console";
  if (!card.mine) {
    if (saving || ask.environment !== undefined) return refused("Only the bot's own person changes how it runs.");
    const why = notOrdered(card.props);
    if (why !== null) return refused(why);
    const names = [runSettings(card.props), ...fallbacksOf(card.props)].map(({ harness }) => ({ id: byHarness(harness).id, name: byHarness(harness).name }));
    return ok({ on: true, mine: false, names });
  }
  if (saving && !person && (consoleDoor || !(await unboundOwner(store, session, card)))) return refused("Only the bot's own person changes its run order, in its Setup or on their own connection.");

  const privacy = await loadPrivacyState(store);
  if (privacy.error) return refused(BUSY);
  const args = [store, session.scope, privacy.rules, privacy.overrides];
  const note = await openNote(...args, card.path);
  if (!note.etag || !note.body) return refused(BUSY);
  // The card as its note says it now; the lookup's copy may trail an edit. Whose it is was checked on that copy.
  const props = noteProperties(note.body);
  if (["belongs_to", "mail_name"].some((key) => (props[key] ?? null) !== (card.props[key] ?? null))) return stale();
  const why = notOrdered(props);
  if (why !== null) return refused(why);
  const read = (each, environment) => orderOf({ props: each, path: card.path, bot: ask.bot, store, env, session, environment }).catch(() => null);

  if (!saving) {
    const order = await read(props, ask.environment === undefined ? environmentIn(props, env) : environmentSignInsOn(env) ? ask.environment : null);
    return order === null ? refused("Couldn't load logins. Try again.") : ok({ on: true, mine: true, revision: await revisionOf(props), ...order });
  }

  if (ask.revision !== (await revisionOf(props))) return stale();
  const environment = environmentIn(props, env);
  const before = await read(props, environment);
  if (before === null) return refused("Couldn't load logins. Try again.");
  if (ask.backups.includes(before.main.id)) return refused(`${before.main.name} is this bot's main provider, so it can't also be a backup.`);
  if (before.sharedLogins === 0) return refused(environment === null ? "Pick an environment with a login first." : `No logins in ${environment} yet. Add one in the environment to set a run order.`);
  const usable = [...before.backups, ...before.available].map((each) => each.id);
  const missing = ask.backups.find((id) => !usable.includes(id));
  if (missing !== undefined) {
    return refused(missing === "codex" && props.coordinator === "on" ? "Codex can't be a backup for a bot that coordinates threads yet." : `${nameOf(missing)} has no login this bot can use${environment === null ? "" : ` in ${environment}`}. Leave it out, or add one there first.`);
  }
  const lines = ask.backups.length === 0 ? [before.main.id] : ask.backups.map((id) => cardWord(props, id));
  const changed = setNoteProperty(note.body, "fallbacks", lines);
  if (changed.error) return refused("This bot's card couldn't be changed. Check its front matter.");
  const written = await toolWriteNote(...args, { path: card.path, content: changed.text, expected_etag: note.etag });
  if (written.isError) {
    const latest = await openNote(...args, card.path);
    return latest.body && (await revisionOf(noteProperties(latest.body))) !== ask.revision ? stale() : refused("Couldn't save the run order. Try again.");
  }
  log({ op: ask.op, workspaceId: store?.actor?.workspaceId, bot: ask.bot, backups: ask.backups.length, sharing: before.sharing });
  const next = noteProperties(changed.text);
  const after = await read(next, environment);
  if (after === null) return ok({ on: true, ok: true, dropped: before.drops });
  return ok({ on: true, ok: true, dropped: before.drops, order: { on: true, mine: true, revision: await revisionOf(next), ...after } });
}

/** Ids and counts only. */
function log(fields) {
  try {
    console.log(JSON.stringify({ event: "bot_run_order", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}
