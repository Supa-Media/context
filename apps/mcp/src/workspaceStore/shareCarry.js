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
 */

import { isPlumbing } from "../privacy/engine.js";
import { WorkspaceRowRefused } from "./rows.js";
import { shareLinkToken, shareTokenHash } from "./shareTokens.js";
import { checkShareLink, entryIdOf, entryRowOf, isLiveLink } from "./shareLinks.js";

const MAX_CARRIED = 5_000;

/** Whether this object holds its links now, having brought them if it had not. */
export async function bringShareLinks(store, now) {
  if (store.shareLinks.carried()) return true;
  // While its notes are away or moving, what lands here may not be what comes back.
  if (typeof store.takeShareLinks !== "function" || store.hosting?.closed()) return false;
  // One ask at a time, whoever asked: everybody else waits for it.
  store.shareLinks.bringing ??= carry(store, now).finally(() => { store.shareLinks.bringing = null; });
  await store.shareLinks.bringing;
  return store.shareLinks.carried();
}

async function carry(store, now) {
  const { shareLinks } = store;
  const workspaceId = store.rows.workspaceId();
  const newId = async () => {
    const shareId = crypto.randomUUID();
    return { shareId, tokenHash: await shareTokenHash(await shareLinkToken(store.shareKey, workspaceId, shareId)) };
  };
  // Before they are asked for, which ends them there: with no key to make tokens with, none could be kept here.
  await newId();
  const given = await store.takeShareLinks(workspaceId);
  if (!Array.isArray(given) || given.length > MAX_CARRIED) throw new WorkspaceRowRefused("a carry is every live link");
  const sent = [];
  for (const link of given) {
    const row = { ...link, ...(await newId()) };
    // One row no link could be is counted and not kept: it must not stop the others from opening.
    try {
      sent.push(checkShareLink(row));
    } catch (error) {
      if (!(error instanceof WorkspaceRowRefused)) throw error;
    }
  }
  const rows = carriable(store.rows, sent, now);
  for (const row of rows) if (row.legacyHash !== null) await store.indexShare(row.legacyHash, workspaceId);
  // All of them or none: a half-kept carry would be taken for the whole.
  store.transact(() => {
    for (const row of rows) shareLinks.put(row);
    shareLinks.markCarried(now);
  });
  const named = rows.filter((row) => row.audience === "named");
  store.log("share_links_carried", {
    count: rows.length,
    refused: given.length - sent.length,
    lost: rows.filter((row) => entryRowOf(store.rows, row) === null).length,
    named: named.length,
    nobody: named.filter((row) => row.person === null).length,
  });
}

/**
 * The rows as they are kept. The control plane can hold what this table cannot: a link past its end, two live links
 * with one short name (the first sent keeps it), and a link that never learned its note's id, which is found at the
 * path the sender followed the note to. Only the team's links never said whether they were a folder's. A link that
 * names nothing here is still kept, for its owner to see and end, and opens nothing (`lost`).
 */
function carriable(tree, sent, now) {
  const names = new Set();
  return sent.filter((row) => isLiveLink(row, now)).map((row) => {
    const slug = row.slug === null || names.has(row.slug) ? null : row.slug;
    if (slug !== null) names.add(slug);
    const at = row.entryId === null && !isPlumbing(row.entryPath) ? tree.byPath(row.entryPath) : null;
    const entryKind = at?.kind === "folder" ? "folder" : "note";
    return { ...row, slug, ...(at === null || (entryKind !== row.entryKind && row.audience !== "members") ? {} : { entryId: entryIdOf(at), entryKind }) };
  });
}
