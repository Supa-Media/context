/**
 * A bench world's shape: the ids the door gives its invented workspaces and people, the plan a caller sends, and the
 * access rules its workspaces are read under. Pure; Workers-safe.
 *
 * Every id the door touches is made here from the world's key and a name the caller chose, never taken from the call
 * as an id: `wx_<16 hex of the world>_<name>`. So a call can name only its own world's objects, and only in the bench
 * namespace (`route.js`), where no real workspace or person exists.
 */

import { SUPPORTED_SCOPES } from "../session.js";
import { CONTROL_PLANE_CLIENTS, WORLD_HELD_CLIENTS } from "../workspaceStore/personRows.js";
import { TEXTS_CLIENT_ID } from "../workspaceStore/personTexting.js";
import { checkGoogle, GoogleRefused } from "./google.js";

/** A world's key: 32 hex characters, chosen by the caller (a fresh random one per conversation). */
export const WORLD_KEY = /^[0-9a-f]{32}$/;
/** A workspace's or a person's name in a world: lowercase, digits and dashes, as a handle reads. */
export const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** A client id a grant is made for (`context_texts`, `context_routines`, ...). */
const CLIENT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
/** A note's path: a Markdown file under folders; no segment starts with a dot (no `..`, no `.context/`). */
const PATH = /^(?!(?:.*\/)?\.)[^\0\\]{1,500}\.md$/;
export const MAX_WORKSPACES = 24;
export const MAX_PEOPLE = 24;
export const MAX_GRANTS = 8;
export const MAX_NOTES_PER_CALL = 500;
export const MAX_NOTE_CHARS = 512 * 1024;
/** How long a world's grants live: an hour unless asked, three at most. */
export const DEFAULT_TTL_MINUTES = 60;
export const MAX_TTL_MINUTES = 180;
const ROLES = new Set(["owner", "editor", "member"]);

/** The prefix every id of one world starts with. Never the search bench's (`wb<copy>_`). */
export const worldPrefix = (world) => `wx_${world.slice(0, 16)}_`;
/** A workspace's id (a personal one's is its person's object too). At most 60 characters. */
export const worldWorkspaceId = (world, name) => `${worldPrefix(world)}${name.replace(/-/g, "_")}`;
/** A person's user id. */
export const worldUserId = (world, name) => `user_${worldPrefix(world)}${name.replace(/-/g, "_")}`;
/** Whether `id` is one of `world`'s ids. */
export const inWorld = (world, id) => typeof id === "string" && id.startsWith(worldPrefix(world)) && /^[A-Za-z0-9_]{1,64}$/.test(id);

export class PlanRefused extends Error {}
const refuse = (message) => {
  throw new PlanRefused(message);
};

/** `{path: text}` checked: Markdown paths, text bodies, bounded. */
export function checkNotes(notes, max = MAX_NOTES_PER_CALL) {
  if (notes === undefined) return {};
  if (notes === null || typeof notes !== "object" || Array.isArray(notes)) refuse("notes are { path: text }");
  const entries = Object.entries(notes);
  if (entries.length > max) refuse(`at most ${max} notes a call`);
  for (const [path, text] of entries) {
    if (!PATH.test(path) || path.startsWith("/") || path.includes("//")) refuse(`not a note path: ${path.slice(0, 80)}`);
    if (typeof text !== "string" || text.length > MAX_NOTE_CHARS) refuse(`a note is text, at most ${MAX_NOTE_CHARS} characters: ${path.slice(0, 80)}`);
  }
  return notes;
}

const checkPaths = (list, what) => {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > 1_000 || !list.every((path) => typeof path === "string" && PATH.test(path))) refuse(`${what} are note paths`);
  return list;
};

