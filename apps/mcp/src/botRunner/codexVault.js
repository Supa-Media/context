// The dedicated device-login box returns these only to the gateway. Store them
// separately from Claude so neither authentication path replaces the other.
import { changeEntry, listMeta, newEntryId, readSecret, writeEntry } from "../vault/entries.js";
import shared from "../../../../packages/shared/src/botRunner.cjs";

// Identify the gateway doing discovery on behalf of the pinned Codex runner.
const cliVersion = "0.177.4";
function discoveryHeaders(token, account) {
  return {
    Authorization: "Bearer " + token,
    "ChatGPT-Account-Id": account,
    "User-Agent": `Context-Bot-Runner/1.0 (Codex CLI ${cliVersion})`,
    Accept: "application/json",
  };
}

function lookupFailure(stage, response) {
  const detail = response.headers?.get("cf-mitigated") === "challenge" ? ", browser challenge"
    : response.headers?.get("content-type")?.includes("text/html") ? ", HTML response" : "";
  return `ChatGPT ${stage} lookup failed (HTTP ${response.status}${detail}).`;
}

const key = (store) => [store, store.encryptionKey, store.actor.workspaceId];
const valid = (s) => typeof s === "string" && /^[!-~]{16,16384}$/.test(s);
export async function connection(store, bot) {
  const user = store.actor.userId;
  if (!user) return null;
  const entries = await listMeta(...key(store));
  return entries.find((e) => e.meta.createdBy === user && e.meta.codex?.bot === bot) ?? null;
}

export async function connect(store, bot, auth) {
  const { access_token, refresh_token, account_id } = auth;
  if (!valid(access_token) || !valid(refresh_token) || !/^[a-zA-Z0-9_-]{1,128}$/.test(account_id ?? "")) return false;
  const user = store.actor.userId;
  if (!user) return false;
  const prev = await connection(store, bot);
  const now = Date.now();
  const meta = {
    type: "secret",
    name: bot + " ChatGPT",
    sites: [],
    fields: [],
    people: [user],
    createdBy: user,
    createdAt: prev?.meta.createdAt ?? now,
    updatedAt: now,
    madeBy: "bot-runner",
    codex: { bot, version: crypto.randomUUID() },
  };
  const secret = { fields: [], codex: { access_token, refresh_token, account_id } };
  if (prev)
    return !!(
      await changeEntry(...key(store), prev.id, (current) => (current.codex?.version === prev.meta.codex.version ? { meta, secret } : null))
    ).written;
  await writeEntry(...key(store), { id: newEntryId(), meta, secret });
  return true;
}

// Disconnect erases both tokens and invalidates any outstanding test. Preserve a
// tombstone so a concurrent refresh can never recreate a revoked credential.
export async function disconnect(store, entry) {
  return !!(
    await changeEntry(...key(store), entry.id, (meta) =>
      meta.codex?.version === entry.meta.codex.version
        ? { meta: { ...meta, codex: { bot: meta.codex.bot, version: crypto.randomUUID(), off: true } }, secret: { fields: [] } }
        : null,
    )
  ).written;
}

function expiry(token) {
  try {
    const data = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return Number(JSON.parse(atob(data)).exp) * 1000;
  } catch {
    return 0;
  }
}

// The private runner service owns ChatGPT transport. OAuth refresh stays
// between the gateway vault and the auth server.
export function codexFetch(env, fetcher = fetch) {
  return (url, init) => new URL(url).origin === "https://chatgpt.com"
    ? env.BOT_RUNNER.fetch(url, { ...init, signal: AbortSignal.timeout(40000) })
    : fetcher(url, init);
}

// Setup may show these fixed diagnostics. Never relay upstream bodies or account details.
export async function openCodex(store, bot, fetcher = fetch, report = () => {}) {
  return openCodexEntry(store, await connection(store, bot), fetcher, report);
}

