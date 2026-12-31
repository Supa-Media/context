/**
 * A member's row names, read against the rows this object holds. `names` is for this object's own reads, `rules` is for
 * what `ws.open` answers. Neither adds a name the reader did not bring.
 */

import { CHAT_HOMES_FOLDER, governingAccessRow } from "./accessRows.js";
import { rulesEtag } from "./accessWrite.js";

const ROW_NAME = /^@#([a-z0-9-]{8,64})(!edit)?$/;
/** Bound values one statement takes, under a Durable Object's limit of 100. */
const PER_STATEMENT = 90;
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
    if (grantee.kind === "group" && member.groups.length === 0) return false;
    const known = facts?.of(grantee.kind, grantee.id);
    if (known === undefined) return true;
    if (grantee.kind === "email") return known === member.userId;
    return known !== null && (member.groups.includes(known) || !carried(known));
  };

  /**
   * Whether `grantee` gives `member` edit, strictly: a group or address is answered only when its fact is known
   * (`grantFacts.js`), never on an unknown one. `members` and `accounts` grants apply to every live member, as
   * `accessNamesFor` matches them.
   */
  const editApplies = (grantee, member) => {
    if (grantee.kind === "user") return grantee.id === member.userId;
    if (grantee.kind === "members" || grantee.kind === "accounts") return true;
    if (grantee.kind === "email") return facts?.of("email", grantee.id) === member.userId;
    if (grantee.kind === "group") {
      if (!Array.isArray(member.groups) || member.groups.length === 0) return false;
      const known = facts?.of("group", grantee.id);
      return typeof known === "string" && known !== "" && member.groups.includes(known);
    }
    return false;
  };

  /** Whether the rules held were rendered from the set held, at its version. */
  const decides = () => {
    const version = access.version();
    if (version === null || rows.rules("member")?.accessVersion !== version) return false;
    if (access.minted() === version) return true;
    const parity = access.parity();
    return parity?.version === version && parity.audiences?.member?.equal === true;
  };

  /**
   * Whether `member` may write `path` by an edit grant on the row that governs it, read against the rows this object
   * holds now: `{edit: true}`, `{edit: false}`, or `{edit: false, unavailable: true}` when this object cannot judge
   * yet (no access set held, rules not rendered from it, parity unsettled). The control plane's `memberMayWrite`
   * reads rows frozen since Dec 26; this is the object-side check the gateway's write door uses. Everything else
   * fails closed: no live member, no governing row, an unresolvable grant or a sealed chat home all answer no.
   */
  const editVerdict = (member, path) => {
    if (member === null || member === undefined || member.role !== "member") return { edit: false };
    if (typeof path !== "string" || path === "") return { edit: false };
    // The sealed chat homes are never an edit grant's to open, even under an outer folder's grant.
    if (inChatHomes(path)) return { edit: false };
    if (access.version() === null) return { edit: false, unavailable: true };
    if (!decides()) return { edit: false, unavailable: true };
    const judged = access.judged();
    if (judged === null) return { edit: false, unavailable: true };
    const governing = governingAccessRow(judged, path);
    if (governing === null || typeof governing.noteId !== "string" || governing.noteId === "") return { edit: false };
    const grants = [...governing.grantees, ...access.leftOut().filter((entry) => entry.token === governing.noteId)];
    return { edit: grants.some((grantee) => grantee.role === "edit" && editApplies(grantee, member)) };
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

  return {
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

    /** Whether `member` may write `path` by an edit grant on the row that governs it, with "cannot tell yet" kept. */
    editVerdict,

    /** Whether `member` may write `path`, as a boolean: false when this object cannot judge yet too. */
    mayEdit(member, path) {
      return editVerdict(member, path).edit === true;
    },
  };
}
