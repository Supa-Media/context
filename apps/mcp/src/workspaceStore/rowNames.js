/**
 * A member's row names, read against the rows this object holds. `names` is for this object's own reads, `rules` is for
 * what `ws.open` answers. Neither adds a name the reader did not bring. `held` says which names the rows give a member,
 * for `ws.open` to hand to a session that reads as that person (`store/heldNames.js`).
 */

import { CHAT_HOMES_FOLDER } from "./accessRows.js";
import { rulesEtag } from "./accessWrite.js";

const ROW_NAME = /^@#([a-z0-9_-]{8,64})(!edit)?$/;
/** Bound values one statement takes, under a Durable Object's limit of 100. */
const PER_STATEMENT = 90;
/** More rows than this are placed by one read of every path (`accessRows.js` `liveOf`), not one lookup each. */
const PATHS_AT_ONCE = 100;
/** The least time between two log lines of one object. */
const LOG_EVERY_MS = 60 * 1000;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const inChatHomes = (path) => {
  const folded = String(path).normalize("NFC").toLowerCase();
  return folded === CHAT_HOMES_FOLDER || folded.startsWith(`${CHAT_HOMES_FOLDER}/`);
};

export function memberRowGrants(sql, access, rows, facts = null, { now = Date.now, log = (line) => console.log(JSON.stringify(line)) } = {}) {
  /** Reads answered as brought since the last line, and when that line was. */
  let aside = 0;
  let loggedAt = null;
  const countAside = () => {
    aside += 1;
    if (loggedAt !== null && now() - loggedAt < LOG_EVERY_MS) return;
    log({ event: "row_names_as_brought", count: aside });
    aside = 0;
    loggedAt = now();
  };

  /** Whether a member row here has ever carried group `name` (`members.js`). */
  const carried = (name) => all(sql.exec("SELECT 1 FROM ws_group_names WHERE name = ?", name)).length > 0;

  /** Whether `grantee` applies to `member`. Groups and addresses are resolved by the control plane (`grantFacts.js`). */
  const applies = (grantee, member) => {
    if (grantee.kind === "user") return grantee.id === member.userId;
    if (grantee.kind !== "group" && grantee.kind !== "email") return true;
    if (grantee.kind === "group" && Array.isArray(member.groupIds)) return member.groupIds.includes(grantee.id);
    if (grantee.kind === "group" && member.groups.length === 0) return false;
    const known = facts?.of(grantee.kind, grantee.id);
    if (known === undefined) return true;
    if (grantee.kind === "email") return known === member.userId;
    return known !== null && (member.groups.includes(known) || !carried(known));
  };

  /** Whether the rules held were rendered from the set held, at its version. */
  const decides = () => {
    const version = access.version();
    if (version === null || rows.rules("member")?.accessVersion !== version) return false;
    if (access.minted() === version) return true;
    const parity = access.parity();
    return parity?.version === version && parity.audiences?.member?.equal === true;
  };

  /** By token, for each of `ids` with a row here: whether its view name, and its edit name, apply to `member`. */
  const givenOn = (member, ids) => {
    const given = new Map();
    const leftOut = access.leftOut();
    for (let start = 0; start < ids.length; start += PER_STATEMENT) {
      const some = ids.slice(start, start + PER_STATEMENT);
      for (const row of all(sql.exec(`SELECT token, path, grantees FROM ws_access WHERE token IN (${some.map(() => "?").join(", ")})`, ...some))) {
        const before = given.get(row.token) ?? { view: false, edit: false };
        const owns = member.role === "owner" && !inChatHomes(row.path);
        const grants = [...JSON.parse(row.grantees), ...leftOut.filter((entry) => entry.token === row.token)].filter((grantee) => applies(grantee, member));
        given.set(row.token, { view: before.view || owns || grants.length > 0, edit: before.edit || owns || grants.some((grantee) => grantee.role === "edit") });
      }
    }
    return given;
  };

  /** What a row shared with somebody gives `member` (`held`): `text` finds such rows, `lay` puts one's names. */
  const giver = (member) => {
    const accounts = access.honoursAccounts();
    const emails = new Set(facts?.addressesOf(member.userId) ?? []);
    const groups = new Set(member.groupIds ?? []);
    const mine = (grantee, sealed) => {
      if (grantee.kind === "user") return grantee.id === member.userId;
      if (grantee.kind === "email") return emails.has(grantee.id);
      if (sealed) return false;
      return grantee.kind === "members" || (grantee.kind === "accounts" && accounts) || (grantee.kind === "group" && groups.has(grantee.id));
    };
    const byId = Array.isArray(member.groupIds) || member.groups.length === 0;
    const put = (into, row, some) => {
      if (some.length > 0) into.add(`@#${row.token}`);
      if (some.some((grantee) => grantee.role === "edit")) into.add(`@#${row.token}!edit`);
    };
    return {
      text: [member.userId, ...emails, ...groups].map((name) => JSON.stringify(name)).concat(...(byId ? [] : ['"group"']), '"members"', ...(accounts ? ['"accounts"'] : [])),
      lay(row, grantees, sealed, names, unsure) {
        put(names, row, grantees.filter((grantee) => mine(grantee, sealed)));
        put(unsure, row, grantees.filter((grantee) => !byId && !sealed && grantee.kind === "group" && member.groups.includes(facts?.of("group", grantee.id))));
      },
    };
  };

  return {
    /**
     * The names (`@#<id>`, and `@#<id>!edit`) this workspace's rows give `member` now, by their account, `members`, a
     * group they are in (by its id: a name can pass to another group) or an address known to be theirs. What isn't known
     * gives nothing here, where `applies` takes nothing away. `null` while the rules held may not be the rows' own. A grant
     * the rules leave out gives nothing either (`accessRows.js` `judgedAccessRows`): in a chat's home only people named
     * themselves, and every account only in the pinned workspace.
     *
     * `unsure` has the names of rows given to a group that shares its name with one of the member's, for a member row
     * kept before `groupIds`: not given, and not taken from a session that brought them. An address with no account known
     * is never one: it would keep a name for everybody taken off that row.
     */
    held(member) {
      if (!decides()) return null;
      const give = giver(member);
      const names = new Set();
      const unsure = new Set();
      for (let start = 0; start < give.text.length; start += PER_STATEMENT) {
        const some = give.text.slice(start, start + PER_STATEMENT);
        for (const row of all(sql.exec(`SELECT token, kind, path, grantees FROM ws_access INDEXED BY ws_access_granted WHERE grantees <> '[]' AND (${some.map(() => "instr(grantees, ?) > 0").join(" OR ")})`, ...some))) {
          give.lay(row, JSON.parse(row.grantees), inChatHomes(access.standsAt(row)), names, unsure);
        }
      }
      return { names: [...names], unsure: [...unsure].filter((name) => !names.has(name)) };
    },

    /**
     * `held` for each of `members`, in one pass over the rows shared with anybody. With `room` they are the people of a
     * group chat, and an owner is given what the others are given outside a chat's home as well: they open those notes anyway, and the chat opens
     * only what every person holds (`session.js` `roomReading`). `null` as `held`.
     */
    heldByEach(members, { room = false } = {}) {
      if (!decides()) return null;
      const people = members.map((member) => ({ owner: member.role === "owner", give: giver(member), names: new Set(), unsure: new Set() }));
      // Where a row stands is a lookup of its own, so only the rows that give one of these people something are asked.
      const theirs = [];
      for (const row of all(sql.exec("SELECT token, kind, path, grantees FROM ws_access INDEXED BY ws_access_granted WHERE grantees <> '[]'"))) {
        const grantees = JSON.parse(row.grantees);
        const any = new Set();
        for (const person of people) person.give.lay(row, grantees, false, any, any);
        if (any.size > 0) theirs.push({ row, grantees });
      }
      const at = theirs.length > PATHS_AT_ONCE ? access.liveOf() : (row) => access.standsAt(row);
      for (const { row, grantees } of theirs) {
        const sealed = inChatHomes(at(row));
        for (const person of people) person.give.lay(row, grantees, sealed, person.names, person.unsure);
        if (sealed || !room) continue;
        const others = [`@#${row.token}`, `@#${row.token}!edit`].filter((name) => people.some((person) => !person.owner && (person.names.has(name) || person.unsure.has(name))));
        for (const person of people) if (person.owner) for (const name of others) person.names.add(name);
      }
      return people.map(({ names, unsure }) => ({ names: [...names], unsure: [...unsure].filter((name) => !names.has(name)) }));
    },

    /**
     * The view names of every row open to every account, which is what somebody reads here who is no member
     * (`docs/decisions/privacy-and-sharing/all-context-users.md`): none outside the pinned workspace, and none of a
     * chat's home. `null` while the rules held may not be the rows' own.
     */
    everyAccount() {
      if (!decides()) return null;
      if (!access.honoursAccounts()) return [];
      const names = new Set();
      for (const row of all(sql.exec(`SELECT token, kind, path, grantees FROM ws_access INDEXED BY ws_access_granted WHERE grantees <> '[]' AND instr(grantees, '"accounts"') > 0`))) {
        if (!JSON.parse(row.grantees).some((grantee) => grantee.kind === "accounts") || inChatHomes(access.standsAt(row))) continue;
        names.add(`@#${row.token}`);
      }
      return [...names];
    },

    /** `tokens`, kept to the rows that apply to `member`. */
    names(member, tokens) {
      const asked = [...tokens].map((token) => ROW_NAME.exec(token)).filter((match) => match !== null);
      if (asked.length === 0) return tokens;
      if (!decides()) {
        countAside();
        return tokens;
      }
      const given = givenOn(member, [...new Set(asked.map((match) => match[1]))]);
      const held = new Set(tokens);
      for (const [token, id, edit] of asked) {
        const row = given.get(id);
        if (row !== undefined && !(edit === undefined ? row.view : row.edit)) held.delete(token);
      }
      return held;
    },

    /** The row-token names from `rules` that apply to `member` (`judgedReader` keeps these and drops the rest). */
    tokens(member, rules) {
      if (rules === null || rules === undefined) return [];
      const tokens = new Set();
      for (const entry of [...(rules.folders ?? []), ...(rules.notes ?? [])]) {
        if (ROW_NAME.test(entry.visibility)) tokens.add(entry.visibility);
      }
      if (tokens.size === 0) return [];
      return [...this.names(member, [...tokens])];
    },

    /** The member rules held, as they apply to `member`. */
    rules(member, rules) {
      if (rules === null) return rules;
      const idOf = (entry) => ROW_NAME.exec(entry.visibility)?.[1] ?? null;
      const ids = new Set([...rules.folders, ...rules.notes].map(idOf).filter((id) => id !== null));
      if (ids.size === 0) return rules;
      if (!decides()) {
        countAside();
        return rules;
      }
      const given = givenOn(member, [...ids]);
      const closed = new Set([...given].filter(([, row]) => !row.view).map(([id]) => id));
      if (closed.size === 0) return rules;
      const close = (entry) => (closed.has(idOf(entry)) ? { ...entry, visibility: "private" } : entry);
      const narrowed = { ...rules, folders: rules.folders.map(close), notes: rules.notes.map(close) };
      return { ...narrowed, etag: rulesEtag(narrowed, rules.accessVersion) };
    },
  };
}
