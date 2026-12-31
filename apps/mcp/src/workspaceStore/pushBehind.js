/**
 * Bringing a push up to what this object has already done (`docs/decisions/storage-and-credentials/
 * object-row-writes.md`, "Keeping a push in step with the object").
 *
 * The object's own access changes and moves are laid over the access set and rules just kept. Laying them over never
 * adds a grantee to the pushed set: for an add missing from the push, `lay` sets `skipped` and records `leftOut` for
 * row-name resolution only (`rowNames.js`); it can only narrow a role or giver/time. A change made here that would show
 * a row to more people than the push does is left out, and a fresh push is asked for, which has the control plane's own
 * answer. A change answered `stopped` means the control plane declined to copy the object's own change while
 * `files.tree-copy-stopped` is on, not that it denied the grant: access rows live in the workspace object.
 *
 * - The changes laid over are those still queued for the control plane and those it took lately (`mirrorOutbox.js`
 *   `unseen`), by the last word on each row. It is judged by what it does to who sees the row, not by its name: a return
 *   to `inherit` may do either. Those it answered `stopped` to are laid over too, for as long as they are kept
 *   (`refusedAccess.js`).
 * - A person added here and left out is kept beside the set (`accessRows.js` `leftOut`): the names they bring to that row
 *   are answered as brought (`rowNames.js`) until the next push.
 * - Where this object's rendering equals the control plane's, the rules are then rendered here, each row at its path now.
 * - Where it does not, every path takes the narrower of the rules sent and this object's own rendering.
 * - Where rules came without a set this object kept, only the rows it moved or closed are treated so, by every path they
 *   had since the rules were read: one renamed and renamed back stands where the set has it, and may have been elsewhere
 *   then. A row in the trash that those rules do not name is treated so too.
 * - A row the control plane has at another path, and a path two rows share, take the narrowest of what each place says
 *   under every push (`apartRows.js`).
 */

import { narrowerVisibility, SEALED } from "../privacy/engine.js";
import { renderAccess } from "../privacy/rowAccess.js";
import { foldersElsewhere, settledRules } from "./apartRows.js";
import { bareGrantee, keepRules, rulesEtag } from "./accessWrite.js";
import { TRASH_ROOT } from "./treeOps.js";

const RULE_AUDIENCES = ["member", "guest"];
const keyOf = (grantee) => `${grantee.kind}:${grantee.id}`;
/** Who a grant names as its writer: a person's grant only, as `accessWrite.js` `withGranters` keeps it. */
const writerOf = (grantee, by) => (grantee.kind === "user" || grantee.kind === "email" ? (by ?? null) : null);
const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const equalFor = (parity) => RULE_AUDIENCES.every((audience) => parity.audiences?.[audience]?.equal === true);
const narrower = (a, b) => (a === SEALED || b === SEALED ? SEALED : narrowerVisibility(a, b));

/** The nearest folder's visibility over `path` in `folders` (path to visibility), `private` where there is none. */
function folderOver(folders, path) {
  for (let folder = parentOf(path); folder !== ""; folder = parentOf(folder)) if (folders.has(folder)) return folders.get(folder);
  return "private";
}

