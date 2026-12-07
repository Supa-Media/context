/**
 * A project's pull requests with their state from GitHub, for the side panel
 * (Steve Jobs, 2026-12-06, from the approved mock's "Pull requests · live state"
 * section; staff first, then everyone from 2026-12-07).
 *
 * - **Which pull requests**: the project's `prs:` line. An entry is
 *   `owner/repo#N`, or a bare `N` / `#N` read in the repository the project's
 *   `repo:` line names. A bare number with no `repo:` has no state to read,
 *   and says so rather than guessing a repository.
 * - **The state**, read from GitHub's public API without a key: `merged` once
 *   merged, `closed` closed unmerged, `held` open with a label containing
 *   "hold" (the team's "hold" / "held"), `draft` an open draft, else `open`.
 *   A repository GitHub will not show without a key (a private one), or a
 *   read GitHub refused (its hourly limit), is `unknown`.
 * - **Kept five minutes** per pull request in this tab, so opening project
 *   after project does not read the same one again.
 *
 * Pure except `readPrState`, which fetches; the hook is `usePrStates`.
 */

import { useEffect, useState } from "react";
import type { PropertyValue } from "../../listBlock/model";

export type PrState = "open" | "draft" | "held" | "merged" | "closed" | "unknown";

export interface PrRef {
  /** `owner/name`, or null where the entry gave none and the project names none. */
  readonly repo: string | null;
  readonly number: number;
}

export interface PrInfo extends PrRef {
  readonly state: PrState;
  /** The pull request's title, "" until read or where it could not be. */
  readonly title: string;
}

const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const KEEP_MS = 5 * 60 * 1000;

function words(value: PropertyValue | undefined): string[] {
  if (Array.isArray(value)) return value.map((each) => String(each));
  return typeof value === "string" ? value.split(/[,\s]+/) : [];
}

/** The pull requests a `prs:` line names, each with its repository; repeats dropped. */
export function prRefsOf(properties: Readonly<Record<string, PropertyValue>>): PrRef[] {
  const named = typeof properties.repo === "string" && REPO.test(properties.repo.trim()) ? properties.repo.trim() : null;
  const seen = new Set<string>();
  const refs: PrRef[] = [];
  for (const raw of words(properties.prs)) {
    const word = raw.trim();
    const full = /^([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)#(\d+)$/.exec(word);
    const bare = /^#?(\d+)$/.exec(word);
    const ref = full !== null ? { repo: full[1]!, number: Number(full[2]) } : bare !== null ? { repo: named, number: Number(bare[1]) } : null;
    if (ref === null) continue;
    const key = `${ref.repo ?? ""}#${ref.number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push(ref);
  }
  return refs;
}

/** What GitHub's answer for one pull request says its state is. */
export function stateOf(pull: { state?: string; merged_at?: string | null; draft?: boolean; labels?: readonly { name?: string }[] }): PrState {
  if (typeof pull.merged_at === "string" && pull.merged_at !== "") return "merged";
  if (pull.state === "closed") return "closed";
  if (pull.state !== "open") return "unknown";
  if ((pull.labels ?? []).some((label) => /hold|held/i.test(label.name ?? ""))) return "held";
  return pull.draft === true ? "draft" : "open";
}

const kept = new Map<string, { at: number; info: PrInfo }>();

/** Reads one pull request's state from GitHub; `unknown` with no repository or on any refusal. */
export async function readPrState(ref: PrRef, now: number = Date.now(), fetcher: typeof fetch = fetch): Promise<PrInfo> {
  if (ref.repo === null) return { ...ref, state: "unknown", title: "" };
  const key = `${ref.repo}#${ref.number}`;
  const hit = kept.get(key);
  if (hit !== undefined && now - hit.at < KEEP_MS) return hit.info;
  let info: PrInfo = { ...ref, state: "unknown", title: "" };
  try {
    const answer = await fetcher(`https://api.github.com/repos/${ref.repo}/pulls/${ref.number}`, { headers: { Accept: "application/vnd.github+json" } });
    if (answer.ok) {
      const pull = (await answer.json()) as Parameters<typeof stateOf>[0] & { title?: string };
      info = { ...ref, state: stateOf(pull), title: typeof pull.title === "string" ? pull.title : "" };
    }
  } catch {
    // Offline or refused: unknown, read again next time.
    return info;
  }
  kept.set(key, { at: now, info });
  return info;
}

/** Forgets every kept state (tests). */
export function forgetPrStates(): void {
  kept.clear();
}

/** The refs with their states, read when `on`; each starts unknown and fills in as GitHub answers. */
export function usePrStates(refs: readonly PrRef[], on: boolean): PrInfo[] {
  const key = refs.map((ref) => `${ref.repo ?? ""}#${ref.number}`).join(",");
  const [infos, setInfos] = useState<{ key: string; list: PrInfo[] } | null>(null);
  useEffect(() => {
    if (!on || key === "") return;
    let live = true;
    // Read back from `key`, so a new array naming the same pull requests reads nothing again.
    const wanted = key.split(",").map((each) => {
      const at = each.lastIndexOf("#");
      return { repo: each.slice(0, at) || null, number: Number(each.slice(at + 1)) };
    });
    void Promise.all(wanted.map((ref) => readPrState(ref))).then((list) => {
      if (live) setInfos({ key, list });
    });
    return () => {
      live = false;
    };
  }, [key, on]);
  if (infos !== null && infos.key === key) return infos.list;
  return refs.map((ref) => ({ ...ref, state: "unknown", title: "" }));
}
