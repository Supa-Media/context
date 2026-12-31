/**
 * Who may open what in a workspace kept on a Mac, besides the owner whose Mac it is
 * (`docs/decisions/gateway-protocol/local-workspace-reach.md`).
 *
 * The people are decided here and the notes are there, so each request carries the asker's own settings by id and the
 * Mac holds its live tree to them (`engine/src/people.rs`). They come from two places:
 * - the access rules a moved workspace left here, by the ids its notes kept;
 * - `ws_mac_access`, what an owner has shared or closed since, and all there is for a workspace born on a Mac.
 *
 * Nothing here holds a name or a place: a setting is an id and who it is open to. An id with no setting here is closed
 * by the Mac, which knows where it is.
 */
import { SEALED } from "../privacy/engine.js";
import { tokenFor } from "../privacy/rowAccess.js";
import { ACCESS_HOMES } from "./access.js";
import { judgedReader } from "./members.js";

const NONE = 0;
const VIEW = 1;
const EDIT = 2;
const TEAM = "team";
const CLOSED = [NONE, "private"];
/** Settings one request carries, and places one share names. Past it nobody but the owner is let in. */
const MOST = 20_000;
const MOST_PEOPLE = 100;
const MOST_ABOVE = 200;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max;
const writes = (role) => role === "owner" || role === "editor";
const idOf = (row) => row.noteId ?? row.id;

/** `{kind, id, name?, role}` as it is kept, or null. A group is told by the name a person's grant carries. */
function granteeOf(value) {
  if (value === null || typeof value !== "object" || (value.role !== "view" && value.role !== "edit")) return null;
  const { kind, role } = value;
  if (kind === "members") return { kind, id: "members", role };
  if (!text(value.id, 320)) return null;
  if (kind === "user" || kind === "email") return { kind, id: value.id, role };
  if (kind !== "group" || !text(value.name, 100)) return null;
  return { kind, id: value.id, name: value.name.trim().replace(/^@/, "").toLowerCase(), role };
}

