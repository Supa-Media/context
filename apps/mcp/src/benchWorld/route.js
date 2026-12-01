/**
 * THE BENCH-WORLD DOOR (Dev, 2026-11-29: Tex's replay, bench and Lab sandbox call a deployed gateway over HTTP rather
 * than running Context's gateway in their own process). Context's own test surface: no Tex code is here.
 *
 * A world is a throwaway set of invented workspaces and people in the bench's namespace (`SEARCH_BENCH`, the search
 * bench's objects): each workspace with its notes and privacy, each person with their reach and a short-lived grant per
 * client asked for. A caller seeds a world, hands each grant's token to whatever it is testing as that person's gateway
 * token, and reads back what was written.
 *
 * `POST /tex-lab/bench/world`, `{op, world, ...}`, by a GitHub Actions token (`oidc.js`) or a Tex developer's grant:
 * - `create`  workspaces, people, memberships and grants (`world.js` `checkPlan`); answers ids, tokens and a snapshot
 * - `notes`   more notes (and held-back paths) put into one of the world's workspaces; answers its new snapshot
 * - `grant`   a fresh 1:1 text's token for one of the world's people (a text's session lives fifteen minutes)
 * - `status`  each named workspace's index state, after building for up to `build` ms
 * - `changes` what each named workspace holds now that differs from the snapshot passed as `since`
 * - `drop`    the named workspaces' objects emptied (a personal one's person and grants with it)
 *
 * `POST /tex-lab/bench/world/gateway/{mcp | tex-mcp/call | tex-mcp/action}`, by a world grant's token only: the call
 * answered by the gateway's `/mcp` or Tex's MCP door (`http/texMcpDoor.js`), run in the bench environment.
 *
 * Why a world can never reach a real workspace or a real person:
 * - Every call runs in the bench environment (`benchEnvOf`): its `WORKSPACE_STORE` is `SEARCH_BENCH`, and it has no
 *   other binding of the deployment's (no bucket, no Tex store, no queue), a control plane that does not resolve, and a
 *   gateway secret of its own. A real workspace's object is in another namespace, which this environment cannot name.
 * - Every id is made by the door from the world's key and a name (`world.js`); no call names an id.
 * - A world's token resolves only in its own person object in `SEARCH_BENCH`. Through the gateway's own doors it opens
 *   an empty object in the real namespace, which holds no hash, and is refused like any made-up token. A real token at
 *   this door is refused before anything opens (`worldToken`), and would resolve to nobody here if it were not.
 */

import { createControlPlane } from "../controlPlane/index.js";
import { sha256Hex } from "../controlPlane/client.js";
import { parseToken } from "../workspaceStore/access.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { serveTexMcp } from "../http/texMcpDoor.js";
import { worldEnvOf } from "./controlPlane.js";
import { benchEnvOf } from "../searchBench/env.js";
import { looksSigned, verifyWorldToken } from "./oidc.js";
import { buildWorld, changesSince, currentNotes, dropWorld, openWorldText, outboxSince, putWorldNotes, setUpWorldPerson, setUpWorldWorkspace, snapshotOf, touchWorld } from "./objects.js";
import { checkNotes, checkPlan, DEFAULT_TTL_MINUTES, MAX_TTL_MINUTES, MAX_WORKSPACES, NAME, PlanRefused, WORLD_KEY, worldPrefix, worldWorkspaceId } from "./world.js";

export const WORLD_PATH = "/tex-lab/bench/world";
export const WORLD_GATEWAY_PATH = `${WORLD_PATH}/gateway`;
/** The gateway's paths a world's grant may call through the door. */
const INNER = new Set(["/mcp", "/tex-mcp/call", "/tex-mcp/action"]);
const MAX_BODY = 8_000_000;
const MAX_BUILD_MS = 20_000;
/** A world person's object id, as a world's token names it. */
const WORLD_PERSON = /^wx_[0-9a-f]{16}_[a-z0-9_]{1,40}$/;

const json = (value, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const refused = (status, error) => json({ error }, status);
const bearer = (request) => /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1] ?? null;

/** Whether `path` is this door's. */
export const isWorldPath = (path) => path === WORLD_PATH || path.startsWith(`${WORLD_GATEWAY_PATH}/`);

/** A Tex developer's grant, asked of the control plane once a minute per isolate (as the search bench asks it). */
const developers = new Map();
async function isDeveloper(env, token) {
  const key = await sha256Hex(token);
  const known = developers.get(key);
  if (known && Date.now() - known.at < 60_000) return known.yes;
  // Asked of `/gateway/tex/lab-developer`: the Lab test chats' `who`, asked here before, left with them (2026-11-30).
  const yes = await createControlPlane(env).texLabDeveloper(token).catch(() => false);
  // Only a yes is kept: a no may be a control plane that did not answer, asked again on the next call.
  if (yes) {
    if (developers.size > 1_000) developers.clear();
    developers.set(key, { at: Date.now(), yes });
  }
  return yes;
}