/** An access set changed only in ways that show a row to nobody new. `skipped` is whether a change was left out. */
function closingSet(held, access) {
  const rows = new Map(held.rows.map((row) => [`${row.kind}:${row.token}`, row]));
  const liveOf = access.liveOf();
  const folderKeys = new Map();
  const place = (row) => {
    if (row.kind === "folder") folderKeys.set(liveOf(row), `folder:${row.token}`);
  };
  for (const row of rows.values()) place(row);
  const ownRule = (row, audience) => {
    const { rules, overrides } = renderAccess([{ ...row, noteId: row.token, base: row.base ?? undefined }], audience);
    return rules[0]?.vis ?? [...overrides.values()][0];
  };
  /** What `row` reads as for each audience, by its own setting or the nearest folder with one. */
  const reads = (row) =>
    RULE_AUDIENCES.map((audience) => {
      const own = ownRule(row, audience);
      if (own !== undefined) return own;
      for (let folder = parentOf(liveOf(row)); folder !== ""; folder = parentOf(folder)) {
        const over = folderKeys.has(folder) ? ownRule(rows.get(folderKeys.get(folder)), audience) : undefined;
        if (over !== undefined) return over;
      }
      return "private";
    });
  const out = { rows, pending: held.pending, granters: held.granters, dated: held.dated, skipped: false, changed: false, leftOut: [] };
  const rowAt = (token, kind, path) => rows.get(`${kind}:${token}`) ?? { token, kind, path, base: null, grantees: [] };
  /** `row` with `base` and `grantees`, or the nearest to it that shows it to nobody `row` does not. */
  const close = (row, { base = row.base, grantees = row.grantees }) => {
    const before = reads(row);
    const fits = (asked) => reads({ ...row, base: asked, grantees }).every((seen, index) => narrower(seen, before[index]) === seen);
    let next = base;
    if (!fits(base)) {
      out.skipped = true;
      const closes = reads({ ...row, base, grantees }).some((seen, index) => seen !== before[index] && narrower(seen, before[index]) === seen);
      next = !closes && fits(row.base) ? row.base : "private";
    }
    if (next === row.base && grantees.length === row.grantees.length && grantees.every((grantee, index) => grantee === row.grantees[index])) return;
    const kept = { ...row, base: next, grantees };
    rows.set(`${row.kind}:${row.token}`, kept);
    place(kept);
    out.changed = true;
  };
  return { state: out, rowAt, close };
}

/**
 * The object's last word on each row in `changes`, oldest first: `rows` (`kind:token` to `{token, kind, path, base?,
 * list}`, `list` each person changed to `{role, by, at}`, `by` who gave it and `at` when, or null), `dropped` people, and `waiting` bases by path. An
 * earlier word it has since taken back says nothing.
 */
function lastWords(changes, pending, rowOf) {
  const rows = new Map();
  const dropped = new Set();
  const waiting = new Map();
  const wordOn = (token, kind, path) => {
    const key = `${kind}:${token}`;
    if (!rows.has(key)) rows.set(key, { token, kind, path, list: new Map() });
    return rows.get(key);
  };
  for (const { op, record } of changes) {
    if (op === "access") {
      const word = wordOn(record.noteId ?? record.rowId, record.kind, record.path);
      if (record.baseChanged) word.base = record.base;
      if (!record.listChanged) continue;
      for (const grantee of record.removed) word.list.set(keyOf(grantee), null);
      for (const grantee of record.added) word.list.set(keyOf(grantee), { role: grantee.role, by: writerOf(grantee, grantee.grantedAt === undefined ? record.actorUserId : grantee.grantedBy), at: grantee.grantedAt });
    } else if (op === "accessPending") {
      waiting.set(record.path, { path: record.path, kind: record.kind, base: record.base, at: record.version });
    } else if (op === "adopt") {
      // The access that waited for this note's path is the note's own from here on (`accessRows.js` `takePending`).
      const entry = waiting.get(record.path) ?? pending.find((held) => held.path === record.path);
      waiting.delete(record.path);
      if (entry?.kind === "file" && entry.base !== null) Object.assign(wordOn(record.noteId, "file", record.path), { base: entry.base, waited: record.path });
    } else if (op === "narrowBases") {
      for (const pin of record.rows) {
        const row = rowOf(pin.rowId);
        if (row === null) continue;
        const word = wordOn(row.token, row.kind, row.path);
        word.base = pin.base;
        // Grantees a hidden carry copied from the folder it inherited from: keep them with the row as the object has it.
        for (const grantee of pin.grantees ?? []) {
          word.list.set(keyOf(grantee), {
            role: grantee.role,
            by: writerOf(grantee, grantee.grantedBy),
            at: grantee.grantedAt,
          });
        }
      }
    } else if (op === "dropGrantee") {
      dropped.add(keyOf(record));
      for (const word of rows.values()) if (word.list.has(keyOf(record))) word.list.set(keyOf(record), null);
    }
  }
  return { rows, dropped, waiting };
}

