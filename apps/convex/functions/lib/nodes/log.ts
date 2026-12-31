/**
 * The tree's change log (`nodeLog`): what the note facts catch up from (`facts.ts`). Appends are made by
 * `convexTable.ts` as `observe.ts` changes a row. The apps' own feed read it too until 2026-12-31; they hear of a change
 * from the workspace's object now (SUPA-93).
 */

import { treeAudiences } from "../treeAudiences";
import type { PrivacyRule, Visibility } from "../privacy";
import { loadPrivacyState } from "../fileOps/privacyState";
import type { FileStore } from "../fileOps/store";
import { mirrorFile } from "./privacyMirror";
import type { PrivacyMirror } from "./table";

/** How long a log row is kept. */
export const NODE_LOG_RETAIN_MS = 30 * 24 * 60 * 60_000;

/** Expired rows one append removes as it passes. */
export const NODE_LOG_PRUNE = 25;

/** `seq` ticks this many times per millisecond of the clock. */
const PER_MS = 1_000;

/** The `seq` after `last`: never below the clock, always above the last row. */
export function nextSeq(last: number | undefined, now: number): number {
  return Math.max((last ?? 0) + 1, Math.floor(now) * PER_MS);
}

/** The `seq` a mutation that starts at `now` can no longer write below. */
export function seqAt(now: number): number {
  return Math.floor(now) * PER_MS;
}

/** Rows below this `seq` may be pruned. */
export function expiredBefore(now: number): number {
  return seqAt(now - NODE_LOG_RETAIN_MS);
}

/** The rules as every privacy decision reads them. */
export interface Rules {
  rules: readonly PrivacyRule[];
  overrides: ReadonlyMap<string, Visibility>;
}

/**
 * The rules a mirror holds, read the way every listing reads them: rendered
 * to `privacy.md` and parsed back by the one reader every privacy decision
 * uses, so the log never judges by a second parse of its own.
 */
export async function mirrorRules(mirror: PrivacyMirror | null): Promise<Rules> {
  const state = await loadPrivacyState({ get: async () => mirrorFile(mirror) } as unknown as FileStore);
  return { rules: state.rules, overrides: state.overrides };
}

/** The audiences that can see `path` now: what a row that leaves records. */
export function audiencesNow(path: string, rules: Rules): string[] {
  return treeAudiences([path], rules.rules, rules.overrides);
}

