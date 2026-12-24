/**
 * The rules a note or folder is read by once it is back from the trash (`treeWrites.js` `restore`;
 * `docs/decisions/storage-and-credentials/object-row-writes.md`, "What comes back from the trash keeps its access").
 *
 * Its access records go with its row, so where the object renders its own rules they are rendered again. Where it does
 * not, the rules held are kept, each one naming it in the trash is added at the name it came back to, and a row with
 * an access record no rule tells is private until the next push.
 *
 * A row that would then be read by more people than before it was trashed takes a private setting of its own, which goes
 * to the control plane too (`pinRestored`).
 */

import { effectiveVisibility, narrowerVisibility, PrivacyOverrides } from "../privacy/engine.js";
import { judgingSet, keepRules } from "./accessWrite.js";
import { parsedRules } from "./parsedRules.js";
import { ownNamesOnly } from "./trashOwnName.js";

const AUDIENCES = ["member", "guest"];

/** What `judgingSet` answers, or null where the rules held are newer (a push in several calls sends its set last). */
export function currentSet(ctx) {
  const set = judgingSet(ctx);
  return set !== null && set.version < (ctx.rows.rules("member")?.accessVersion ?? 0) ? null : set;
}

/** `rows`: the rows at the names they now have; `set`: what `currentSet` answers. Returns whether any rules were kept. Inside the restore's transaction. */
export function keepRulesOfRestored(ctx, { from, to, rows }, set) {
  if (set !== null) {
    keepRules(ctx, set.version);
    return true;
  }
  const records = new Set((ctx.access?.set()?.rows ?? []).map((row) => `${row.kind}:${row.token}`));
  const own = rows.filter((row) => records.has(`${row.kind}:${row.noteId ?? row.id}`));
  let kept = false;
  for (const audience of AUDIENCES) {
    const sent = ctx.rows.rules(audience);
    if (sent === null) continue;
    // What another row left at its name is not its own; what it is named by in the trash is carried over below.
    const held = ownRulesOf(ctx, sent, to, audience);
    const back = (list, field, kind) => {
      const out = new Map(list.map((entry) => [entry[field], entry.visibility]));
      for (const entry of list) {
        if (entry[field] !== from && !entry[field].startsWith(`${from}/`)) continue;
        const path = `${to}${entry[field].slice(from.length)}`;
        out.set(path, narrowerVisibility(out.get(path), entry.visibility));
      }
      for (const row of own) if (row.kind === kind && !out.has(row.path)) out.set(row.path, "private");
      return out.size === list.length && list.every((entry) => out.get(entry[field]) === entry.visibility) ? list : [...out].map(([path, visibility]) => ({ [field]: path, visibility }));
    };
    const folders = back(held.folders, "prefix", "folder");
    const notes = back(held.notes, "path", "file");
    if (folders === sent.folders && notes === sent.notes) continue;
    ctx.rows.putRules({ ...held, folders, notes }, audience);
    kept = true;
  }
  return kept;
}

/** The rules `sent` with those at `to` and below it only as far as they speak for the rows now there. */
function ownRulesOf(ctx, sent, to, audience) {
  const live = parsedRules(sent);
  const own = ownNamesOnly(ctx.sql, live, to, (path) => path, audience);
  if (own === live) return sent;
  return { ...sent, folders: own.rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })), notes: [...own.overrides].map(([path, visibility]) => ({ path, visibility })) };
}

/** What the member rules held say of `path`. */
function readNow(ctx, path) {
  const held = ctx.rows.rules("member");
  const overrides = new PrivacyOverrides();
  for (const note of held?.notes ?? []) overrides.set(note.path, note.visibility);
  return effectiveVisibility(path, (held?.folders ?? []).map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides);
}

/**
 * The restored row at `path` made private on its own row where the folder it was read by is gone (`lost`), or where the
 * rules now held show it to more people than `as`, the rules it was trashed with. Answers the mirror's change, or null.
 * After `keepRulesOfRestored`, in the same transaction.
 */
export function pinRestored(ctx, { path, as, lost }, set) {
  const now = readNow(ctx, path);
  if (!lost && narrowerVisibility(effectiveVisibility(path, as.rules, as.overrides), now) === now) return null;
  const row = ctx.rows.byPath(path);
  const held = ctx.access?.set() ?? null;
  const token = row.noteId ?? row.id;
  const grantees = held?.rows.find((record) => record.token === token && record.kind === row.kind)?.grantees ?? [];
  const record = { token, kind: row.kind, path, base: "private", grantees };
  const before = set?.version ?? ctx.rows.rules("member")?.accessVersion ?? 0;
  const version = Math.max(ctx.now, before + 1);
  if (set !== null) {
    ctx.access.writeRecord(record, version);
    keepRules(ctx, version);
  } else {
    // Not this object's rules to render: the row is closed in the ones held, and in the set the next push is laid over.
    if (held !== null) ctx.access.amend({ rows: [...held.rows, record], pending: held.pending });
    const [list, field] = row.kind === "folder" ? ["folders", "prefix"] : ["notes", "path"];
    for (const audience of AUDIENCES) {
      const rules = ctx.rows.rules(audience);
      if (rules !== null) ctx.rows.putRules({ ...rules, [list]: [...rules[list].filter((entry) => entry[field] !== path), { [field]: path, visibility: "private" }] }, audience);
    }
  }
  return { op: "narrowBases", record: { rows: [{ rowId: row.id, base: "private" }], baseVersion: before, version }, objectAt: version };
}
