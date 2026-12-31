/**
 * The trash's clock and rules (decided by the owner, 2026-10-17: "30 days, Trash page first"; `notes-by-id.md`,
 * "Emptying the trash").
 *
 * A trash is a row move into `.context/trash/<stamp>/<path>`. Each trash takes a stamp folder of its own (a second in
 * the same millisecond takes `<stamp>-2`), so one stamp folder is one thing a person moved to the trash, and the stamp
 * is when. It is erased for good `TRASH_KEEP_DAYS` after that, rows and bytes together, by the workspace object
 * (`./objectErase.ts`) and the bucket half (`./erase.ts`).
 */

import { TRASH_ROOT } from "../fileOps/store";
import { PrivacyOverrides, SEALED, type PrivacyRule } from "../privacy";
import type { Rules } from "../nodes/log";

export const TRASH_KEEP_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
export const TRASH_KEEP_MS = TRASH_KEEP_DAYS * DAY;

/** `2026-10-17T04-06-24-327Z`, or with a `-2` ... suffix: what `timestampSlug` writes, and when. */
const STAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-\d+)?$/;

export function stampTimeOf(name: string): number | null {
  const match = STAMP.exec(name);
  if (match === null) return null;
  const [, y, mo, d, h, mi, s, ms] = match.map(Number);
  const at = Date.UTC(y, mo - 1, d, h, mi, s, ms);
  return Number.isFinite(at) ? at : null;
}

/** When a trash made at `at` is erased for good. */
export function eraseAtOf(at: number): number {
  return at + TRASH_KEEP_MS;
}

/** `.context/trash/<stamp>` for a trash key anywhere under it, or null for any other path. */
export function stampFolderOf(path: string): string | null {
  if (!path.startsWith(`${TRASH_ROOT}/`)) return null;
  const stamp = path.slice(TRASH_ROOT.length + 1).split("/")[0];
  return stamp === "" ? null : `${TRASH_ROOT}/${stamp}`;
}

/**
 * The rules for what a stamp folder holds, each at its own name.
 *
 * A note's or folder's own setting is on its row, and a row trash takes the row (setting and all) to
 * `.context/trash/<stamp>/<path>`. So each rule under the stamp folder is read back at the name it was trashed from,
 * and those are the only rules the trash is judged by. A trashed row with no setting of its own, nor one on a folder
 * trashed with it, is its owner's only. A sealed chat home stays sealed (`lib/nodes/sealedChats.ts`), from an owner too.
 *
 * The Trash page, a trashed note's place and text, and Restore all judge by this one answer. A restore puts a private
 * setting on such a row as it comes back (`lib/nodes/trashPin.ts`).
 */
export function rulesAsTrashed(live: Rules, folder: string): Rules {
  const under = `${folder}/`;
  const rules: PrivacyRule[] = [];
  for (const rule of live.rules) {
    if (rule.vis === SEALED) rules.push(rule);
    else if (rule.prefix.startsWith(under)) rules.push({ prefix: rule.prefix.slice(under.length), vis: rule.vis });
  }
  const overrides = new PrivacyOverrides();
  for (const [key, vis] of live.overrides) if (key.startsWith(under)) overrides.set(key.slice(under.length), vis);
  return { rules, overrides };
}