/** Whether `grant` is held as given by somebody else, or at another time, than this object last `given` it. A change queued before dates were kept says no time. */
const givenOtherwise = (state, grant, given) =>
  (state.granters && writerOf(grant, grant.grantedBy) !== given.by) || (state.dated && given.at !== undefined && grant.grantedAt !== given.at);

/**
 * Lay `words` over the set: never add a grantee; narrow a role or giver/time, and an add missing from the push sets
 * `skipped` and records `leftOut`.
 */
function lay({ state, rowAt, close }, { rows, dropped, waiting }) {
  for (const word of rows.values()) {
    const row = rowAt(word.token, word.kind, word.path);
    const held = new Map(row.grantees.map((grantee) => [keyOf(grantee), grantee]));
    for (const [person, given] of word.list) {
      if (given === null) continue;
      const grant = held.get(person);
      if (grant === undefined || (grant.role !== given.role && grant.role !== "edit")) {
        state.skipped = true;
        const at = person.indexOf(":");
        state.leftOut.push({ token: word.token, kind: person.slice(0, at), id: person.slice(at + 1), role: given.role });
      }
      // The same role given again by somebody else is another grant: whose it is decides who it opens the row to.
      else if (givenOtherwise(state, grant, given)) state.skipped = true;
    }
    const grantees = row.grantees.flatMap((grantee) => {
      const given = word.list.get(keyOf(grantee));
      if (given === null) return [];
      const kept = given?.role === "view" && grantee.role === "edit" ? { ...grantee, role: "view" } : grantee;
      // Kept, and named as given by whoever gave it last here; the fresh push has the control plane's own answer.
      if (given === undefined || !givenOtherwise(state, kept, given)) return [kept];
      const by = state.granters ? given.by : (kept.grantedBy ?? null);
      const at = state.dated && given.at !== undefined ? given.at : kept.grantedAt;
      return [{ ...bareGrantee(kept), ...(by !== null ? { grantedBy: by } : {}), ...(at !== undefined ? { grantedAt: at } : {}) }];
    });
    // A wait the note took with it closes the path no longer; the note's own row does.
    if (word.waited !== undefined && word.base === "private") {
      const left = state.pending.filter((entry) => entry.path !== word.waited);
      if (left.length !== state.pending.length) Object.assign(state, { pending: left, changed: true });
    }
    close(row, { base: "base" in word ? word.base : row.base, grantees });
  }
  for (const row of dropped.size === 0 ? [] : [...state.rows.values()]) {
    const again = rows.get(`${row.kind}:${row.token}`)?.list;
    const grantees = row.grantees.filter((grantee) => !dropped.has(keyOf(grantee)) || (again?.get(keyOf(grantee)) ?? null) !== null);
    if (grantees.length !== row.grantees.length) close(row, { grantees });
  }
  for (const word of waiting.values()) {
    const entry = state.pending.find((held) => held.path === word.path);
    if ((entry?.base ?? null) === word.base) continue;
    if (word.base === "private") Object.assign(state, { pending: [...state.pending.filter((held) => held !== entry), word], changed: true });
    else state.skipped = true;
  }
}

/**
 * Every path `sent` or `own` names, at the narrower of what the two say of it. A row that `moved` has the rule sent
 * for it at its path now too, as has one at a path two rows have (`shared`, `kind:path`). With `only`, the other paths
 * are left as sent.
 */