/**
 * The plan `world.create` is sent, checked and resolved to ids:
 *
 * ```
 * { workspaces: [{ name, kind: "personal" | "shared", slug?, notes?: {path: text}, heldBack?: [path] }],
 *   people: [{ name, personal: <workspace>, memberships?: [{ workspace, role, groups? }], pinned?: [<workspace>],
 *              grants: [{ clientId, clientName?, scopes? }], identity?, timeZone?,
 *              google?: { address, mail?: [message], events?: [event] } }] }
 * ```
 *
 * Each personal workspace belongs to exactly one person, its owner, and carries their name. `google` is the person's
 * Gmail and calendar stand-in (`google.js`). A membership names a shared workspace; `pinned`
 * names a shared workspace reached read-only beside the person's own (as `@context-lc` is pinned for everyone).
 * A `context_texts` grant is a 1:1 text's session (fifteen minutes, `op: "grant"` mints a fresh one), with the
 * person's `identity` block and `timeZone` as Tex is told them; any other client's lives as long as the world.
 */
export function checkPlan(world, input) {
  const workspaces = Array.isArray(input?.workspaces) ? input.workspaces : refuse("workspaces is a list");
  const people = Array.isArray(input?.people) ? input.people : refuse("people is a list");
  if (workspaces.length === 0 || workspaces.length > MAX_WORKSPACES) refuse(`1 to ${MAX_WORKSPACES} workspaces`);
  if (people.length === 0 || people.length > MAX_PEOPLE) refuse(`1 to ${MAX_PEOPLE} people`);
  const byName = new Map();
  let notesInAll = 0;
  for (const w of workspaces) {
    if (!NAME.test(w?.name ?? "")) refuse("a workspace's name is lowercase letters, digits and dashes");
    if (byName.has(w.name)) refuse(`two workspaces named ${w.name}`);
    if (w.kind !== "personal" && w.kind !== "shared") refuse(`${w.name} is personal or shared`);
    const slug = w.slug ?? w.name;
    if (!NAME.test(slug)) refuse(`${w.name}'s slug is a handle`);
    const notes = checkNotes(w.notes);
    notesInAll += Object.keys(notes).length;
    const heldBack = checkPaths(w.heldBack, "held-back notes");
    byName.set(w.name, { name: w.name, kind: w.kind, slug, notes, heldBack, workspaceId: worldWorkspaceId(world, w.name), members: [] });
  }
  if (notesInAll > MAX_NOTES_PER_CALL) refuse(`at most ${MAX_NOTES_PER_CALL} notes a call; put the rest with world.notes`);
  if (new Set([...byName.values()].map((w) => w.slug)).size !== byName.size) refuse("two workspaces share a slug");
  const owners = new Map();
  const seen = new Set();
  const resolved = [];
  for (const p of people) {
    if (!NAME.test(p?.name ?? "")) refuse("a person's name is lowercase letters, digits and dashes");
    if (seen.has(p.name)) refuse(`two people named ${p.name}`);
    seen.add(p.name);
    const own = byName.get(p.personal);
    if (!own || own.kind !== "personal") refuse(`${p.name}'s personal workspace is one of the plan's personal workspaces`);
    // A person is found by name (`grant`, a handle), so their personal workspace carries it.
    if (own.name !== p.name) refuse(`${p.name}'s personal workspace is named ${p.name} too`);
    if (owners.has(own.name)) refuse(`${own.name} belongs to one person`);
    owners.set(own.name, p.name);
    const memberships = Array.isArray(p.memberships ?? []) ? p.memberships ?? [] : refuse("memberships is a list");
    const reach = [{ workspace: own, role: "owner", groups: [], pinned: false }];
    for (const m of memberships) {
      const w = byName.get(m?.workspace);
      if (!w || w.kind !== "shared") refuse(`${p.name}'s memberships name the plan's shared workspaces`);
      if (!ROLES.has(m.role)) refuse("a role is owner, editor or member");
      const groups = m.groups ?? [];
      if (!Array.isArray(groups) || groups.length > 20 || !groups.every((g) => typeof g === "string" && NAME.test(g))) refuse("groups are names");
      if (reach.some((r) => r.workspace === w)) refuse(`${p.name} is in ${w.name} once`);
      reach.push({ workspace: w, role: m.role, groups, pinned: false });
    }
    for (const name of p.pinned ?? []) {
      const w = byName.get(name);
      if (!w || w.kind !== "shared" || reach.some((r) => r.workspace === w)) refuse(`${p.name}'s pinned workspaces are shared ones they are not a member of`);
      reach.push({ workspace: w, role: "member", groups: [], pinned: true });
    }
    const grants = Array.isArray(p.grants) ? p.grants : refuse(`${p.name}'s grants is a list`);
    if (grants.length === 0 || grants.length > MAX_GRANTS) refuse(`1 to ${MAX_GRANTS} grants a person`);
    const checkedGrants = grants.map((g) => {
      if (!CLIENT_ID.test(g?.clientId ?? "")) refuse("a grant names its client");
      // A 1:1 text's grant is opened by the person object itself (`personTexting.js`); a check-in's, a night's and a
      // routine's are held by a world's person object as a connection (`personRows.js` `WORLD_HELD_CLIENTS`); a
      // group chat's is the control plane's, which a world does not have yet.
      if (CONTROL_PLANE_CLIENTS.has(g.clientId) && g.clientId !== TEXTS_CLIENT_ID && !WORLD_HELD_CLIENTS.has(g.clientId)) refuse(`${g.clientId} grants are held by the control plane, which bench worlds do not have yet`);
      const scopes = g.scopes ?? SUPPORTED_SCOPES;
      if (!Array.isArray(scopes) || scopes.length === 0 || !scopes.every((s) => SUPPORTED_SCOPES.includes(s))) refuse(`scopes are among ${SUPPORTED_SCOPES.join(", ")}`);
      const clientName = typeof g.clientName === "string" ? g.clientName.slice(0, 120) : g.clientId;
      return { clientId: g.clientId, clientName, scopes: [...new Set(scopes)] };
    });
    if (new Set(checkedGrants.map((g) => g.clientId)).size !== checkedGrants.length) refuse(`${p.name} has one grant a client`);
    const identity = p.identity ?? null;
    if (identity !== null && (typeof identity !== "object" || Array.isArray(identity) || JSON.stringify(identity).length > 8_000)) refuse("identity is an object, at most 8 KB");
    const timeZone = p.timeZone ?? null;
    if (timeZone !== null && (typeof timeZone !== "string" || timeZone === "" || timeZone.length > 64)) refuse("not a time zone");
    let google;
    try {
      google = checkGoogle(p.google, p.name);
    } catch (error) {
      if (error instanceof GoogleRefused) refuse(error.message);
      throw error;
    }
    const person = { name: p.name, userId: worldUserId(world, p.name), personalWorkspaceId: own.workspaceId, reach, grants: checkedGrants, identity, timeZone, google };
    for (const r of reach) if (!r.pinned) r.workspace.members.push({ userId: person.userId, personalWorkspaceId: own.workspaceId, role: r.role, groups: r.groups });
    resolved.push(person);
  }
  for (const w of byName.values()) if (w.kind === "personal" && !owners.has(w.name)) refuse(`${w.name} has no person`);
  return { workspaces: [...byName.values()], people: resolved };
}

/**
 * The rules a world's workspace is read under (as the replay's `privacy.md` says it): a personal workspace's notes are
 * private; a shared one's top folders and root notes are the team's, and a held-back note is private.
 */
export function rulesFor({ name, kind, paths, heldBack }, accessVersion) {
  const shared = kind === "shared";
  const held = new Set(heldBack);
  const tops = [...new Set(paths.filter((path) => path.includes("/")).map((path) => path.split("/")[0]))].sort();
  const notes = shared
    ? [...paths.filter((path) => !path.includes("/") && !held.has(path)).map((path) => ({ path, visibility: "team" })), ...[...held].map((path) => ({ path, visibility: "private" }))]
    : [];
  return { etag: `world.${name}.${accessVersion}`, accessVersion, folders: shared ? tops.map((prefix) => ({ prefix, visibility: "team" })) : [], notes };
}
