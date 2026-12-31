/**
 * `ws.write.sharing`: who can see one note or folder, decided and committed in the workspace object for the app
 * (`live/noteVisibilityRoute.js`). The object holds the only live copy of the access rows, so nothing here is left for
 * the control plane to decide. `writeAccess` (`accessWrite.js`) makes the change, so the rule, the version and the
 * rendered rules are those of every other access write; this op only says which change was asked for. Two kinds:
 *
 * - **a tier** (`visibility`, with `members` or `accounts`): the built-in grants go, everybody named stays. `members`
 *   is base `private` plus the members grant, written as plain `team` in the pinned workspace, whose pin readers are
 *   guests (`docs/decisions/privacy-and-sharing/all-context-users.md`). `accounts` is base `team` plus the accounts
 *   grant, in the pinned workspace alone.
 * - **a list** (`grantees`, with an optional `base`): the whole list replaces the row's, judged against the
 *   row the caller read (`expectedRow`). Each entry names exactly one of
 *   `handle`, `userId`, `groupId`, `email`, `members` or `accounts`. A handle, an address (a member's names the member),
 *   or a person who is neither a member nor named on some list here, is asked of the control plane: the op answers `RESOLVE` and writes nothing, and the
 *   gateway calls again with what it was told (`resolved`, `[{handle, grantee}]`, a person under their id). One that names nobody refuses the whole list, with
 *   `GRANTEE_NOT_FOUND` and nothing that says which.
 *
 * Only the owner may ask. A path with no row is `NOT_FOUND`: the app changes what is in its tree, so nothing waits here.
 * The mirror record carries `audit`, from which `objectAccessMirror.access` writes the audit event, the activity line
 * and the search retier. A change that is already so writes nothing and says nothing.
 */

import { folderTiers, isBuiltIn, judgingSet, keyOf, sealedHere, writeAccess } from "./accessWrite.js";
import { handleKey } from "./handleCache.js";
import { WriteOpRefused } from "./writeRefusal.js";

export const SHARING_OP = "ws.write.sharing";
const VISIBILITIES = new Set(["private", "team"]);
const ACTOR_ROLES = new Set(["owner", "editor", "member"]);
const BASES = new Set(["private", "team", "inherit"]);
const NAMES = ["handle", "userId", "groupId", "email", "members", "accounts"];
/** Someone's address, as an invitation takes one (`apps/convex/functions/lib/invitees.ts`). */
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,63}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TEXT = 1024;
const MAX_ENTRIES = 100;

const refused = (code) => ({ answer: { ok: false, code }, change: null, narrows: false });
const text = (value) => typeof value === "string" && value !== "" && value.length <= MAX_TEXT && !value.includes("\0");
const flag = (value, name) => {
  if (value !== undefined && typeof value !== "boolean") throw new WriteOpRefused(`${name} is a flag`);
  return value === true;
};

/** The body, checked. One that is not a sharing change throws `WriteOpRefused` (answered 422). */
function parse(body) {
  if (!text(body.path)) throw new WriteOpRefused("a sharing change names its path");
  if (body.kind !== "file" && body.kind !== "folder") throw new WriteOpRefused("a row is a file or a folder");
  const actor = body.actor ?? null;
  if (actor === null || typeof actor !== "object" || !ACTOR_ROLES.has(actor.role)) throw new WriteOpRefused("a sharing change names its actor's role");
  // The audit event names who did it.
  if (typeof actor.userId !== "string") throw new WriteOpRefused("a sharing change names its actor");
  if (body.grantees !== undefined) {
    if (body.visibility !== undefined || !Array.isArray(body.grantees)) throw new WriteOpRefused("a sharing change is a tier or a list");
    if (body.base !== undefined && !BASES.has(body.base)) throw new WriteOpRefused("a base is private, team or inherit");
    return;
  }
  if (!VISIBILITIES.has(body.visibility)) throw new WriteOpRefused("a tier is private or team");
  const members = flag(body.members, "members");
  const accounts = flag(body.accounts, "accounts");
  if (members && (accounts || body.visibility !== "private")) throw new WriteOpRefused("members go with private alone");
  if (accounts && body.visibility !== "team") throw new WriteOpRefused("accounts go with team");
}

/** The list a tier leaves the row, or `undefined` where it stays exactly as it is. */
function listForTier(own, builtIn) {
  if (builtIn === null && !own.some(isBuiltIn)) return undefined;
  const others = own.filter((grantee) => !isBuiltIn(grantee));
  if (builtIn === null) return others;
  // A members grant already there keeps its role; a new one reads. `accounts` only ever reads.
  const role = builtIn === "members" ? (own.find((grantee) => grantee.kind === "members")?.role ?? "view") : "view";
  return [...others, { kind: builtIn, id: builtIn, role }];
}

/** What a tier asks of the row: the change, and what its audit event and answer say. */
function tierAsked(ctx, body, set, row, own) {
  const pinned = set.accounts === true;
  if (body.accounts === true && !pinned) return { refuse: "FORBIDDEN" };
  const membersHere = body.members === true && pinned;
  const tier = membersHere ? "team" : body.visibility;
  const builtIn = body.accounts === true ? "accounts" : body.members === true && !membersHere ? "members" : null;
  const grantees = listForTier(own, builtIn);
  if (row.kind === "folder") {
    return { base: tier, grantees, audit: { action: "visibility.folder", to: body.visibility, visibility: tier }, answer: { visibility: tier, inherited: tier, exception: false } };
  }
  // A note is back to following its folders only when that is its tier anyway, now and once nothing closes them, and
  // nobody is named on it.
  const [inherited, lasting] = folderTiers(ctx, row.path);
  const exception = tier !== inherited;
  const follows = tier === inherited && tier === lasting && (grantees ?? own).length === 0;
  return {
    base: follows ? "inherit" : tier,
    grantees,
    audit: { action: "visibility.note", to: body.visibility, visibility: tier, exception },
    answer: { visibility: tier, inherited, exception },
  };
}