/** Who may run the door's ops, or the refusal. */
async function admitted(request, env, { verify, developer }) {
  const token = bearer(request);
  if (!token) return refused(401, "sign in");
  if (looksSigned(token)) {
    const checked = await verify(token);
    return checked.claims ? null : refused(403, checked.refused);
  }
  return (await developer(env, token)) ? null : refused(403, "Only Tex developers and the tex repository's workflows use bench worlds.");
}

/** The token when it is a world person's grant token, else null: decided by its shape before anything opens. */
export function worldToken(request) {
  const token = bearer(request);
  const parsed = token ? parseToken(token) : null;
  return parsed?.format === "object" && parsed.kind === "access" && WORLD_PERSON.test(parsed.personalWorkspaceId) ? token : null;
}

/** A world grant's call, run in the bench environment. */
async function throughGateway(request, env, ctx, path, gateway) {
  const inner = path.slice(WORLD_GATEWAY_PATH.length);
  if (!INNER.has(inner)) return refused(404, "the world's gateway answers /mcp, /tex-mcp/call and /tex-mcp/action");
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (worldToken(request) === null) return refused(401, "a bench world's grant token");
  // The bench environment, with the world's answers where a real deployment asks its control plane (`controlPlane.js`).
  const bench = worldEnvOf(benchEnvOf(env));
  const headers = new Headers();
  for (const name of ["authorization", "content-type", "accept", "mcp-protocol-version", "mcp-session-id"]) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const forwarded = new Request(`https://world.bench.invalid${inner}`, { method: "POST", headers, body: await request.arrayBuffer() });
  if (inner === "/mcp") return await gateway(forwarded, bench);
  return await serveTexMcp(forwarded, bench, ctx);
}

const names = (list) => (Array.isArray(list) && list.length > 0 && list.length <= MAX_WORKSPACES && list.every((n) => typeof n === "string" && NAME.test(n)) ? list : null);
const buildMs = (value, fallback) => Math.max(0, Math.min(Number.isFinite(Number(value)) ? Number(value) : fallback, MAX_BUILD_MS));

async function create(bench, ctx, world, input, origin) {
  const plan = checkPlan(world, input);
  const ttl = Math.round(Number(input.ttlMinutes ?? DEFAULT_TTL_MINUTES));
  if (!Number.isFinite(ttl) || ttl < 1 || ttl > MAX_TTL_MINUTES) throw new PlanRefused(`ttlMinutes is 1 to ${MAX_TTL_MINUTES}`);
  const at = Date.now();
  const expiresAt = at + ttl * 60_000;
  await touchWorld(bench, ctx, world, plan.workspaces.map((w) => w.workspaceId));
  await Promise.all(plan.workspaces.map((w) => setUpWorldWorkspace(bench, w, at)));
  const people = {};
  await Promise.all(
    plan.people.map(async (p) => {
      const grants = await setUpWorldPerson(bench, p, { at, expiresAt });
      people[p.name] = { userId: p.userId, personalWorkspaceId: p.personalWorkspaceId, grants };
    }),
  );
  const ms = buildMs(input.build, 5_000);
  const workspaces = {};
  const snapshot = {};
  await Promise.all(
    plan.workspaces.map(async (w) => {
      const status = await buildWorld(bench, w.workspaceId, ms);
      workspaces[w.name] = { workspaceId: w.workspaceId, slug: w.slug, kind: w.kind, ready: status?.wordsWaiting === 0 && status?.meaningWaiting === 0 };
      snapshot[w.name] = snapshotOf(await currentNotes(bench, w.workspaceId));
    }),
  );
  return { world, expiresAt, gateway: `${origin}${WORLD_GATEWAY_PATH}`, workspaces, people, snapshot };
}

async function notes(bench, ctx, world, input) {
  if (!NAME.test(input.workspace ?? "")) throw new PlanRefused("name the world's workspace: { workspace }");
  const workspaceId = worldWorkspaceId(world, input.workspace);
  const members = (await workspaceClient(bench, workspaceId).members.list({ limit: 1000 })).rows ?? [];
  if (members.length === 0) throw new PlanRefused(`${input.workspace} is not one of this world's workspaces`);
  const kind = members.some((m) => m.personalWorkspaceId === workspaceId) ? "personal" : "shared";
  const added = checkNotes(input.notes);
  const heldBack = Array.isArray(input.heldBack) ? input.heldBack.filter((p) => typeof p === "string" && Object.keys(added).includes(p)) : [];
  await putWorldNotes(bench, { name: input.workspace, kind, workspaceId, notes: added, heldBack }, Date.now());
  await touchWorld(bench, ctx, world);
  const status = await buildWorld(bench, workspaceId, buildMs(input.build, 5_000));
  return { put: Object.keys(added).length, ready: status?.wordsWaiting === 0 && status?.meaningWaiting === 0, snapshot: snapshotOf(await currentNotes(bench, workspaceId)) };
}

