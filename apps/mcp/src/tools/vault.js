/**
 * `vault_list`, `vault_add_link`, `vault_share_link` and `vault_view_link`.
 *
 * An agent can see which logins and secrets it may use and ask for a link,
 * and nothing more: every change to a vault (saving, editing, sharing), and
 * every look at a value, is made by the person on a signed-in page, through
 * the control plane (`apps/convex/functions/vault.ts`). No tool here opens a
 * secret part.
 */

import { recordChange } from "../activity/record.js";
import { listMeta, actorMayUse, actorMaySee, isEntryId, readMeta } from "../vault/entries.js";
import { firstUseAllowed } from "../vault/asks.js";
import { noteUse } from "../vault/usage.js";
import { ProxyRefused, proxyFetch, proxyPin } from "../vault/proxy.js";
import { ENVS, SINGLE, entryType, isFieldName } from "../vault/fields.js";
import { cardLabel } from "../vault/card.js";
import { openVault, otherVaultNames } from "../vault/reach.js";
import { toolError, toolText } from "./results.js";

const NO_LINKS = "The vault is not available on this deployment.";
/** Bug report 4ed86655: thirteen tries in one group chat, each told "try again in a minute", for a link it can never have. */
const CHAT_CANNOT_SAVE =
  "A save link can't be made from this group chat for that workspace, and trying again won't change it. " +
  "Ask the person to text you in their own chat with you, where you can send them the link, or name a shared workspace this chat reaches with context.";
const EMPTY = "Nothing saved here yet. vault_add_link gives the person a private link to save a login, a secret or a card.";

/** "OPENAI_API_KEY [dev, prod]", "Account number": names and where they are set, never values. */
function describeFields(fields) {
  return (Array.isArray(fields) ? fields : [])
    .map((field) => {
      if (!field?.perEnv) return field?.name;
      const set = (field.set ?? []).filter((env) => env !== SINGLE);
      return `${field.name} [${set.length > 0 ? set.join(", ") : "no values yet"}]`;
    })
    .filter(Boolean)
    .join("; ");
}

/** The switch on the save and edit pages that pins a key to one site; without it `fetch` is refused as `not_pinned`. */
const AI_SWITCH = '"Let my AIs use it, never shown the key"';

/** `proxied`: this connection can make requests through Context, so a secret that is not set up for them says so. */
function describeEntry({ id, meta }, proxied) {
  const type = entryType(meta);
  const sites = (meta.sites ?? []).join(", ");
  // A card is named by its summary and filled with send action fill_card; its fields are the card's own parts.
  if (type === "card") {
    return `- ${meta.name || "(unnamed)"} (card: ${cardLabel(meta)}, ${sites ? `pays on ${sites}` : "pays on any site"}, fill_card asks the person each time) id: ${id}`;
  }
  const fields = describeFields(meta.fields);
  const pin = proxyPin(meta);
  return [
    `- ${meta.name || "(unnamed)"} (${type === "login" ? "login" : "secret"}${sites ? `, fills on ${sites}` : ""}${pin ? `, usable through fetch on ${pin.host}` : proxied && type === "secret" ? `, not usable through fetch or send action api until the person edits it in the Vault and turns on ${AI_SWITCH}` : ""})`,
    fields ? `fields: ${fields}` : "",
    `id: ${id}`,
  ]
    .filter(Boolean)
    .join(" ");
}

export async function toolVaultList(store, args) {
  if (args?.fetch !== undefined) return toolVaultFetch(store, args.fetch);
  // This vault, and every other one the connection reaches, each under its own name (`vault/reach.js`): a group chat's
  // own home has no vault, and its list said "Nothing saved here yet" over a login saved in its workspace (2026-11-12).
  // A store opened for one named workspace has no `openContext`, so a call that names one lists that vault alone.
  const elsewhere = await Promise.all(
    otherVaultNames(store).map(async (name) => {
      const vault = await openVault(store, name);
      // Another workspace that can't be read is left out, never the whole list.
      return vault === null ? null : { name, entries: await usableEntries(vault).catch(() => []) };
    }),
  );
  const here = await usableEntries(store);
  const others = elsewhere.filter((found) => found !== null && found.entries.length > 0);
  const line = (entry) => describeEntry(entry, Boolean(store?.vaultProxy));
  const count = here.length + others.reduce((sum, found) => sum + found.entries.length, 0);
  if (count === 0) return toolText(EMPTY);
  return toolText(
    [
      `${count} saved entr${count === 1 ? "y" : "ies"} this person may use:`,
      ...here.map(line),
      ...others.flatMap(({ name, entries }) => [`In ${name}:`, ...entries.map(line)]),
      "Values are never shown to you. The browser fills a login, or one field, on the sites listed; the person sees values on the page vault_view_link gives them.",
    ].join("\n"),
  );
}

