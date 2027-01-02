/**
 * The share links the control plane kept for this workspace, brought into its object once (`shareLinks.js`).
 *
 * The object asks for them itself, the first time anybody asks it about a link: `store.takeShareLinks(workspaceId)` is
 * the control plane handing them over, oldest first, which ends them there in the same step, so no link is ever
 * anywhere twice. An answer lost on the way is given again.
 *
 * A second carry changes nothing, so a link taken back here never returns. Every older link is findable from its hash
 * alone before this says it is done (`shareIndex.js`); a failure there leaves nothing carried, and the next ask brings
 * them again.
 *
 * **A link made for one person becomes that person on the note's own list**, who may view it, which is how sharing
 * with somebody has worked since 2026-10: one place says who a note is open to. The link itself stays, as the way
 * there (`named`). Nobody is told of it, since nothing about what they can open changed. It is done only where the link
 * would still have opened: its maker is an owner, it has no end, and the control plane knows who it is for.
 */

import { isPlumbing } from "../privacy/engine.js";
import { runWriteOp } from "./serveWrites.js";
import { writeAccess } from "./accessWrite.js";
import { WorkspaceRowRefused } from "./rows.js";
import { shareLinkToken, shareTokenHash } from "./shareTokens.js";
import { checkShareLink, entryIdOf, entryRowOf, isLiveLink } from "./shareLinks.js";

const MAX_CARRIED = 5_000;

/** Whether this object holds its links now, having brought them if it had not. */
export async function bringShareLinks(store, now) {
  if (store.shareLinks.carried()) return true;
  if (typeof store.takeShareLinks !== "function") return false;
  // One ask at a time, whoever asked: everybody else waits for it.
  store.shareLinks.bringing ??= carry(store, now).finally(() => { store.shareLinks.bringing = null; });
  await store.shareLinks.bringing;
  return store.shareLinks.carried();
}

async function carry(store, now) {
  const { shareLinks } = store;
  const workspaceId = store.rows.workspaceId();
  const given = await store.takeShareLinks(workspaceId);
  if (!Array.isArray(given) || given.length > MAX_CARRIED) throw new WorkspaceRowRefused("a carry is every live link");
  const sent = [];
  for (const { person = null, ...link } of given) {
    const shareId = crypto.randomUUID();
    const row = { ...link, shareId, tokenHash: await shareTokenHash(await shareLinkToken(store.shareKey, workspaceId, shareId)) };
    // One row no link could be is left where it was and counted: it must not keep the others from opening.
    try {
      sent.push({ person, row: checkShareLink(row) });
    } catch (error) {
      if (!(error instanceof WorkspaceRowRefused)) throw error;
    }
  }
  const rows = carriable(store.rows, sent, now);
  for (const { row } of rows) if (row.legacyHash !== null) await store.indexShare(row.legacyHash, workspaceId);
  // All of them or none: a half-kept carry would be taken for the whole.
  store.transact(() => {
    for (const { row } of rows) shareLinks.put(row);
    shareLinks.markCarried(now);
  });
  const named = rows.filter(({ row }) => row.audience === "named");
  const listed = named.filter((each) => onTheList(store, each, now)).length;
  if (listed > 0) await store.mirrorSoon?.();
  store.log?.("share_links_carried", { count: rows.length, refused: given.length - sent.length, lost: rows.filter(({ row }) => entryRowOf(store.rows, row) === null).length, named: named.length, listed });
}

/**
 * The rows as they are kept. The control plane can hold what this table cannot: a link past its end, two live links
 * with one short name (the first sent keeps it), and a link that never learned its note's id, which is found at the
 * path the sender followed the note to. Only the team's links never said whether they were a folder's. A link that
 * names nothing here is still kept, for its owner to see and end, and opens nothing (`lost`).
 */
function carriable(tree, sent, now) {
  const names = new Set();
  return sent.filter(({ row }) => isLiveLink(row, now)).map(({ person, row }) => {
    const slug = row.slug === null || names.has(row.slug) ? null : row.slug;
    if (slug !== null) names.add(slug);
    const at = row.entryId === null && !isPlumbing(row.entryPath) ? tree.byPath(row.entryPath) : null;
    const entryKind = at?.kind === "folder" ? "folder" : "note";
    return { person, row: { ...row, slug, ...(at === null || (entryKind !== row.entryKind && row.audience !== "members") ? {} : { entryId: entryIdOf(at), entryKind }) } };
  });
}

/** The person a link was made for, on its note's list of people to view it. Whether they are there now. */
function onTheList(store, { person, row }, now) {
  const entry = entryRowOf(store.rows, row);
  if (person === null || entry === null || row.expiresAt !== null || row.entryKind !== "note" || store.members.member(row.sharedBy)?.role !== "owner") return false;
  const record = store.access.judged(now).find((each) => each.noteId === entry.noteId && each.kind === "file");
  // Somebody already on it keeps what they have: this never takes an edit away.
  if (record?.grantees.some((grantee) => grantee.kind === person.kind && grantee.id === person.id)) return true;
  try {
    const answer = runWriteOp(store, writeAccess, { workspaceId: store.rows.workspaceId(), path: entry.path, mode: "add", grantees: [{ ...person, role: "view" }], actor: { role: "owner", userId: row.sharedBy } }, now);
    return answer.answer.ok === true;
  } catch {
    return false;
  }
}