// One sealed ChatGPT entry, the bot's own or an environment's (`environmentSignIns.js`): refreshed in place, on
// condition of the version and refresh token read, so a concurrent refresh or disconnect wins and this one answers null.
export async function openCodexEntry(store, entry, fetcher = fetch, report = () => {}) {
  const unavailable = (message) => { report(message); return null; };
  if (!entry || !entry.meta.codex || entry.meta.codex.off) return null;
  const old = (await readSecret(...key(store), entry.id))?.codex;
  if (!old || !valid(old.access_token) || !valid(old.refresh_token)) return null;
  let token = old.access_token;
  const checkWorkspace = (access) => fetcher("https://chatgpt.com/backend-api/wham/accounts/check", {
    redirect: "manual", signal: AbortSignal.timeout(10000),
    headers: discoveryHeaders(access, old.account_id),
  });
  // A token can be rejected before its advertised expiry. Only retry this
  // read-only lookup, once. Never replay a model request or mail delivery.
  let check = expiry(token) > Date.now() + 3600000 ? await checkWorkspace(token) : null;
  if (!check || check.status === 401) {
    await check?.body?.cancel().catch(() => {});
    // Same OAuth grant as the pinned official CLI (codex-rs/login/src/auth/manager.rs).
    const response = await fetcher("https://auth.openai.com/oauth/token", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant_type: "refresh_token", client_id: "app_EMoamEEZ73f0CkXaXp7hrann", refresh_token: old.refresh_token }),
    });
    if (!response.ok) return unavailable(`ChatGPT token renewal failed (HTTP ${response.status}).`);
    const fresh = await response.json();
    if (!valid(fresh.access_token) || (fresh.refresh_token && !valid(fresh.refresh_token))) return null;
    token = fresh.access_token;
    const saved = await changeEntry(...key(store), entry.id, (meta, secret) => {
      if (meta.codex?.version !== entry.meta.codex.version || secret.codex?.refresh_token !== old.refresh_token) return null;
      return {
        meta,
        secret: { ...secret, codex: { ...old, access_token: token, refresh_token: fresh.refresh_token || old.refresh_token } },
      };
    });
    if (!saved.written) return null;
    check = await checkWorkspace(token);
  }
  // The CLI discovers workspace routing before every session. Keep unrelated
  // memberships outside the box. Refuse origins our outbound policy cannot serve.
  if (!check.ok) return unavailable(lookupFailure("workspace", check));
  const { accounts } = await check.json();
  const matches = Array.isArray(accounts) ? accounts.filter((a) => a?.id === old.account_id) : [];
  if (matches.length !== 1 || matches[0].is_deactivated)
    return unavailable("The connected ChatGPT workspace could not be uniquely identified or is inactive.");
  const { workspace_backend_origin: origin, account_routing_override: route } = matches[0];
  // Like Codex resolve_routing, NO_CONSTRAINT selects the configured default.
  // Context pins that default to chatgpt.com and never fetches a supplied origin.
  if (!["NO_CONSTRAINT", "https://chatgpt.com", "https://chatgpt.com/"].includes(origin) ||
      !["NO_CONSTRAINT", "us", "us_cr"].includes(route))
    return unavailable("This ChatGPT workspace requires unsupported routing.");
  return { billing: shared.CHATGPT_SIGN_IN, token, codexAccount: old.account_id, route, version: entry.meta.codex.version };
}

export async function availableModels(auth, fetcher = fetch, report = () => {}) {
  const response = await fetcher(`https://chatgpt.com/backend-api/codex/models?client_version=${cliVersion}`, {
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
    headers: {
      ...discoveryHeaders(auth.token, auth.codexAccount),
      originator: "context_bot_runner",
      version: cliVersion,
      ...(auth.route === "NO_CONSTRAINT" ? {} : { "x-openai-account-routing-override": auth.route }),
    },
  });
  if (!response.ok) {
    report(lookupFailure("model", response));
    return [];
  }
  const { models } = await response.json();
  return shared.MODELS.filter((m) => m.provider === "openai" && models?.some((row) => row.slug === m.id && row.visibility === "list")).map(
    (m) => m.id,
  );
}

export async function rememberProbe(store, entry, probe) {
  return !!(
    await changeEntry(...key(store), entry.id, (meta, secret) =>
      meta.codex?.version === entry.meta.codex.version && (!meta.codex.off || probe.harness === "claude-code")
        ? { meta: { ...meta, probe }, secret }
        : null,
    )
  ).written;
}