/** A vault's entries its caller may use; none when it has no key. */
async function usableEntries(store) {
  const keys = store?.encryptionKey;
  const { workspaceId } = store?.actor ?? {};
  if (!keys || typeof workspaceId !== "string") return [];
  return (await listMeta(store, keys, workspaceId)).filter(({ meta }) => actorMayUse(meta, store.actor));
}

function clip(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : undefined;
}

function describe(minted, what, more = []) {
  return toolText(
    [
      `${what}: ${minted.url}`,
      "It opens only for this person, signed in, for 30 minutes; the page says so, so don't. Once they save, you're told and carry on by yourself.",
      ...more,
    ].join("\n"),
  );
}

export async function toolVaultAddLink(store, args) {
  const calls = store?.vaultLinks;
  if (!calls) return toolError(NO_LINKS);
  if (calls.chatCannot === true) return toolError(CHAT_CANNOT_SAVE);
  const type = args?.type === "secret" || args?.type === "card" ? args.type : args?.type === undefined || args?.type === "login" ? "login" : null;
  if (type === null) return toolError('type is not one of the three: pass "login", "secret" or "card".');
  const fields = Array.isArray(args?.fields) ? args.fields.map((name) => (typeof name === "string" ? name.trim() : "")) : [];
  if (fields.length > 30 || fields.some((name) => !isFieldName(name)) || (type === "card" && fields.length > 0)) {
    return toolError("fields are up to 30 names like OPENAI_API_KEY or Account number, and none for a card. Pass up to 30 plain names, or none.");
  }
  // A login only ever fills on its site, so the page opens with it filled in (Dev2, 2026-10-24: Instacart's came blank).
  if (type === "login" && !clip(args?.site, 300)) return toolError("Pass site, the website the login is for, e.g. instacart.com, so the page has it filled in.");
  const minted = await calls.request({
    kind: "add",
    type,
    ...(clip(args?.name, 80) ? { name: clip(args.name, 80) } : {}),
    ...(clip(args?.site, 300) ? { site: clip(args.site, 300) } : {}),
    ...(fields.length > 0 ? { fields } : {}),
    ...(args?.perEnv === false ? { perEnv: false } : args?.perEnv === true || type === "secret" ? { perEnv: true } : {}),
  });
  if (minted === null || typeof minted.url !== "string") return toolError("That link could not be made right now. Try again in a minute; if it fails again, tell the person.");
  return describe(minted, type === "secret" ? "Link to save the secret" : type === "card" ? "Link to save the card" : "Link to save the login", type === "secret" && store.vaultProxy ? [`If you will call an API with this key (send action api), also ask them to turn on ${AI_SWITCH} on that page: without it you can't use the key.`] : []);
}

export async function toolVaultShareLink(store, args) {
  const calls = store?.vaultLinks;
  if (!calls) return toolError(NO_LINKS);
  if (store?.actor?.workspaceKind === "personal") {
    return toolError(
      "Logins in a personal workspace stay personal. To share one, the person saves it in the shared workspace first (vault_add_link with context set to that workspace).",
    );
  }
  if (!isEntryId(args?.entry)) return toolError("entry must be a login id from vault_list. List the vault and pass one.");
  const handle = typeof args?.with === "string" ? args.with.trim().replace(/^@/, "").toLowerCase() : "";
  if (!/^[a-z0-9-]{2,32}$/.test(handle)) return toolError("with must be the person's @handle. Pass it, like @sam.");
  const keys = store.encryptionKey;
  const meta = keys ? await readMeta(store, keys, store.actor.workspaceId, args.entry) : null;
  if (meta === null || !actorMayUse(meta, store.actor)) return toolError("There is no such login in vault_list. List the vault with vault_list and pass a login id from it.");
  const minted = await calls.request({ kind: "share", entryId: args.entry, handle });
  if (minted === null || typeof minted.url !== "string") {
    return toolError(`That link could not be made. Check that @${handle} is a member of this workspace; if not, invite them first.`);
  }
  return describe(minted, `Link to share ${meta.name || "the login"} with @${handle}`);
}

