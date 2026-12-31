/**
 * Whether a workspace object's notes are the live ones (`hostingMove.js` says what each place means), and the guard
 * every write passes. Apart from the move itself, so the object's readers and writers need none of its code.
 */

import { TexObjectRefused } from "../../../../packages/shared/src/texContract/texStoreWire.cjs";

const NAME = "hosting";

/**
 * Calls that change a note, its place or where notes live. Access, membership and the control plane's own pushes go on
 * while it is away, so someone removed is removed; a push that changes a row during a hold shows in the comparison.
 */
const CHANGES = new Set([
  "put", "delete", "wipe", "restore", "ws.collab.replace", "ws.collab.commit", "ws.create", "ws.createLinked", "ws.home", "ws.links.save",
]);
/** Someone losing access is never held back. */
const NARROWS = "ws.write.dropGrantee";

export const AWAY = "This workspace is moving, or is on its owner's computer. Nothing was changed.";

export const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The mark, and the guard every write in this object passes. */
export function workspaceHosting(sql, { now = Date.now } = {}) {
  let held;
  let own = 0;
  const get = () => {
    if (held === undefined) held = JSON.parse(all(sql.exec("SELECT value FROM ws_meta WHERE name = ?", NAME))[0]?.value ?? "null");
    return held;
  };
  const set = (value) => {
    if (value === null) sql.exec("DELETE FROM ws_meta WHERE name = ?", NAME);
    else sql.exec("INSERT INTO ws_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", NAME, JSON.stringify(value));
    held = value;
  };
  const closed = () => {
    const mark = get();
    return mark !== null && (mark.place !== "held" || mark.until > api.now());
  };
  const api = {
    get,
    set,
    closed,
    now,
    /** Whether a call must be refused as it arrives. */
    refuses: (op) => op !== NARROWS && (CHANGES.has(op) || op.startsWith("ws.write.")) && closed(),
    /** Right before any note's bytes change, whoever changes them: an alarm's own writes too. */
    guard: () => {
      if (own === 0 && closed()) throw new TexObjectRefused(AWAY);
    },
    /** The move's own writes. Calls from anyone else still stop at `refuses`. */
    during: async (work) => {
      own += 1;
      try {
        return await work();
      } finally {
        own -= 1;
      }
    },
    /**
     * Whether a binding the control plane answered may be kept. For a while after a switch was asked for, one may have
     * been read a moment before it. Later than that, a binding at all is the control plane saying the notes are here:
     * a switch that never landed, or one back whose last word was lost.
     */
    takesBinding: () => {
      const mark = get();
      if (mark === null || mark.place === "held") return true;
      if (mark.until > api.now()) return false;
      set(null);
      return true;
    },
  };
  return api;
}

