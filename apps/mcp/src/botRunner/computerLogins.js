/**
 * What a bot's run on its person's kept computer may have logins for (docs/decisions/app-and-console/computer-logins.md).
 *
 * - `readForLogins` reads the card and its environment once and answers from those very words: the settings, the
 *   environment, and `version`, the hash the person approves. An edit between two reads can't slip past the approval, and
 *   a yes given before GitHub was offered there doesn't cover it.
 * - `loginsFor` names the websites whose login the environment's own person saved for it, from the vault's own list: the
 *   bot's person, or the member whose environment the card names (`workspaceEnvironments.js`). Nobody else's is named.
 *
 * Which path of which website a login may be sent to is `allowedAddress`, asked again on every request (`http/loginOut.js`).
 */

import { call } from "../machines/jobCalls.js";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { OPENROUTER_MODEL } from "../../../../infra/bot-runner/src/openRouter.js";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import { PLAN_MODEL_API_PATHS } from "../../../../packages/shared/src/texContract/planModel.cjs";
import { etagHex } from "../../../../packages/shared/src/texContract/objectEtag.cjs";
import { sha256Hex } from "../controlPlane/client.js";
import { noteProperties } from "../lists/properties.js";
import { listMeta } from "../vault/entries.js";
import { CHATGPT_HOST, codexAddress, codexWayOut } from "../http/codexSignIn.js";
import { GITHUB_HOSTS, githubFor, githubRequest } from "../http/githubOut.js";
import { contextHostOf } from "./environment.js";
import { environmentKeys } from "./environmentOpenRouter.js";
import { environmentSignInsOn } from "./environmentSignIns.js";
import { readNoteText } from "./texBotCard.js";
import { withPayer } from "./workspaceEnvironments.js";

const { cardEnvironment, environmentPathOf, hostOf, parseEnvironment } = botEnvironment;

export const CLAUDE_HOST = "api.anthropic.com";
export const OPENAI_HOST = "api.openai.com";
/** Context's own to add (`githubOut.js`): one a person saved could reach more than the environment's repositories. */
const GITHUBS = ["github.com", "githubusercontent.com"];

const under = (host, parent) => host === parent || host.endsWith(`.${parent}`);

/** `{version, parts, props, environment}` from one read of each note, or `{skip}` when either isn't there or can't be read. */
export async function readForLogins(card, { store, session, env, readNote, callWorkspace }) {
  const note = await readNoteText(store, session, card.path, readNote).catch(() => null);
  if (note === null) return { skip: "no card" };
  const props = { ...noteProperties(note.text) };
  const name = cardEnvironment(props);
  // Bind the paid route to the exact card. A change in provider must not reuse
  // an approval given for a local subscription.
  // A list, even a one-item list, is not a billing choice. runSettings defaults
  // unknown spellings to a subscription, which must never select a paid card's route.
  if ((props.billing !== undefined && !botRunner.BILLINGS.includes(props.billing)) || Array.isArray(props.model)) return { skip: "bad environment" };
  const settings = botRunner.runSettings(props);
  const flash = ["deepseek-key", "openrouter-key"].includes(settings.billing);
  if (flash && (!note.noteId || (card.botId && card.botId !== note.noteId))) return { skip: "bad environment" };
  if (flash && (!name || props.harness !== "claude-code" || props.model !== (props.billing === "openrouter-key" ? OPENROUTER_MODEL : "deepseek-flash") || props.runs_on !== "computer")) return { skip: "bad environment" };
  if (!flash && /^deepseek[/-]/i.test(String(props.model ?? "").trim())) return { skip: "bad environment" };
  let environment = null;
  let words = null;
  let place = null;
  if (name !== null) {
    const path = typeof name === "string" ? environmentPathOf(card.path, name) : null;
    if (path === null) return { skip: "bad environment" };
    const read = await readNoteText(store, session, path, readNote).catch(() => null);
    if (read === null) return { skip: "no environment" };
    words = read.text;
    place = path;
    const parsed = parseEnvironment(words, name);
    if (parsed.error) return { skip: "bad environment" };
    environment = await withPayer(parsed.environment, card.path, name, { env, store, callWorkspace }).catch(() => undefined);
    if (environment === undefined) return { skip: "unread" };
    if (environment === null) return { skip: "no environment" };
  }
  if (flash) {
    if (!environment || environment.payer) return { skip: "bad environment" };
    environment = { ...environment, flash: props.billing };
  }
  const github = await githubFor(env, store.actor?.workspaceId, environment?.repos);
  // `parts` only say which of the two changed since a yes; picking another environment is a change of the card.
  const [version, ofCard, ofEnvironment] = await Promise.all([[flash ? ["context-logins:flash:v2", note.noteId, store.actor.userId] : "context-logins:v2", card.path, name, note.text, words, github], [card.path, note.text], [name, words]].map((each) => sha256Hex(JSON.stringify(each))));
  // What one approval for all of this person's bots names: the environment alone, by its place and exact words. The card is
  // named by its note, so the workspace object can tell whether anybody else saved it (`workspaceStore/noteSavers.js`).
  const wide = flash || environment === null || note.noteId === null ? undefined : { environment: name, version: await sha256Hex(JSON.stringify(["context-logins-all:v1", place, name, words, github])), note: note.noteId, etag: etagHex(new TextEncoder().encode(note.text)) };
  // Owner opt-in for a single paid card. Keep the exact review challenge distinct
  // from the existing grant presented to admission and checked again on revocation.
  const exactVersion = version;
  let instruction, retained;
  if (flash && settings.computer && settings.computer !== botRunner.ANY_COMPUTER) {
    const { workspaceId, userId: ownerId } = store.actor;
    const bot = botFolders.cardMailName({ props, slug: card.path.split("/").at(-2) });
    const header = /^\uFEFF?---\r?\n[\s\S]*?\n---[ \t]*\r?(?:\n|$)/.exec(note.text)?.[0];
    if (header && bot) {
      // Context stamps a plain modified date when it saves the first edit of a new day.
      // Ignore only that metadata line and its parsed value. Keep the review challenge exact.
      const bound = { ...props };
      const stableHeader = header.replace(/^modified: (\d{4}-\d{2}-\d{2})\r?\n/m, (line, date) => {
        if (bound.modified !== date) return line;
        delete bound.modified;
        return "";
      });
      const scope = await sha256Hex(JSON.stringify(["instruction-consent:v1", workspaceId, ownerId, bot, card.path, note.noteId, stableHeader, bound, name, words, github]));
      instruction = { scope, machineId: settings.computer, note: note.noteId, etag: etagHex(new TextEncoder().encode(note.text)) };
      const answer = await (callWorkspace ?? call)(env, workspaceId, "ws.machine.logins", {
        act: "instruction-version", ownerId, bot, instruction,
      }).catch(() => null);
      if (answer?.ok && typeof answer.version === "string") retained = answer.version;
    }
  }
  return { version: retained ?? version, exactVersion, instruction, ...(flash ? { cardId: note.noteId, cardEtag: etagHex(new TextEncoder().encode(note.text)) } : {}), ...(wide === undefined ? {} : { wide }), parts: { card: ofCard, environment: ofEnvironment }, props, environment };
}