export async function toolVaultViewLink(store, args) {
  const calls = store?.vaultLinks;
  if (!calls) return toolError(NO_LINKS);
  if (!isEntryId(args?.entry)) return toolError("entry must be an id from vault_list. List the vault and pass one.");
  const env = args?.env === undefined ? undefined : ENVS.includes(args.env) ? args.env : null;
  if (env === null) return toolError(`env is not one of ${ENVS.join(", ")}: pass one of those, or leave env out.`);
  const keys = store.encryptionKey;
  const meta = keys ? await readMeta(store, keys, store.actor?.workspaceId, args.entry) : null;
  if (meta === null || !actorMayUse(meta, store.actor)) return toolError("There is no such entry in vault_list. List the vault with vault_list and pass an id from it.");
  if (!actorMaySee(meta, store.actor)) {
    return toolError("This key was given to the person for their AIs to use, not to see. Ask whoever saved it to let them see it in the Vault.");
  }
  const minted = await calls.request({ kind: "view", entryId: args.entry, ...(env ? { env } : {}) });
  if (minted === null || typeof minted.url !== "string") return toolError("That link could not be made right now. Try again in a minute; if it fails again, tell the person.");
  return describe(minted, `Link to see ${meta.name || "the entry"}`);
}

const NO_PROXY = "Requests through Context are not available on this connection.";

function describeAnswer(answer) {
  const lines = [`${answer.status} from ${answer.host}${answer.path}`];
  for (const [name, value] of Object.entries(answer.headers)) lines.push(`${name}: ${value}`);
  if (answer.hidden) lines.push("(the answer held the key; Context replaced it with [hidden by Context])");
  lines.push("", answer.body);
  return lines.join("\n");
}

/**
 * `vault_list` with `fetch`: one web request through Context with one entry's
 * field added on the way out. The model names the entry, the field and the
 * address; it never holds the value, and the answer it gets back has the
 * value blanked out of it (`vault/proxy.js`). Every use, and every refusal
 * after the entry was found, is an audit entry carrying the address but never
 * its query, a header value or a body.
 */
export async function toolVaultFetch(store, request) {
  const proxy = store?.vaultProxy;
  if (!proxy) return toolError(NO_PROXY);
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return toolError("fetch is not an object: pass { entry, field, env?, url, method?, headers?, body? }.");
  }
  if (!isEntryId(request.entry)) return toolError("fetch.entry must be an id from vault_list. List the vault and pass one.");
  let host = null;
  let path = null;
  try {
    host = new URL(request.url).hostname;
    path = new URL(request.url).pathname;
  } catch {}
  const audit = (action, details) =>
    recordChange(store, action, "private", [], {
      entry_id: request.entry,
      env: typeof request.env === "string" ? request.env : null,
      method: typeof request.method === "string" ? request.method.toUpperCase().slice(0, 8) : "GET",
      host,
      path,
      team_visible: false,
      ...details,
    }).catch(() => {});
  try {
    const answer = await proxyFetch(store, request, {
      allowed: proxy.allowed ?? ((use) => firstUseAllowed(store, use)),
      fetchImpl: proxy.fetch,
    });
    await audit("vault_proxied", { status: answer.status, hidden: answer.hidden });
    await noteUse(store, request.entry, { method: request.method, path }).catch(() => false);
    return toolText(describeAnswer(answer));
  } catch (error) {
    if (!(error instanceof ProxyRefused)) throw error;
    if (error.code !== "not_found" && error.code !== "no_key") await audit("vault_proxy_refused", { reason: error.code });
    return toolError(error.message);
  }
}