/** The entries as grantees, or what stops them: a shape nobody sends, names still to ask, or a name nobody holds. */
function namedOn(ctx, body, set) {
  if (body.grantees.length > MAX_ENTRIES || (body.base === "inherit" && body.grantees.length > 0)) return { refuse: "INVALID" };
  const told = new Map();
  for (const entry of Array.isArray(body.resolved) ? body.resolved.slice(0, MAX_ENTRIES) : []) told.set(entry?.handle, entry?.grantee ?? null);
  const held = new Set(set.rows.flatMap((record) => record.grantees.map(keyOf)));
  const grantees = [];
  /** Members given by their address. One the list names another way too keeps the more they are given. */
  const byAddress = [];
  const ask = { handles: [], users: [] };
  for (const entry of body.grantees) {
    if (!entry || typeof entry !== "object" || (entry.role !== "view" && entry.role !== "edit")) return { refuse: "INVALID" };
    const named = NAMES.filter((name) => entry[name] !== undefined);
    if (named.length !== 1) return { refuse: "INVALID" };
    const [by] = named;
    const value = entry[by];
    const { role } = entry;
    if (by === "members" || by === "accounts") {
      if (value !== true) return { refuse: "INVALID" };
      grantees.push({ kind: by, id: by, role });
    } else if (typeof value !== "string") return { refuse: "INVALID" };
    else if (by === "email") {
      const email = value.trim().toLowerCase();
      if (!EMAIL.test(email)) return { refuse: "GRANTEE_NOT_FOUND" };
      // A member's own address names the member, who opens it as themself; anybody else's stays an address.
      if (!told.has(email)) ask.users.push(email);
      else if (told.get(email)?.kind === "user" && ID.test(told.get(email).id)) byAddress.push({ kind: "user", id: told.get(email).id, role });
      else grantees.push({ kind: "email", id: email, role });
    } else if (by === "groupId") {
      // By id, only a group some list here already names; a new one comes by its handle.
      if (!held.has(`group:${value}`)) return { refuse: "GRANTEE_NOT_FOUND" };
      grantees.push({ kind: "group", id: value, role });
    } else if (by === "userId") {
      if (!ID.test(value)) return { refuse: "GRANTEE_NOT_FOUND" };
      // By id, only someone the owner already sees: a member, or a person some list here already names.
      if (held.has(`user:${value}`) || told.get(value)?.id === value) grantees.push({ kind: "user", id: value, role });
      else if (told.has(value)) return { refuse: "GRANTEE_NOT_FOUND" };
      else ask.users.push(value);
    } else {
      const key = handleKey(value);
      if (key === null) return { refuse: "GRANTEE_NOT_FOUND" };
      const found = told.get(`@${key}`);
      if (found && (found.kind === "user" || found.kind === "group") && ID.test(found.id)) grantees.push({ kind: found.kind, id: found.id, role });
      else if (found === null) return { refuse: "GRANTEE_NOT_FOUND" };
      else ask.handles.push(`@${key}`);
    }
  }
  if (ask.handles.length + ask.users.length > 0) return { ask };
  for (const grantee of byAddress) {
    const same = grantees.find((entry) => entry.kind === "user" && entry.id === grantee.id);
    if (same === undefined) grantees.push(grantee);
    else if (grantee.role === "edit") same.role = "edit";
  }
  return { grantees };
}

/** `ctx` is the op context `serveWrites.js` builds. */
export function writeSharing(ctx, body) {
  parse(body);
  if (body.actor.role !== "owner") return refused("FORBIDDEN");
  const set = judgingSet(ctx);
  if (set === null) return refused("NOT_READY");
  // Before the row is looked for, so nobody learns which chat homes there are.
  if (sealedHere(ctx, body.path)) return refused("FORBIDDEN");
  const row = ctx.rows.byPath(body.path);
  if (row === null || row.kind !== body.kind) return refused("NOT_FOUND");

  const token = row.noteId ?? row.id;
  const own = set.rows.find((record) => record.token === token && record.kind === row.kind)?.grantees ?? [];
  let asked;
  if (body.grantees === undefined) asked = tierAsked(ctx, body, set, row, own);
  else {
    const named = namedOn(ctx, body, set);
    if (named.ask) return { answer: { ok: false, code: "RESOLVE", ...named.ask }, change: null, narrows: false };
    asked = named.refuse ? named : { base: body.base, grantees: named.grantees, audit: { action: "access.list" }, answer: {} };
  }
  if (asked.refuse) return refused(asked.refuse);

  const result = writeAccess(ctx, {
    path: row.path,
    kind: row.kind,
    ...(asked.base === undefined ? {} : { base: asked.base }),
    ...(asked.grantees === undefined ? {} : { grantees: asked.grantees, mode: "set" }),
    ...(body.expectedRow === undefined ? {} : { expectedRow: body.expectedRow }),
    ...(body.workspaceKind === undefined ? {} : { workspaceKind: body.workspaceKind }),
    actor: body.actor,
  });
  // `writeAccess` answers `NOT_FOUND` for a grantee the row may not hold (`accounts` outside the pinned workspace).
  if (result.answer.ok !== true) return result.answer.code === "NOT_FOUND" ? refused("GRANTEE_NOT_FOUND") : result;
  if (result.change !== null) result.change.record.audit = { actorUserId: body.actor.userId, ...asked.audit };
  return { ...result, answer: { ok: true, version: result.answer.version, path: row.path, ...asked.answer } };
}