/** Whether a saved login for `host` may leave through a computer at all: one exact public name, never Context's own. */
function hostAllowed(host, env) {
  const own = contextHostOf(env);
  if (typeof host !== "string" || hostOf(host) !== host || host.startsWith("*.") || !host.includes(".") || /^[0-9.]+$/.test(host)) return false;
  return host !== own && !under(host, "context.lc") && !under(host, CHATGPT_HOST) && !GITHUBS.some((each) => under(host, each));
}

/** `{hosts, claude?, codex?}` for `environment`, from what its own person saved, as an assignment says it, or null when there is none. */
export async function loginsFor(store, environment, env, { list = listMeta, route } = {}) {
  const user = environment?.payer ?? store?.actor?.userId;
  if (environment === null || typeof user !== "string" || user === "") return null;
  const entries = await list(store, store.encryptionKey, store.actor.workspaceId, { requireComplete: !!environment.flash });
  if (environment.flash && route) {
    // Resolve once per assignment. Only the workspace receives the reference.
    const matches = entries.filter(({ meta }) => meta?.createdBy === user && meta.runner?.bot === route.bot);
    const latest = matches.sort((a, b) => Number(b.meta.updatedAt ?? 0) - Number(a.meta.updatedAt ?? 0))[0];
    const entry = latest?.meta.runner.billing === environment.flash ? latest :
      environment.flash === "openrouter-key" && !environment.payer && environmentSignInsOn(env)
        ? environmentKeys(entries, user, environment.name)[0] : null;
    if (!entry?.id) return null;
    route.entry = entry.id;
  }
  const mine = entries.map(({ meta }) => meta).filter((meta) => meta?.createdBy === user);
  const saved = mine.flatMap(({ runnerNetwork: each }) => (each?.environment === environment.name && hostAllowed(each.host, env) ? [each] : []));
  const signedIn = (harness) => environmentSignInsOn(env) && mine.some(({ madeBy, runnerEnvironment: each }) => madeBy === "bot-runner" && each?.environment === environment.name && each.harness === harness && each.off !== true);
  const keyFor = (host, header) => saved.some((each) => each.host === host && each.header.toLowerCase() === header);
  const claude = signedIn("claude-code") ? "sign-in" : keyFor(CLAUDE_HOST, "x-api-key") ? "key" : null;
  const key = keyFor(OPENAI_HOST, "authorization");
  // A plan before a key that costs money, as for Claude; the key is still there for the bot's other programs.
  const codex = signedIn("codex") && codexWayOut(env) !== null ? "sign-in" : key ? "key" : null;
  const github = await githubFor(env, store.actor.workspaceId, environment.repos);
  if (environment.flash) {
    const sites = saved.map(({ host }) => host).filter((host) => ![CLAUDE_HOST, CHATGPT_HOST, OPENAI_HOST, "openrouter.ai", "api.deepseek.com"].includes(host));
    // The CLI speaks the Messages protocol to its local forwarder. Only
    // the gateway makes the upstream request, exclusively to OpenRouter.
    const hosts = [...new Set([CLAUDE_HOST, ...(github ? GITHUB_HOSTS : []), ...sites])];
    if (hosts.length > 40) throw new Error("Too many computer login hosts");
    return { claude: "key", hosts };
  }
  const hosts = [...new Set([...(github ? GITHUB_HOSTS : []), ...(claude ? [CLAUDE_HOST] : []), ...(codex === "sign-in" ? [CHATGPT_HOST] : []), ...(key ? [OPENAI_HOST] : []), ...saved.map(({ host }) => host).filter((host) => host !== CLAUDE_HOST && host !== OPENAI_HOST)])].slice(0, 40);
  return hosts.length === 0 ? null : { hosts, ...(claude ? { claude } : {}), ...(codex ? { codex } : {}) };
}