export function macPeople(sql, store) {
  sql?.exec(`CREATE TABLE IF NOT EXISTS ws_mac_access (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, base TEXT NOT NULL, people TEXT NOT NULL, version INTEGER NOT NULL)`);
  const recordOf = (row) => ({ id: row.id, kind: row.kind, base: row.base, people: JSON.parse(row.people), version: Number(row.version) });
  // full-scan-ok: every place an owner set, and each is wanted: one request carries a person's settings whole (MOST).
  const kept = () => all(sql?.exec("SELECT * FROM ws_mac_access")).map(recordOf);
  const one = (id) => all(sql.exec("SELECT * FROM ws_mac_access WHERE id = ?", id)).map(recordOf)[0] ?? null;
  const put = ({ id, kind, base, people, version }) =>
    sql.exec("INSERT OR REPLACE INTO ws_mac_access (id, kind, base, people, version) VALUES (?, ?, ?, ?, ?)", id, kind, base, JSON.stringify(people), version);

  /** The id of the row a rule names, or null where none stands there now. */
  const rowIdAt = (path) => {
    const row = store.rows.byPath(path);
    return row === null ? null : idOf(row);
  };

  /** Every setting the cloud's own rules hold, as `[id | "", visibility]`: "" is the whole workspace. */
  function ruled() {
    const held = store.rows.rules?.("member") ?? null;
    const found = [];
    for (const { prefix, visibility } of held?.folders ?? []) {
      const path = prefix.replace(/\/+$/, "");
      const id = path === "" ? "" : rowIdAt(path);
      if (id !== null) found.push([id, visibility]);
    }
    for (const { path, visibility } of held?.notes ?? []) {
      const id = rowIdAt(path);
      if (id !== null) found.push([id, visibility]);
    }
    return found;
  }

  /** The person now, with the names this object's own rows give them: by the members held here, and only where none are, by the gateway's own session. */
  function personOf({ actor, role, private: whole, names }) {
    if (store.members.home() !== ACCESS_HOMES.OBJECT) return { id: actor, role, whole: whole === true && role === "owner", tokens: new Set(names) };
    const read = judgedReader(store.members, { userId: actor, scope: whole === true ? "private" : TEAM, groups: names, asPerson: true });
    return read === null ? null : { id: actor, role: store.members.member(actor).role, whole: read.scope === "private", tokens: read.tokens };
  }

  function byRule(person, visibility) {
    if (visibility === SEALED) return CLOSED;
    if (person.whole) return [EDIT, visibility];
    if (visibility === TEAM) return [writes(person.role) ? EDIT : VIEW, TEAM];
    if (!person.tokens.has(visibility)) return CLOSED;
    return [person.tokens.has(`${visibility}!edit`) ? EDIT : VIEW, visibility];
  }

  function bySharing(person, { id, base, people }) {
    const audience = base === TEAM ? TEAM : people.length > 0 ? tokenFor(id) : "private";
    if (person.whole) return [EDIT, audience];
    let level = base !== TEAM ? NONE : writes(person.role) ? EDIT : VIEW;
    for (const { kind, id: who, name, role } of people) {
      // By its name now where this object is told it, so a group that took an old name is not the one named here.
      const known = kind === "group" ? store.grantFacts?.of("group", who) : null;
      const group = known === undefined ? name : known;
      if (kind === "members" || (kind === "user" && who === person.id) || (group !== null && person.tokens.has(`@${group}`))) {
        level = Math.max(level, role === "edit" ? EDIT : VIEW);
      }
    }
    return level === NONE ? CLOSED : [level, audience];
  }

  /**
   * What the Mac holds this person to: `{who, root?, set: {id: [level, audience]}}`, closed places among them. Null for
   * somebody who is nobody here, or more than one request carries.
   */
  function rulesFor(reader) {
    const person = personOf(reader);
    if (person === null) return null;
    const set = new Map(ruled().map(([id, visibility]) => [id, byRule(person, visibility)]));
    for (const held of kept()) set.set(held.id, bySharing(person, held));
    const root = set.get("") ?? (person.whole ? [EDIT, "private"] : undefined);
    set.delete("");
    if (set.size > MOST) return null;
    // A connection that may only read is told so by the level, too.
    const allowed = ([level, audience]) => [reader.canWrite === true ? level : Math.min(level, VIEW), audience];
    return { who: person.id, ...(root === undefined ? {} : { root: allowed(root) }), set: Object.fromEntries([...set].map(([id, reach]) => [id, allowed(reach)])) };
  }

  /** The setting that decides for the first of `ids`, a place and the folders above it, for its owner's own eyes. */
  function access(ids) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MOST_ABOVE || !ids.every((id) => text(id, 256))) return null;
    const version = one(ids[0])?.version ?? 0;
    const cloud = new Map((store.access?.judged?.() ?? []).map((row) => [row.noteId, row]));
    for (const id of ids) {
      const held = one(id) ?? cloud.get(id) ?? null;
      if (held === null || (!held.people && (held.base ?? null) === null && held.grantees.length === 0)) continue;
      const people = (held.people ?? held.grantees).map(({ kind, id: who, name, role }) => ({ kind, id: who, role, ...(name === undefined ? {} : { name }) }));
      return { at: id, base: held.base ?? "private", people, version };
    }
    return { at: null, base: "private", people: [], version };
  }

  /** An owner's new setting, checked and not kept yet: `{next, before, tell}`, or a word for why not. */
  function shared({ id, kind, base, people, expected }) {
    if (!text(id, 256) || (kind !== "note" && kind !== "folder") || (base !== TEAM && base !== "private") || !Array.isArray(people) || people.length > MOST_PEOPLE) return "invalid";
    // Somebody new has to be in the workspace. Whoever the cloud's list already named stays on it for the way back.
    const named = new Set(access([id]).people.map((held) => `${held.kind}:${held.id}`));
    // The cloud's own list keeps a group by id alone. It is told its name here; one with none left lets nobody in.
    const nameless = (held) => held?.kind === "group" && held.name === undefined && named.has(`group:${held.id}`);
    const list = people.map((held) => granteeOf(nameless(held) ? { ...held, name: store.grantFacts?.of("group", held.id) || "?" } : held));
    if (list.includes(null)) return "invalid";
    const before = one(id);
    if ((before?.version ?? 0) !== expected) return "conflict";
    const here = store.members.home() === ACCESS_HOMES.OBJECT;
    if (list.some((held) => !named.has(`${held.kind}:${held.id}`) && (held.kind === "email" || (here && held.kind === "user" && store.members.member(held.id) === null)))) return "invalid";
    const own = new Set([...ruled().map(([held]) => held), ...kept().map((held) => held.id)]);
    own.delete(id);
    own.delete("");
    if (own.size >= MOST) return "invalid";
    const next = { id, kind, base, people: list, version: Math.max(Date.now(), expected + 1) };
    return { next, before, tell: { id, open: base === TEAM || list.length > 0, team: base === TEAM, kept: [...own] } };
  }

  return {
    rulesFor,
    access,
    shared,
    kept,
    keep: put,
    /** Takes back a setting for a place the Mac doesn't have, unless something newer has replaced it. */
    undo({ next, before }) {
      if (one(next.id)?.version !== next.version) return;
      if (before === null) sql.exec("DELETE FROM ws_mac_access WHERE id = ?", next.id);
      else put(before);
    },
    /** Back in the cloud, whose own rules hold all of it by now. */
    clear: () => void sql?.exec("DELETE FROM ws_mac_access"),
  };
}