function narrowerOf(sent, own, moved, only = null, shared = new Set()) {
  const byPath = (rules) => ({ folder: new Map(rules.folders.map((entry) => [entry.prefix, entry.visibility])), file: new Map(rules.notes.map((entry) => [entry.path, entry.visibility])) });
  const theirs = byPath(sent);
  const ours = byPath(own);
  const named = moved.map((row) => [row, theirs[row.kind].get(row.sent)]);
  const sentAt = { folder: new Set(theirs.folder.keys()), file: new Set(theirs.file.keys()) };
  for (const [row, visibility] of named) {
    if (visibility === undefined || (sentAt[row.kind].has(row.live) && !shared.has(`${row.kind}:${row.live}`))) continue;
    // A row that had several paths may be named at more than one of them.
    const other = theirs[row.kind].get(row.live);
    theirs[row.kind].set(row.live, other === undefined ? visibility : narrower(other, visibility));
  }
  const saysOf = (rules, kind, path) => rules[kind].get(path) ?? folderOver(rules.folder, path);
  const list = (kind, field) => {
    const paths = new Set([...theirs[kind].keys(), ...ours[kind].keys()]);
    return [...paths].sort().flatMap((path) => {
      if (only !== null && !only.has(`${kind}:${path}`)) return theirs[kind].has(path) ? [{ [field]: path, visibility: theirs[kind].get(path) }] : [];
      return [{ [field]: path, visibility: narrower(saysOf(theirs, kind, path), saysOf(ours, kind, path)) }];
    });
  };
  return { ...sent, folders: list("folder", "prefix"), notes: list("file", "path") };
}

function keepNarrower(store, moved, only, now, { apart, shared }) {
  let etag = null;
  const sharedKeys = new Set(shared.map((row) => `${row.kind}:${row.path}`));
  for (const audience of RULE_AUDIENCES) {
    const sent = store.rows.rules(audience);
    if (sent === null) continue;
    const settled = apart.length === 0 && shared.length === 0 ? sent : settledRules(sent, { apart, shared, narrower });
    const rules = narrowerOf(settled, store.access.render(audience, undefined, now), moved, only, sharedKeys);
    // One etag for both, the member rules' own (`accessWrite.js` `keepRules`).
    etag ??= rulesEtag(rules, sent.accessVersion);
    store.rows.putRules({ ...rules, etag }, audience);
  }
}

const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);

/** The other paths each row with an access setting had since `moves` (oldest first) began: `[{kind, sent, live}]`, as `moved` answers. */
function movedSince(store, held, moves) {
  if (moves.length === 0) return [];
  const liveOf = store.access.liveOf();
  return held.rows.flatMap((row) => {
    const live = liveOf(row);
    const had = new Set();
    let path = live;
    for (let index = moves.length - 1; index >= 0; index -= 1) {
      const { from, to } = moves[index];
      if (under(path, to)) had.add((path = `${from}${path.slice(to.length)}`));
    }
    had.delete(live);
    return [...had].map((sent) => ({ kind: row.kind, sent, live }));
  });
}

/** The paths `path` had before each of `moves` (oldest first), the latest first. */
function pathsBefore(path, moves) {
  const had = new Set();
  let at = path;
  for (const { from, to } of [...moves].reverse()) if (under(at, to)) had.add((at = `${from}${at.slice(to.length)}`));
  had.delete(path);
  return [...had];
}

/**
 * What stands in more than one place under a push read at `readAt` (`apartRows.js`). `alone`: its rules came without a
 * set, so the rows left to this object count too, and so does a shared path that only those rules name.
 */
function standingUnder(store, held, readAt, alone) {
  const { shared } = store.access.standing(held.rows);
  const taken = store.mirror?.unseenMoves?.(readAt, { queue: false }) ?? [];
  const apart = store.access.apart.held().filter((row) => alone || !row.stopped).map((row) => ({ ...row, theres: [row.there, ...pathsBefore(row.there, taken)] }));
  if (!alone) return { apart, shared };
  const sent = store.rows.rules("member");
  const keys = new Set(shared.map((row) => `${row.kind}:${row.path}`));
  const named = [...(sent?.folders ?? []).map((entry) => entry.prefix), ...(sent?.notes ?? []).map((entry) => entry.path)];
  return { apart, shared: [...shared, ...store.access.twoAt(named).filter((row) => !keys.has(`${row.kind}:${row.path}`))] };
}

