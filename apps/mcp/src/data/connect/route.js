/**
 * `POST /files/data-sync` ops `connect` and `disconnect`: an owner connecting an app (Cloudflare) with a
 * read-only key, or forgetting it (`docs/decisions/data-and-metrics.md`). The shared route (`sync/route.js`) has
 * already checked the Context app is calling, for its own session's workspace, and found the workspace's objects.
 *
 * - **Owners only**, with write: an editor, a member or a read-only connection gets 403 before any object hears.
 * - **Connect** names the source's `about.md`, read as this owner: it must be in a source folder of the folder doing
 *   the Data job and say `source:` an app Context connects. The key goes to the workspace's sync object,
 *   which checks it with the app and keeps it sealed; this route never logs, keeps or answers it.
 * - **Disconnect** names the app.
 * - **GitHub** is installed, not pasted (`githubApp.js`): `github_start` names its `about.md` and answers GitHub's
 *   install address with a state signed for this workspace, this owner and that source (GitHub's sign-in page instead
 *   when the workspace already holds a GitHub connection: the install page of an App already installed never sends
 *   the owner back); `github_finish` brings back that state with GitHub's one-time code and the installation id (none
 *   from the sign-in page: the kept installation is used), and is refused unless the state is this owner's own, for
 *   this workspace, and fresh; `github_repos` lists the installation's repositories, or sets the ones it reads.
 * - **Shopify** is approved on Shopify's own page (`shopifyApp.js`): `shopify_start` names its `about.md` and the
 *   store, and answers that store's approve page with a state signed for this workspace, this owner, that source and
 *   that store; `shopify_finish` brings back Shopify's whole return, refused unless Shopify's signature over it holds,
 *   the state is this owner's own, for this workspace, fresh, and names the store Shopify answered for;
 *   `shopify_claim` names its `about.md` and a pending install begun on Shopify's side (`shopifyInstall.js`), and
 *   connects that store's already-traded token into this owner's source, once.
 */

import { json } from "../../http/responses.js";
import { hasScope, SCOPE_WRITE } from "../../session.js";
import { normalizePath } from "../../notes/paths.js";
import { frontMatterFields } from "../sync/about.js";
import { callDataSync } from "../sync/object.js";
import { APPS, appNamed } from "./apps.js";
import { oauthState, readOauthState } from "./oauthState.js";
import { authorizeUrl, githubAppOf, installState, installUrl, readInstallState } from "./githubApp.js";
import { storeOf } from "./shopify.js";
import { readShopifyReturn, readShopifyState, shopifyAppOf, shopifyAuthorizeUrl, shopifyState } from "./shopifyApp.js";
import { callShopIndex } from "../sync/shopifyPrivacy.js";
import { takePendingInstall } from "./shopifyInstall.js";

const MAX_KEY = 512;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const CONNECT_OPS = Object.freeze(["connect", "disconnect", "github_start", "github_finish", "github_repos", "shopify_start", "shopify_finish", "shopify_claim", "oauth_start", "oauth_finish"]);
const only = (body, keys) => !Object.keys(body).some((key) => !keys.includes(key));
const aboutOf = (value) => (typeof value === "string" && value.length <= 1024 && !value.includes("\0") ? normalizePath(value) : null);

