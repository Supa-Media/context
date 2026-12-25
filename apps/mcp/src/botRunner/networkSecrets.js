/**
 * A bot runner environment's network secrets (`projects/bot-runner/environments-brief.md`, SUPA-208): a value sent in
 * one header to one host, sealed in the person's workspace vault like the bot's model credential (`credential.js`)
 * and never on the environment's note. A run gets them from `/runner/start` (`gate.js`), and the runner hands each to
 * a Cloudflare outbound intercept (`infra/bot-runner/src/egress.js`), which adds the header outside the container:
 * the bot reaches the host without ever holding the value.
 *
 * Only the person saves one, in the app (`appRoute.js` op `secret`); an agent gets a link to the bot's page, never the
 * value (`mcpAct.js`). Listing answers the environment, host, header and scheme, never a value. One entry per person,
 * environment and host: its sealed meta says so (`runnerNetwork`) with whoever saved it (`createdBy`), and only an
 * entry the asking person saved is ever listed, opened or removed.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import { deleteEntry, listMeta, newEntryId, readSecret, writeEntry } from "../vault/entries.js";
import { credentialShaped } from "./credential.js";

const { headerOf, headerValueOf, hostOf, schemeOf, validName } = botEnvironment;

/** The most network secrets one environment holds (each is one of the container's 128 intercepts). */
export const MAX_NETWORK_SECRETS = 32;

const userOf = (store) => (typeof store?.actor?.userId === "string" && store.actor.userId !== "" ? store.actor.userId : null);
const keysOf = (store) => store?.encryptionKey;
const workspaceOf = (store) => store?.actor?.workspaceId;

/** This person's network secret entries for `environment`: `[{id, meta}]`. */
async function entriesOf(store, environment) {
  const user = userOf(store);
  if (user === null || !validName(environment)) return [];
  const entries = await listMeta(store, keysOf(store), workspaceOf(store));
  return entries.filter((entry) => entry.meta?.runnerNetwork?.environment === environment && entry.meta?.createdBy === user && typeof entry.meta.runnerNetwork.host === "string");
}

/** `[{environment, host, header, scheme}]` for this person's `environment`: never a value. */
export async function listNetworkSecrets(store, environment) {
  const entries = await entriesOf(store, environment).catch(() => []);
  return entries
    .map(({ meta }) => ({ environment, host: meta.runnerNetwork.host, header: meta.runnerNetwork.header, scheme: meta.runnerNetwork.scheme }))
    .sort((a, b) => a.host.localeCompare(b.host));
}

/**
 * Seals `value` for `host` in `environment`, replacing this person's earlier one for that host. `{ok, host, header,
 * scheme}` or `{error}`. The host is exact: a wildcard never carries a secret.
 */
export async function saveNetworkSecret(store, { environment, host, header, scheme, value }) {
  const user = userOf(store);
  if (user === null) return { error: "Sign in again, then save the secret." };
  if (!validName(environment)) return { error: "That environment's name isn't valid: lower-case letters, digits and dashes." };
  const exact = hostOf(host);
  if (exact === null || exact.startsWith("*.")) return { error: "The host is one exact name, like api.example.com: no https://, path, port or *." };
  const named = headerOf(header);
  if (named === null) return { error: "The header is one name, like Authorization or x-api-key, and never Host or Cookie." };
  const sent = schemeOf(scheme, named);
  if (sent === null) return { error: "The scheme is one word, like Bearer, or empty for none." };
  if (!credentialShaped(value)) return { error: "That doesn't look like a secret. Paste it again, on one line." };
  const entries = await entriesOf(store, environment);
  const earlier = entries.find((entry) => entry.meta.runnerNetwork.host === exact) ?? null;
  if (earlier === null && entries.length >= MAX_NETWORK_SECRETS) return { error: `An environment holds up to ${MAX_NETWORK_SECRETS} network secrets.` };
  const id = earlier?.id ?? newEntryId();
  const now = Date.now();
  const meta = {
    type: "secret",
    name: `${environment} environment: ${exact}`,
    sites: [],
    fields: [],
    people: [user],
    createdBy: user,
    createdAt: earlier?.meta?.createdAt ?? now,
    updatedAt: now,
    madeBy: "bot-runner",
    runnerNetwork: { environment, host: exact, header: named, scheme: sent },
  };
  await writeEntry(store, keysOf(store), workspaceOf(store), { id, meta, secret: { fields: [], runnerNetwork: { value: value.trim() } } });
  return { ok: true, host: exact, header: named, scheme: sent };
}

/** Removes this person's secret for `host` in `environment`: `{ok, removed}`. */
export async function removeNetworkSecret(store, { environment, host }) {
  const exact = hostOf(host);
  if (exact === null) return { ok: true, removed: false };
  const entries = await entriesOf(store, environment);
  const found = entries.filter((entry) => entry.meta.runnerNetwork.host === exact);
  for (const entry of found) await deleteEntry(store, entry.id);
  return { ok: true, removed: found.length > 0 };
}

/**
 * Opens `environment`'s secrets for one run: `[{host, header, value}]`, `value` the whole header value with its scheme.
 * With `host`, that one's alone. One that does not open is left out, never sent half-made.
 */
export async function openNetworkSecrets(store, environment, { host: only = null } = {}) {
  const entries = (await entriesOf(store, environment).catch(() => [])).filter((entry) => only === null || entry.meta.runnerNetwork.host === only);
  const opened = [];
  for (const entry of entries) {
    try {
      const secret = await readSecret(store, keysOf(store), workspaceOf(store), entry.id);
      const value = secret?.runnerNetwork?.value;
      const { host, header, scheme } = entry.meta.runnerNetwork;
      if (!credentialShaped(value) || hostOf(host) !== host || headerOf(header) !== header || schemeOf(scheme, header) !== scheme) continue;
      opened.push({ host, header, value: headerValueOf(scheme, value) });
    } catch {
      // Left out: the run starts without it.
    }
  }
  return opened.sort((a, b) => a.host.localeCompare(b.host));
}
