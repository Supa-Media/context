/**
 * The move log and everything read from it, for one workspace object (`moveLog.js`, `linkNumbers.js`, `linkSweep.js`;
 * `docs/decisions/storage-and-credentials/moved-note-links.md`), and the `ws.links.*` calls the control plane's
 * repair makes through the door:
 *
 * - `ws.links.waiting {skip?, since?, of?}`: the next notes with a link to follow (or those at `of`), the log and all
 *   that is kept of each, in one answer.
 * - `ws.links.live {at, paths}`: whether a file stood at each path at that number.
 * - `ws.links.settle {notes, base, losses}`: what a repair decided of notes whose text stays.
 * - `ws.links.save {...}`: a note's new text and what is kept of its links, together or not at all (`linkSave.js`).
 * - `ws.links.expire`: a repair was given up on, so the object empties the log alone.
 *
 * Each answers `{served: false}` where the log is not kept: `CONTEXT_MOVE_LOG` is not `on`, or the workspace's notes
 * are not served from here. The control plane then does what it did before.
 */

import { HOMES } from "./api.js";
import { linkNumbers } from "./linkNumbers.js";
import { serveLinkSave } from "./linkSave.js";
import { linkSweep } from "./linkSweep.js";
import { prepareMoveLog } from "./moveLog.js";
import { WorkspaceRowRefused } from "./rows.js";

const KEY = /^notes\/[A-Za-z0-9-]{1,128}\.md$/;
/** Later than any push the control plane has read: what the mirror has not taken, and nothing it has. */
const EVER = Number.MAX_SAFE_INTEGER;
const OPS = new Set(["ws.links.waiting", "ws.links.live", "ws.links.settle", "ws.links.save", "ws.links.expire"]);
export const isLinkCall = (op) => OPS.has(op);

/**
 * `store` is the object's own (`workspaceStore.js`), read when it is needed: this is made while it is being built.
 * `on` is the switch; `arm` asks for the alarm.
 */
export function moveLogLinks(sql, { store, on, arm = () => {}, now = Date.now }) {
  const waitingMoves = () => store().mirror?.unseenMoves(EVER) ?? [];
  const coming = () => (store()?.marks?.count() ?? 0) > 0;
  const numbers = linkNumbers(sql, { coming, store });
  const sweep = linkSweep(sql, {
    objects: { head: (key) => store().objects.head(key), get: (key, options) => store().objects.get(key, options) },
    numbers,
    current: () => store().facts.linkIndexCurrent(),
    // Only changes on their way to or from the control plane: kept `stopped` words (`refusedAccess.js`) never drain while the copy is stopped.
    busy: () => coming() || waitingMoves().length > 0 || (store().mirror?.unseen(EVER, { coming: true }) ?? []).length > 0,
    now,
    rules: () => store().rows.rules("member"),
  });
  let kept = false;
  const links = {
    /** Start or drop the log, as the switch and the workspace's home say now. */
    refresh() {
      const { rows, forwarding } = store();
      const serves = rows.home() === HOMES.OBJECT && typeof rows.backfilledAt() === "number";
      kept = prepareMoveLog(sql, { on: on && serves, ledger: forwarding?.held()?.entries ?? null, moves: serves ? waitingMoves() : [], now: now() });
    },
    kept: () => kept,
    sweep,
    numbers,
    /** Whether a save would be judged by places or rules about to change: the object's own access changes already count here. */
    busy: () => coming() || waitingMoves().length > 0,
    beforePut: (key, bytes, old) => {
      if (kept) return numbers.beforePut(key, bytes, old);
    },
    removed: (key) => {
      if (kept && KEY.test(key)) sweep.forget(key);
    },
    wake: () => (kept ? sweep.wake() : null),
    run: () => {
      if (kept) sweep.run();
    },
    expire: () => {
      sweep.expire();
      arm();
    },
  };
  return links;
}

const numbersIn = (fields, ...names) => {
  for (const name of names) if (!Number.isSafeInteger(fields[name]) || fields[name] < 0) throw new WorkspaceRowRefused(`a link call needs its ${name}`);
};
function checkNote(note) {
  if (!note || !KEY.test(note.key ?? "") || typeof note.etag !== "string") throw new WorkspaceRowRefused("not a note's links");
  numbersIn(note, "rev");
  const { record } = note;
  if (!record || !Array.isArray(record.links) || ![0, 1, 2].includes(record.flag)) throw new WorkspaceRowRefused("not a note's links");
  numbersIn(record, "saved");
  for (const entry of record.links) {
    const [link, state] = Array.isArray(entry) ? entry : [];
    if (typeof link !== "string" || !/^[wi]/.test(link) || !state || !(state.mark === true || Number.isSafeInteger(state.since))) throw new WorkspaceRowRefused("not a link's number");
    if (state.pin !== undefined && typeof state.pin !== "string") throw new WorkspaceRowRefused("not a link's place");
  }
  return note;
}
const pathsIn = (value) => {
  if (!Array.isArray(value) || value.length > 100_000 || !value.every((path) => typeof path === "string" && path !== "")) throw new WorkspaceRowRefused("not a list of paths");
  return value;
};

export async function serveMoveLinks(store, op, fields) {
  const links = store.moveLinks;
  if (!links?.kept()) return { served: false };
  const { sweep } = links;
  if (op === "ws.links.waiting") {
    const skip = Array.isArray(fields.skip) ? fields.skip.filter((key) => typeof key === "string") : [];
    if (fields.since !== undefined) numbersIn(fields, "since");
    return {
      served: true,
      ...sweep.waiting({
        skip,
        since: fields.since ?? null,
        of: fields.of === undefined ? null : pathsIn(fields.of),
        ...(fields.withRows === false ? { withRows: false } : {}),
        ...(fields.lineage === undefined ? {} : { lineage: pathsIn(fields.lineage) }),
      }),
    };
  }
  if (op === "ws.links.live") {
    numbersIn(fields, "at");
    const paths = pathsIn(fields.paths);
    const to = fields.to === undefined ? undefined : pathsIn(fields.to);
    return { served: true, ...sweep.live({ at: fields.at, paths, ...(to !== undefined && to.length === paths.length ? { to } : {}) }) };
  }
  if (op === "ws.links.expire") {
    links.expire();
    return { served: true };
  }
  numbersIn(fields, "base", "losses");
  if (op === "ws.links.settle") {
    if (!Array.isArray(fields.notes)) throw new WorkspaceRowRefused("not a list of notes");
    const notes = fields.notes.map(checkNote);
    return { served: true, ...store.transact(() => sweep.settle({ notes, base: fields.base, losses: fields.losses })) };
  }
  checkNote(fields);
  numbersIn(fields, "tip");
  if (typeof fields.text !== "string") throw new WorkspaceRowRefused("a save needs its text");
  return { served: true, ...(await serveLinkSave(store, { ...fields, targets: pathsIn(fields.targets) })) };
}