/** The connect or disconnect body, or null. Keys beyond these are refused. */
export function parseConnect(body) {
  const { workspaceId, op } = body;
  if (typeof workspaceId !== "string" || workspaceId === "" || workspaceId.length > 128) return null;
  if (op === "connect") {
    if (Object.keys(body).some((key) => !["workspaceId", "op", "about", "key", "account", "client"].includes(key))) return null;
    const about = typeof body.about === "string" && body.about.length <= 1024 && !body.about.includes("\0") ? normalizePath(body.about) : null;
    const key = typeof body.key === "string" ? body.key.trim() : "";
    if (!about || key === "" || key.length > MAX_KEY) return null;
    if (body.account !== undefined && (typeof body.account !== "string" || body.account.length > 64)) return null;
    if (body.client !== undefined && (typeof body.client !== "string" || body.client.length > 64)) return null;
    const account = typeof body.account === "string" && body.account.trim() !== "" ? body.account.trim() : undefined;
    const client = typeof body.client === "string" && body.client.trim() !== "" ? body.client.trim() : undefined;
    return { workspaceId, op, about, key, ...(account ? { account } : {}), ...(client ? { client } : {}) };
  }
  if (op === "disconnect") {
    if (Object.keys(body).some((key) => !["workspaceId", "op", "app"].includes(key))) return null;
    const app = appNamed(body.app);
    return app === null ? null : { workspaceId, op, app };
  }
  if (op === "github_start") {
    const about = only(body, ["workspaceId", "op", "about"]) ? aboutOf(body.about) : null;
    return about ? { workspaceId, op, about } : null;
  }
  if (op === "github_finish") {
    if (!only(body, ["workspaceId", "op", "state", "code", "installation"])) return null;
    const { state, code, installation } = body;
    if (typeof state !== "string" || state.length > 600 || typeof code !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(code)) return null;
    // Back from GitHub's sign-in page (a reconnect) there is no installation id: the kept one is used.
    if (installation === undefined) return { workspaceId, op, state, code };
    if (typeof installation !== "string" || !/^[0-9]{1,15}$/.test(installation)) return null;
    return { workspaceId, op, state, code, installation };
  }
  if (op === "shopify_start") {
    if (!only(body, ["workspaceId", "op", "about", "store"])) return null;
    const about = aboutOf(body.about);
    const store = typeof body.store === "string" && body.store.length <= 200 ? body.store : null;
    return about && store !== null ? { workspaceId, op, about, store } : null;
  }
  if (op === "shopify_finish") {
    if (!only(body, ["workspaceId", "op", "query"])) return null;
    return typeof body.query === "string" && body.query.length > 0 && body.query.length <= 4096 ? { workspaceId, op, query: body.query } : null;
  }
  if (op === "shopify_claim") {
    if (!only(body, ["workspaceId", "op", "about", "pending"])) return null;
    const about = aboutOf(body.about);
    return about && typeof body.pending === "string" && body.pending.length > 0 && body.pending.length <= 700 ? { workspaceId, op, about, pending: body.pending } : null;
  }
  if (op === "oauth_start") {
    const about = only(body, ["workspaceId", "op", "about"]) ? aboutOf(body.about) : null;
    return about ? { workspaceId, op, about } : null;
  }
  if (op === "oauth_finish") {
    if (!only(body, ["workspaceId", "op", "app", "state", "code"])) return null;
    const app = appNamed(body.app);
    const { state, code } = body;
    if (app === null || APPS[app].oauth === undefined || typeof state !== "string" || state.length > 600 || typeof code !== "string" || code.length < 10 || code.length > MAX_KEY) return null;
    return { workspaceId, op, app, state, code };
  }
  if (op === "github_repos") {
    if (!only(body, ["workspaceId", "op", "set"])) return null;
    if (body.set === undefined) return { workspaceId, op };
    if (!Array.isArray(body.set) || body.set.length === 0 || body.set.length > 10 || body.set.some((name) => typeof name !== "string" || !REPO.test(name))) return null;
    return { workspaceId, op, set: [...new Set(body.set)] };
  }
  return null;
}

const ownerOnly = () => json({ error: "forbidden", message: "Only a workspace's owners can connect or disconnect an app." }, 403);
export const mayConnect = (session) => hasScope(session, SCOPE_WRITE) && session.role === "owner";