const OPENAI = new Map([["/v1/responses", "POST"], ["/v1/responses/compact", "POST"], ["/v1/models", "GET"]]);
/**
 * Words of a path where websites hand out or change logins. A run may use one, never make itself another. A word that only
 * ends in one counts too (`createtoken`); of those that end in "key" only the ones that open something, so not "monkeys".
 */
const MAKES_LOGINS = /^(o?auth2?|keys?|creds?|log-?in|sign-?in|authorize|service-?accounts?)$|(tokens?|secrets?|passwords?|passwd|credentials?|(api|access|admin|auth|client|deploy|ephemeral|private|secret|security|service|signing|ssh|user)-?keys?)$/;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/** A path's parts in every spelling a server might read them in, or null when it is escaped past telling. */
function partsOf(path) {
  const parts = [];
  let text = path;
  for (let pass = 0; pass < 3; pass += 1) {
    parts.push(...text.split(/[/\\;]/));
    let next;
    try {
      next = decodeURIComponent(text);
    } catch {
      return null;
    }
    if (next === text) return parts;
    text = next;
  }
  return null;
}

/** Whether one part of a path names a login, in any of the ways names are joined: `api_tokens`, `x:createToken`, `tokens.json`. */
function makesLogins(part) {
  const pieces = part.split(/[^A-Za-z0-9]+/);
  const words = pieces.flatMap((piece) => piece.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/));
  // The pieces as well as their words: a website that ignores capitals reads `toKens` as `tokens`.
  return [...pieces, ...words, ...pieces.slice(1).map((piece, at) => `${pieces[at]}-${piece}`), ...words.slice(1).map((word, at) => `${words[at]}-${word}`)].some((word) => MAKES_LOGINS.test(word.toLowerCase()));
}

/**
 * Where a package registry keeps an account, on npm's own or one that copies its addresses under any folder: its sign-in
 * answers with a new token, and its profile takes a new password. Neither path has a word that says so.
 */
function registryAccount(parts, method) {
  const names = parts.filter((part) => part !== "").map((part) => part.toLowerCase());
  const profile = names.some((name, at) => name === "user" && names[at - 1] === "v1" && names[at - 2] === "npm");
  return names.some((name) => name.startsWith("org.couchdb.user")) || (profile && method !== "GET" && method !== "HEAD");
}

/** The address as it is sent on, when a login for `hosts` may be sent to it with `method`; null otherwise. */
export function allowedAddress(address, method, hosts, repos = []) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  // Read once: what is checked here is what is sent, whatever dots or capitals the tool wrote.
  url.hash = "";
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") return null;
  if (!METHODS.has(method) || !hosts.includes(url.hostname)) return null;
  if (url.hostname === CLAUDE_HOST) return method === "POST" && PLAN_MODEL_API_PATHS.includes(url.pathname) && ["", "?beta=true"].includes(url.search) ? url : null;
  if (url.hostname === OPENAI_HOST) return OPENAI.get(url.pathname) === method && /^(\?client_version=[0-9A-Za-z.-]{1,40})?$/.test(url.search) ? url : null;
  if (url.hostname === CHATGPT_HOST) return codexAddress(url, method) ? url : null;
  if (GITHUB_HOSTS.includes(url.hostname)) return githubRequest(url, method, repos) === null ? null : url;
  const parts = partsOf(url.pathname);
  return parts === null || parts.some((part) => makesLogins(part) || /[\u0000-\u001f]/.test(part)) || registryAccount(parts, method) ? null : url;
}
