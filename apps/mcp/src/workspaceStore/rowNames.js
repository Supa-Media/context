/**
 * A member's row names, read against the rows this object holds. `names` is for this object's own reads, `rules` is for
 * what `ws.open` answers. Neither adds a name the reader did not bring.
 */

import { CHAT_HOMES_FOLDER } from "./accessRows.js";
import { rulesEtag } from "./accessWrite.js";

const ROW_NAME = /^@#([a-z0-9-]{8,64})(!edit)?$/;
/** Bound values one statement takes, under a Durable Object's limit of 100. */
const PER_STATEMENT = 90;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const inChatHomes = (path) => {
  const folded = String(path).normalize("NFC").toLowerCase();
  return folded === CHAT_HOMES_FOLDER || folded.startsWith(`${CHAT_HOMES_FOLDER}/`);
};

/** Whether `grantee` applies to `member`. Groups and addresses are resolved by the control plane. */
function mayGive(grantee, member) {
  if (grantee.kind === "user") return grantee.id === member.userId;
  if (grantee.kind === "group") return member.groups.length > 0;
  return true;
}

export function memberRowGrants(sql, access, rows) {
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
    for (let start = 0; start < ids.length; start += PER_STATEMENT) {
      const some = ids.slice(start, start + PER_STATEMENT);
      for (const row of all(sql.exec(`SELECT token, path, grantees FROM ws_access WHERE token IN (${some.map(() => "?").join(", ")})`, ...some))) {
        const before = given.get(row.token) ?? { view: false, edit: false };
        const owns = member.role === "owner" && !inChatHomes(row.path);
        const grants = JSON.parse(row.grantees).filter((grantee) => mayGive(grantee, member));
        given.set(row.token, { view: before.view || owns || grants.length > 0, edit: before.edit || owns || grants.some((grantee) => grantee.role === "edit") });
      }
    }
    return given;
  };

  return {
    /** `tokens`, kept to the rows that apply to `member`. */
    names(member, tokens) {
      const asked = [...tokens].map((token) => ROW_NAME.exec(token)).filter((match) => match !== null);
      if (asked.length === 0 || !decides()) return tokens;
      const given = givenOn(member, [...new Set(asked.map((match) => match[1]))]);
      const held = new Set(tokens);
      for (const [token, id, edit] of asked) {
        const row = given.get(id);
        if (row !== undefined && !(edit === undefined ? row.view : row.edit)) held.delete(token);
      }
      return held;
    },

    /** The member rules held, as they apply to `member`. */
    rules(member, rules) {
      if (rules === null || !decides()) return rules;
      const idOf = (entry) => ROW_NAME.exec(entry.visibility)?.[1] ?? null;
      const ids = new Set([...rules.folders, ...rules.notes].map(idOf).filter((id) => id !== null));
      const given = givenOn(member, [...ids]);
      const closed = new Set([...given].filter(([, row]) => !row.view).map(([id]) => id));
      if (closed.size === 0) return rules;
      const close = (entry) => (closed.has(idOf(entry)) ? { ...entry, visibility: "private" } : entry);
      const narrowed = { ...rules, folders: rules.folders.map(close), notes: rules.notes.map(close) };
      return { ...narrowed, etag: rulesEtag(narrowed, rules.accessVersion) };
    },
  };
}