/** `readSource(path)` answers the found `about.md` row with its body, or null when this owner can't see one there. */
export async function handleConnect({ asked, session, stub, readSource, env, now = Date.now() }) {
  if (!mayConnect(session)) return ownerOnly();
  if (asked.op === "github_finish") return await finishGithub({ asked, session, stub, env, now });
  if (asked.op === "shopify_finish") return await finishShopify({ asked, session, stub, env, now });
  if (asked.op === "github_repos") return await githubRepos({ asked, session, stub });
  if (asked.op === "oauth_finish") return await finishOauth({ asked, session, stub, env, now });
  if (asked.op === "disconnect") {
    const answered = await callDataSync(stub, "disconnect", { workspaceId: session.workspaceId, app: asked.app });
    if (answered.status !== 200 || answered.body?.error) return json({ error: "unavailable" }, 503);
    return json({ app: asked.app, disconnected: answered.body.disconnected === true });
  }
  let row;
  try {
    row = await readSource(asked.about);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
  if (row === undefined) return json({ error: "unavailable" }, 503);
  if (row === null) return json({ error: "not_found", message: "That source isn't here." }, 404);
  const text = row.body?.text;
  if (typeof text !== "string") return json({ error: "unavailable" }, 503);
  const app = appNamed(frontMatterFields(text).source);
  if (app === null) return json({ error: "not_an_app_source", message: "This source's about.md doesn't name an app Context connects." }, 400);
  if (asked.op === "github_start") return await startGithub({ app, row, session, stub, env, now });
  if (asked.op === "shopify_start") return await startShopify({ app, row, asked, session, env, now });
  if (asked.op === "shopify_claim") return await claimShopify({ app, row, asked, session, stub, env, now });
  if (asked.op === "oauth_start") return await startOauth({ app, row, session, env, now });
  // An app with no paste route (Search Console) binds a code only through its signed state, never a plain connect.
  if (APPS[app].oauthOnly === true) return json({ error: "not_an_app_source", message: `${APPS[app].name} is connected through its own sign-in page.` }, 400);
  // GitHub is installed through its own page, never with a pasted key.
  if (app === "github") return json({ error: "not_an_app_source", message: "GitHub is connected by installing Context's GitHub App." }, 400);
  const answered = await callDataSync(stub, "connect", {
    workspaceId: session.workspaceId,
    noteId: row.noteId,
    armedBy: session.actorUserId,
    app,
    key: asked.key,
    ...(asked.account ? { account: asked.account } : {}),
    ...(asked.client ? { client: asked.client } : {}),
  });
  const said = typeof answered.body?.said === "string" ? answered.body.said : null;
  if (answered.body?.error === "refused") return json({ error: "refused", message: said ?? "The app refused that key." }, 400);
  if (answered.status !== 200 || answered.body?.error) {
    return json({ error: answered.body?.error ?? "unavailable", ...(said ? { message: said } : {}) }, answered.body?.error === "too_many" ? 409 : 503);
  }
  return json({ about: row.path, app, armed: answered.body.armed === true, last: answered.body.last ?? null });
}

const noShopifyApp = () => json({ error: "not_available", message: "This deployment has no Shopify app set up." }, 501);

/** Shopify's approve page on the owner's store, its state signed for this workspace, this owner, this source and that store. */
async function startShopify({ app, row, asked, session, env, now }) {
  if (app !== "shopify") return json({ error: "not_an_app_source", message: "This source's about.md doesn't say source: shopify." }, 400);
  const shopify = shopifyAppOf(env);
  if (shopify === null) return noShopifyApp();
  const store = storeOf(asked.store);
  if (store === null) return json({ error: "invalid_request", message: "That isn't a Shopify store address; it ends in .myshopify.com (in Shopify: Settings → Domains)." }, 400);
  const state = await shopifyState({ secret: env?.GATEWAY_SECRET, workspaceId: session.workspaceId, userId: session.actorUserId, noteId: row.noteId, store, nowMs: now });
  return json({ about: row.path, app, url: shopifyAuthorizeUrl({ app: shopify, store, state, env }) });
}

/**
 * The owner back from Shopify: Shopify's signature over the return holds, the state is this owner's own, for this
 * workspace, still fresh, and names the store Shopify answered for. Only then is the code handed on to be traded.
 */
async function finishShopify({ asked, session, stub, env, now }) {
  const shopify = shopifyAppOf(env);
  if (shopify === null) return noShopifyApp();
  const back = await readShopifyReturn({ app: shopify, query: asked.query, nowMs: now });
  if (back === null) return json({ error: "refused", message: "Shopify's answer couldn't be checked. Connect Shopify again from the data page." }, 400);
  const state = await readShopifyState({ secret: env?.GATEWAY_SECRET, state: back.state, nowMs: now });
  if (state === null) return json({ error: "refused", message: "This Shopify link has expired. Connect Shopify again from the data page." }, 400);
  if (state.workspaceId !== session.workspaceId || state.userId !== session.actorUserId) {
    return json({ error: "forbidden", message: "This Shopify link was started by someone else, or for another workspace." }, 403);
  }
  if (state.store !== back.store) return json({ error: "refused", message: "Shopify answered for a different store than the one you named. Connect Shopify again." }, 400);
  // The store's index learns this workspace before the connection is kept, so Shopify's privacy webhooks, which name
  // only the store, always find it (`data/sync/shopifyPrivacy.js`).
  const indexed = await callShopIndex(env, back.store, "shop_index_add", { workspaceId: session.workspaceId }).catch(() => null);
  if (indexed?.status !== 200 || indexed.body?.added !== true) return json({ error: "unavailable", message: "Context couldn't record this Shopify store just now. Try connecting again." }, 503);
  const answered = await callDataSync(stub, "connect", { workspaceId: session.workspaceId, noteId: state.noteId, armedBy: session.actorUserId, app: "shopify", code: back.code, account: back.store });
  const said = typeof answered.body?.said === "string" ? answered.body.said : null;
  if (answered.body?.error === "refused") return json({ error: "refused", message: said ?? "Shopify didn't confirm the approval." }, 400);
  if (answered.status !== 200 || answered.body?.error) {
    return json({ error: answered.body?.error ?? "unavailable", ...(said ? { message: said } : {}) }, answered.body?.error === "too_many" ? 409 : 503);
  }
  return json({ app: "shopify", armed: answered.body.armed === true, last: answered.body.last ?? null });
}

/**
 * An install begun on Shopify's side (`shopifyInstall.js`), claimed by an owner once signed in: the pending install's
 * signature holds and it is fresh, its sealed token is taken (once) from the store's index, the store's index learns
 * this workspace, and the token is kept for the source the owner named. Only an owner gets here (`mayConnect`), and
 * the session's workspace is the only one it can name, so a reserved reviewer connects only their own.
 */
async function claimShopify({ app, row, asked, session, stub, env, now }) {
  if (app !== "shopify") return json({ error: "not_an_app_source", message: "This source's about.md doesn't say source: shopify." }, 400);
  if (shopifyAppOf(env) === null) return noShopifyApp();
  const taken = await takePendingInstall({ env, pending: asked.pending, nowMs: now });
  if (!taken.ok) return json({ error: "refused", message: taken.said }, 400);
  const indexed = await callShopIndex(env, taken.store, "shop_index_add", { workspaceId: session.workspaceId }).catch(() => null);
  if (indexed?.status !== 200 || indexed.body?.added !== true) return json({ error: "unavailable", message: "Context couldn't record this Shopify store just now. Open Context again from your Shopify admin." }, 503);
  const answered = await callDataSync(stub, "connect", { workspaceId: session.workspaceId, noteId: row.noteId, armedBy: session.actorUserId, app: "shopify", traded: taken.kept, account: taken.store });
  const said = typeof answered.body?.said === "string" ? answered.body.said : null;
  if (answered.body?.error === "refused") return json({ error: "refused", message: said ?? "Shopify didn't confirm the install." }, 400);
  if (answered.status !== 200 || answered.body?.error) {
    return json({ error: answered.body?.error ?? "unavailable", ...(said ? { message: said } : {}) }, answered.body?.error === "too_many" ? 409 : 503);
  }
  return json({ about: row.path, app: "shopify", store: taken.store, armed: answered.body.armed === true, last: answered.body.last ?? null });
}

/**
 * An app connected through its own sign-in page (Meta): the address of that page, its state signed for this
 * workspace, this owner, this source and this app. A deployment without the app set up answers 501, and the owner
 * pastes a token instead.
 */
async function startOauth({ app, row, session, env, now }) {
  const oauth = APPS[app].oauth;
  if (oauth === undefined) return json({ error: "not_an_app_source", message: `${APPS[app].name} isn't connected through a sign-in page.` }, 400);
  if (!oauth.available(env)) return json({ error: "not_available", message: `This deployment has no ${APPS[app].name} app set up; paste a token instead.` }, 501);
  const state = await oauthState({ secret: env?.GATEWAY_SECRET, app, workspaceId: session.workspaceId, userId: session.actorUserId, noteId: row.noteId, nowMs: now });
  const url = oauth.authorizeUrl(env, state);
  if (url === null) return json({ error: "not_available", message: `This deployment has no address for ${APPS[app].name} to send you back to.` }, 501);
  return json({ about: row.path, app, url });
}

/** The owner back from the app's sign-in page: their own state, for this workspace and this app, still fresh. */
async function finishOauth({ asked, session, stub, env, now }) {
  const state = await readOauthState({ secret: env?.GATEWAY_SECRET, app: asked.app, state: asked.state, nowMs: now });
  const name = APPS[asked.app].name;
  if (state === null) return json({ error: "refused", message: `This ${name} link has expired. Connect ${name} again from the data page.` }, 400);
  if (state.workspaceId !== session.workspaceId || state.userId !== session.actorUserId) {
    return json({ error: "forbidden", message: `This ${name} link was started by someone else, or for another workspace.` }, 403);
  }
  const answered = await callDataSync(stub, "connect", { workspaceId: session.workspaceId, noteId: state.noteId, armedBy: session.actorUserId, app: asked.app, key: asked.code, grant: "code" });
  const said = typeof answered.body?.said === "string" ? answered.body.said : null;
  if (answered.body?.error === "refused") return json({ error: "refused", message: said ?? `${name} didn't confirm the sign-in.` }, 400);
  if (answered.status !== 200 || answered.body?.error) {
    return json({ error: answered.body?.error ?? "unavailable", ...(said ? { message: said } : {}) }, answered.body?.error === "too_many" ? 409 : 503);
  }
  return json({ app: asked.app, armed: answered.body.armed === true, last: answered.body.last ?? null });
}

const noGithubApp = () => json({ error: "not_available", message: "This deployment has no GitHub App set up." }, 501);

/**
 * The install address, its state signed for this workspace, this owner and this source. A workspace that already
 * holds a GitHub connection (a stopped source being connected again) gets GitHub's sign-in page instead: the install
 * page of an App already installed shows its settings and never sends the owner back.
 */
async function startGithub({ app, row, session, stub, env, now }) {
  if (app !== "github") return json({ error: "not_an_app_source", message: "This source's about.md doesn't say source: github." }, 400);
  const github = githubAppOf(env);
  if (github === null) return noGithubApp();
  const held = await callDataSync(stub, "held", { workspaceId: session.workspaceId, app: "github" });
  if (held.status !== 200 || typeof held.body?.held !== "boolean") return json({ error: "unavailable" }, 503);
  const state = await installState({ secret: env?.GATEWAY_SECRET, workspaceId: session.workspaceId, userId: session.actorUserId, noteId: row.noteId, nowMs: now });
  return json({ about: row.path, app, url: held.body.held ? authorizeUrl(github, state, env) : installUrl(github, state) });
}

/** The owner back from GitHub: their own state, for this workspace, still fresh; then the object checks the rest. */
async function finishGithub({ asked, session, stub, env, now }) {
  if (githubAppOf(env) === null) return noGithubApp();
  const state = await readInstallState({ secret: env?.GATEWAY_SECRET, state: asked.state, nowMs: now });
  if (state === null) return json({ error: "refused", message: "This GitHub link has expired. Connect GitHub again from the data page." }, 400);
  if (state.workspaceId !== session.workspaceId || state.userId !== session.actorUserId) {
    return json({ error: "forbidden", message: "This GitHub link was started by someone else, or for another workspace." }, 403);
  }
  const answered = await callDataSync(stub, "connect", {
    workspaceId: session.workspaceId,
    noteId: state.noteId,
    armedBy: session.actorUserId,
    app: "github",
    key: asked.code,
    ...(asked.installation === undefined ? {} : { installation: asked.installation }),
  });
  const said = typeof answered.body?.said === "string" ? answered.body.said : null;
  if (answered.body?.error === "refused") return json({ error: "refused", message: said ?? "GitHub didn't confirm the installation." }, 400);
  if (answered.status !== 200 || answered.body?.error) {
    return json({ error: answered.body?.error ?? "unavailable", ...(said ? { message: said } : {}) }, answered.body?.error === "too_many" ? 409 : 503);
  }
  return json({ app: "github", armed: answered.body.armed === true, last: answered.body.last ?? null });
}

/** The installation's repositories and the ones read, or the owner's pick of them. */
async function githubRepos({ asked, session, stub }) {
  const answered = await callDataSync(stub, "repos", { workspaceId: session.workspaceId, ...(asked.set ? { set: asked.set } : {}) });
  const said = typeof answered.body?.said === "string" ? answered.body.said : null;
  if (answered.body?.error === "not_connected") return json({ error: "not_connected", message: said ?? "GitHub isn't connected." }, 409);
  if (answered.body?.error === "bad_call") return json({ error: "invalid_request", ...(said ? { message: said } : {}) }, 400);
  if (answered.status !== 200 || answered.body?.error || !Array.isArray(answered.body?.repos)) return json({ error: "unavailable", ...(said ? { message: said } : {}) }, 503);
  return json({ app: "github", repos: answered.body.repos, picked: answered.body.picked ?? null });
}
