/**
 * What one Cloudflare run gets besides its prompt (`projects/bot-runner/environments-brief.md`, SUPA-208): the
 * environment its card picks (one's own, or another member's), read as the bot's person from `bots/<owner>/environments/<name>.md`, and every secret
 * Cloudflare adds to its requests outside the container: the model credential for its model API's host, the run's
 * Context grant for Context's host, the environment's network secrets, and whatever another piece adds
 * (`extraSecrets`, GitHub's installation token). The container holds placeholders only.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import { INJECTED_PLACEHOLDER } from "./credential.js";
import { harnessOf } from "./harnesses.js";
import { withPayer } from "./workspaceEnvironments.js";

const { cardEnvironment, environmentPathOf, parseEnvironment } = botEnvironment;

/** The note's body as the session reads it, or null when it is not there for it. */
export async function readNoteBody(readNote, store, session, path) {
  const read = await readNote(store, session.scope, path);
  if (read?.isError) return null;
  const text = (read?.content ?? []).map((part) => (part?.type === "text" ? part.text : "")).join("");
  const split = text.indexOf("\n\n");
  return split === -1 ? "" : text.slice(split + 2);
}

/**
 * `{environment}` (null when the card picks none) or `{skip}`, the reason the run does not start: an environment the
 * card names must be there and valid, so a run never goes out with less fencing than its person wrote.
 */
export async function environmentOf(card, { store, session, readNote, env, callWorkspace }) {
  const name = cardEnvironment(card.props);
  if (name === null) return { environment: null };
  if (typeof name !== "string") return { skip: "bad environment" };
  const path = environmentPathOf(card.path, name);
  if (path === null) return { skip: "bad environment" };
  const body = await readNoteBody(readNote, store, session, path).catch(() => null);
  if (body === null) return { skip: "no environment" };
  const parsed = parseEnvironment(body, name);
  if (parsed.error) return { skip: "bad environment", why: parsed.error };
  const environment = await withPayer(parsed.environment, card.path, name, { env, store, callWorkspace }).catch(() => undefined);
  if (environment === undefined) return { skip: "workspace busy" };
  return environment === null ? { skip: "no environment" } : { environment };
}

/** Context's host, from the gateway's public origin. */
export function contextHostOf(env) {
  try {
    return new URL(String(env?.PUBLIC_ORIGIN ?? "https://mcp.context.lc")).hostname;
  } catch {
    return null;
  }
}

/**
 * The run's container environment and its secrets: `{env, secrets}`. A host named twice keeps its first secret: the
 * model's and Context's come first, so nothing an environment or another piece adds can take their place.
 */
export function injectionOf({ credential, adapter = harnessOf(credential.harness), model, grant, env, networkSecrets = [], extra = [] }) {
  const harness = adapter.inject(credential, model);
  const contextHost = contextHostOf(env);
  const candidates = [harness.secret, ...(contextHost ? [{ host: contextHost, header: "Authorization", value: `Bearer ${grant.accessToken}` }] : []), ...networkSecrets, ...extra];
  const secrets = [];
  for (const secret of candidates) {
    if (!secret || typeof secret.host !== "string" || typeof secret.header !== "string" || typeof secret.value !== "string") continue;
    const host = secret.host.toLowerCase();
    if (secrets.some((kept) => kept.host === host)) continue;
    secrets.push({ host, header: secret.header, value: secret.value, ...(secret.codexAccount ? { codexAccount: secret.codexAccount, route: secret.route } : {}), ...(secret === harness.secret && secret.openRouter ? { openRouter: secret.openRouter } : {}) });
  }
  return { env: { ...harness.env, CONTEXT_TOKEN: INJECTED_PLACEHOLDER }, secrets };
}