/** The paths of the rows this object moved or closed, for rules whose own set was refused: `kind:path`. */
function pathsHeld(store, held, moved, unseen) {
  const sent = store.rows.rules("member");
  const names = { folder: new Set((sent?.folders ?? []).map((entry) => entry.prefix)), file: new Set((sent?.notes ?? []).map((entry) => entry.path)) };
  const only = new Set();
  for (const row of moved) {
    // Named where it stands now, and no longer where it stood: these rules already have the move.
    if (names[row.kind].has(row.live) && !names[row.kind].has(row.sent)) continue;
    only.add(`${row.kind}:${row.live}`).add(`${row.kind}:${row.sent}`);
  }
  const liveOf = store.access.liveOf();
  // Read by these rules at the name it was trashed from, which they need not name.
  for (const row of held.rows) if (under(liveOf(row), TRASH_ROOT) && !names[row.kind].has(liveOf(row))) only.add(`${row.kind}:${liveOf(row)}`);
  const add = (row) => only.add(`${row.kind}:${liveOf(row)}`);
  for (const { op, record } of unseen) {
    if (op === "access") add({ token: record.noteId ?? record.rowId, kind: record.kind, path: record.path });
    else if (op === "accessPending") only.add(`${record.kind}:${record.path}`);
    else if (op === "adopt") add({ token: record.noteId, kind: "file", path: record.path });
    else if (op === "narrowBases") for (const row of record.rows.map((pin) => store.access.rowOf(pin.rowId))) if (row !== null) only.add(`${row.kind}:${row.path}`);
  }
  return only;
}

/**
 * Lay this object's own changes over a push just kept. `parity`: how this object's rendering of the set as sent
 * compares with the rules sent, or null where only the rules were kept (no set came with them, or it was refused). `readAt`: when the
 * control plane read them. Returns whether a fresh push is wanted. Inside the push's transaction.
 */
export function catchUpPush(store, parity, readAt, now) {
  const held = store.access.set();
  if (held === null) return false;
  // Only a push whose set was just kept: `held` is that set as sent.
  if (parity !== null) store.mirror?.settleStopped?.(held, readAt);
  const moved = store.access.moved();
  const unseen = store.mirror?.unseen?.(readAt) ?? [];
  if (parity === null) {
    // The set held has these changes already. No push is asked for: the set is still to come, or would be refused again.
    const since = [...moved, ...movedSince(store, held, store.mirror?.unseenMoves?.(readAt) ?? [])];
    const standing = standingUnder(store, held, readAt, true);
    const only = pathsHeld(store, held, since, unseen);
    for (const { kind, path } of standing.shared) only.add(`${kind}:${path}`);
    for (const { kind, live } of standing.apart) only.add(`${kind}:${live}`);
    for (const { path } of foldersElsewhere(held.rows, standing.apart, store.access.liveOf())) only.add(`folder:${path}`);
    if (only.size > 0) keepNarrower(store, since, only, now, standing);
    return false;
  }
  const standing = standingUnder(store, held, readAt, false);
  const behind = moved.length > 0 || unseen.length > 0;
  if (!behind && standing.apart.length === 0 && standing.shared.length === 0) return false;
  const laid = (changes) => {
    const set = closingSet(held, store.access);
    lay(set, lastWords(changes, held.pending, store.access.rowOf));
    return set.state;
  };
  const whole = laid(unseen);
  const { rows, pending, changed, leftOut } = whole;
  // A fresh push is asked for only on account of what it would have: none has a kept change.
  const coming = store.mirror?.unseen?.(readAt, { coming: true }) ?? [];
  const wanted = coming.length === unseen.length ? whole : laid(coming);
  store.access.setLeftOut(leftOut);
  if (changed) store.access.amend({ rows: [...rows.values()], pending });
  if (equalFor(parity)) {
    keepRules({ access: store.access, rows: store.rows, now }, held.version);
    return wanted.changed || wanted.skipped;
  }
  keepNarrower(store, moved, null, now, standing);
  return moved.length > 0 || coming.length > 0;
}