/**
 * What changed: `since` (`{workspace: {path: sha}}`) gives each workspace's notes added, changed and removed, and
 * `outbox` (`{person: seq}`, 0 for everything) what each person sent or changed through their Gmail and calendar
 * stand-in after that entry. Either or both.
 */
async function changes(bench, world, input) {
  const since = input.since ?? null;
  const outbox = input.outbox ?? null;
  const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if ((since === null && outbox === null) || (since !== null && !isMap(since)) || (outbox !== null && !isMap(outbox))) {
    throw new PlanRefused("since is { workspace: { path: sha } }, as create and notes answered it, and outbox is { person: seq }");
  }
  const out = {};
  if (since !== null) {
    const list = names(Object.keys(since));
    if (!list) throw new PlanRefused("since names 1 to 24 of the world's workspaces");
    const notes = {};
    await Promise.all(list.map(async (name) => (notes[name] = changesSince(since[name] ?? {}, await currentNotes(bench, worldWorkspaceId(world, name))))));
    out.changes = notes;
  }
  if (outbox !== null) {
    const people = names(Object.keys(outbox));
    if (!people || !people.every((name) => Number.isInteger(outbox[name]) && outbox[name] >= 0)) throw new PlanRefused("outbox names 1 to 24 of the world's people, each with the seq read last (0 for all)");
    const sent = {};
    await Promise.all(people.map(async (name) => (sent[name] = await outboxSince(bench, worldWorkspaceId(world, name), outbox[name]))));
    out.outbox = sent;
  }
  return out;
}

/** The door's ops, `{op, world, ...}`, for an admitted caller. */
async function runOp(env, ctx, input, origin) {
  const { op, world } = input ?? {};
  if (typeof op !== "string" || !WORLD_KEY.test(world ?? "")) return refused(400, "a call is { op, world, ... }, world a fresh 32-hex key");
  const bench = benchEnvOf(env);
  try {
    if (op === "create") return json(await create(bench, ctx, world, input, origin));
    if (op === "notes") return json(await notes(bench, ctx, world, input));
    if (op === "changes") return json(await changes(bench, world, input));
    if (op === "grant") {
      if (!NAME.test(input.person ?? "")) return refused(400, "name the world's person: { person }");
      const opened = await openWorldText(bench, worldWorkspaceId(world, input.person), Infinity);
      return opened === null ? refused(404, `${input.person} has no text grant in this world`) : json(opened);
    }
    const list = names(input.workspaces);
    if (op === "status" || op === "drop") {
      if (!list) return refused(400, "workspaces names 1 to 24 of the world's workspaces");
      const ids = list.map((name) => worldWorkspaceId(world, name));
      if (op === "drop") {
        await Promise.all(ids.map((id) => dropWorld(bench, id)));
        return json({ dropped: ids.length });
      }
      const ms = buildMs(input.build, 0);
      const out = {};
      await Promise.all(list.map(async (name, i) => (out[name] = await buildWorld(bench, ids[i], ms))));
      return json({ workspaces: out });
    }
    return refused(400, `unknown op ${op}`);
  } catch (error) {
    if (error instanceof PlanRefused) return refused(400, error.message);
    throw error;
  }
}

/**
 * The door. `gateway(request, benchEnv)` answers a forwarded `/mcp` call (`http/route.js` passes its own `route`);
 * `verify` and `developer` replace the admission checks in tests.
 */
export async function handleBenchWorld(request, env, ctx, { gateway, origin = new URL(request.url).origin, verify = verifyWorldToken, developer = isDeveloper } = {}) {
  if (!env?.SEARCH_BENCH) return refused(501, "this deployment has no bench objects");
  const path = new URL(request.url).pathname;
  if (path.startsWith(`${WORLD_GATEWAY_PATH}/`)) return await throughGateway(request, env, ctx, path, gateway);
  if (path !== WORLD_PATH) return refused(404, "not a bench-world path");
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const refusal = await admitted(request, env, { verify, developer });
  if (refusal) return refusal;
  const raw = await request.text();
  if (raw.length > MAX_BODY) return refused(413, "a call is at most 8 MB");
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return refused(400, "a call is JSON");
  }
  return await runOp(env, ctx, input, origin);
}

export { worldPrefix };
