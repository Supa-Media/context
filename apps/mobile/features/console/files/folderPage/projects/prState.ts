/**
 * A project's pull requests with their state from GitHub, for the side panel
 * behind `projects.pr-state` (Steve Jobs, 2026-12-06, from the approved mock's
 * "Pull requests · live state" section).
 *
 * - **Which pull requests**: the project's `prs:` line. An entry is
 *   `owner/repo#N`, or a bare `N` / `#N` read in the repository the project's
 *   `repo:` line names. A bare number with no `repo:` has no state to read,
 *   and says so rather than guessing a repository. `name#N` (Hermes's short
 *   form, "context#371") is read in the `repo:` line's repository when its
 *   name matches, else it too has none.
 * - **What the note already says**: each entry's words after it, in
 *   brackets ("context#371 (status circles, merged 10:01 AM ET, live 10:07 AM
 *   ET)") or bare, as `projects/about.md` documents the line ("context#371
 *   merged 10:01 AM ET; tex#621 live"). The words that are not a state are the entry's written title
 *   (its first letter raised); the
 *   last state word ("live" or "prod", "staging", "merged", "held", "draft",
 *   "open", "closed") is its written mark. Where GitHub will not answer (a
 *   private repository, the hourly limit, no repository), the panel falls back
 *   to them (Steve Jobs, 2026-12-07); the note's title always leads, and its
 *   mark leads where it says more than GitHub (`withWritten`).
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

export type PrState = "open" | "draft" | "held" | "merged" | "staging" | "live" | "closed" | "unknown";

export interface PrRef {
  /** `owner/name`, or null where the entry gave none and the project names none. */
  readonly repo: string | null;
  readonly number: number;
}

/** What the `prs:` line itself says about one pull request: its bracketed words. */
export interface PrWritten extends PrRef {
  /** The words that are not a state ("status circles"), "" for none. */
  readonly written: string;
  /** The words were written once for several pull requests ("tex#593/#598 (addressee facts)"), so they name none of them alone. */
  readonly shared?: boolean;
  /** The last state the words name ("live 10:07 AM ET" is `live`), null for none. */
  readonly mark: PrState | null;
}

export interface PrInfo extends PrRef {
  readonly state: PrState;
  /** The pull request's title, "" until read or where it could not be. */
  readonly title: string;
}

const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const KEEP_MS = 5 * 60 * 1000;

/** One piece of a `prs:` line: a word, or a bracket's inside; `cut` says a comma or semicolon came before it. */
interface Piece {
  readonly text: string;
  readonly bracket: boolean;
  readonly cut: "," | ";" | null;
}

/** A `prs:` line in pieces: a list's items each end at a semicolon; a line splits at commas, semicolons and spaces outside brackets. */
function piecesOf(value: PropertyValue | undefined): Piece[] {
  const lines = Array.isArray(value) ? value.map((each) => String(each)) : typeof value === "string" ? [value] : [];
  const out: Piece[] = [];
  for (const line of lines) {
    let depth = 0;
    let word = "";
    let cut: "," | ";" | null = ";";
    const flush = (bracket: boolean) => {
      const kept = word.trim();
      word = "";
      if (kept === "") return;
      out.push({ text: bracket ? kept.replace(/^\(|\)$/g, "") : kept, bracket, cut });
      cut = null;
    };
    for (const char of line) {
      if (char === "(" && depth === 0) flush(false);
      if (char === "(") depth += 1;
      if (depth === 0 && /[,;\s]/.test(char)) {
        flush(false);
        if (char === ";") cut = ";";
        else if (char === "," && cut !== ";") cut = ",";
        continue;
      }
      word += char;
      if (char === ")" && depth > 0) {
        depth -= 1;
        if (depth === 0) flush(true);
      }
    }
    flush(depth > 0);
  }
  return out;
}

const MARKS: readonly [RegExp, PrState][] = [
  [/^(in\s+)?(live|prod|production)\b/i, "live"],
  [/^staging\b/i, "staging"],
  [/^merged\b/i, "merged"],
  [/^(held|hold|on hold)\b/i, "held"],
  [/^draft\b/i, "draft"],
  [/^open(ed)?\b/i, "open"],
  [/^closed\b/i, "closed"],
];

/**
 * Words in an entry that are bookkeeping, never a title (Dev2, 2026-12-07: the panel said "Run 47660175113"):
 * a workflow run ("run 47660175113", "Deploy run 4766…"), a clock time ("5:40 AM ET"), a commit ("sha 1a971ac", "1a971ac").
 */
const NOT_A_TITLE: readonly RegExp[] = [
  /^(deploy(\s+to\s+production)?\s+)?run\s+#?\d+$/i,
  /^(at\s+)?\d{1,2}(:\d{2})?\s*(am|pm)(\s+et)?$/i,
  /^((sha|commit)\s+)?[0-9a-f]{7,40}$/i,
];

/** Splits an entry's words, in their comma-cut parts, into its written title and its last state. */
function writtenOf(parts: readonly string[]): { written: string; mark: PrState | null } {
  let mark: PrState | null = null;
  const kept: string[] = [];
  for (const part of parts.map((each) => each.trim()).filter((each) => each !== "")) {
    const hit = MARKS.find(([test]) => test.test(part));
    if (hit !== undefined) mark = hit[1];
    else if (!NOT_A_TITLE.some((test) => test.test(part))) kept.push(part);
  }
  const written = kept.join(", ");
  // A title reads as one: Hermes writes "status circles", the panel says "Status circles".
  return { written: written.charAt(0).toUpperCase() + written.slice(1), mark };
}

/**
 * The repositories a `repos:` line names ("Supa-Media/context, Supa-Media/tex"), as `owner/name`: written on the
 * Projects folder's own note, they give the team's short form ("context#371", "tex#547") its repository, so each
 * pull request can be read and opened on GitHub (Dev2, 2026-12-07: "click on the PRs and go to it in github").
 */
export function reposOf(properties: Readonly<Record<string, PropertyValue>> | null | undefined): string[] {
  const value = properties?.repos;
  const words = Array.isArray(value) ? value.map(String) : typeof value === "string" ? [value] : [];
  return [...new Set(words.flatMap((each) => each.split(/[\s,;]+/)).map((each) => each.trim()).filter((each) => REPO.test(each)))];
}

/** Where a pull request opens on GitHub; null where its repository is not known, so nothing guesses one. */
export function prUrl(ref: PrRef): string | null {
  return ref.repo === null ? null : `https://github.com/${ref.repo}/pull/${ref.number}`;
}

/**
 * The pull requests a `prs:` line names, each with its repository and what the line says of it; repeats dropped.
 * A short `name#N` is read in the project's `repo:` line where its name matches, else in the folder's `repos:` line (`reposOf`).
 */
export function prRefsOf(properties: Readonly<Record<string, PropertyValue>>, repos: readonly string[] = []): PrWritten[] {
  const named = typeof properties.repo === "string" && REPO.test(properties.repo.trim()) ? properties.repo.trim() : null;
  const known = named === null ? repos : [named, ...repos];
  const byName = (name: string): string | null => known.find((each) => each.split("/")[1]!.toLowerCase() === name.toLowerCase()) ?? null;
  const seen = new Set<string>();
  const refs: PrWritten[] = [];
  const refOf = (word: string, alone: boolean): PrRef | null => {
    const link = /^https?:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/pull\/(\d+)\/?$/.exec(word);
    const full = /^([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)#(\d+)$/.exec(word);
    const short = /^([A-Za-z0-9._-]+)#(\d+)$/.exec(word);
    const bare = /^#?(\d+)$/.exec(word);
    if (link !== null) return { repo: link[1]!, number: Number(link[2]) };
    if (full !== null) return { repo: full[1]!, number: Number(full[2]) };
    if (short !== null) return { repo: byName(short[1]!), number: Number(short[2]) };
    // A bare number is a pull request only where an entry starts ("#1, #2"), never inside the words ("live after 2 runs").
    return bare !== null && alone ? { repo: named, number: Number(bare[1]) } : null;
  };
  /** Several at once in the team's shorthand, "context#378/#380/#382": each in the first one's repository. */
  const refsOf = (word: string, alone: boolean): PrRef[] => {
    const many = /^((?:[A-Za-z0-9-]+\/)?[A-Za-z0-9._-]+)?#(\d+)((?:\/#?\d+)+)$/.exec(word);
    if (many === null) {
      const one = refOf(word, alone);
      return one === null ? [] : [one];
    }
    const first = refOf(`${many[1] ?? ""}#${many[2]}`, true);
    if (first === null) return [];
    const rest = many[3]!.split("/").filter((each) => each !== "").map((each) => ({ repo: first.repo, number: Number(each.replace("#", "")) }));
    return [first, ...rest];
  };
  // Each pull request takes the words after it, bracketed or not ("context#371 merged 10:01 AM ET"), up to the next one or a semicolon; several written at once share them.
  const entries: { refs: PrRef[]; parts: string[] }[] = [];
  let open = null as { refs: PrRef[]; parts: string[] } | null;
  for (const piece of piecesOf(properties.prs)) {
    const found: PrRef[] = piece.bracket ? [] : refsOf(piece.text, open === null || piece.cut !== null);
    if (found.length > 0) {
      open = { refs: found, parts: [] };
      entries.push(open);
      continue;
    }
    if (piece.cut === ";") open = null;
    if (open === null) continue;
    if (piece.bracket) open.parts.push(...piece.text.split(","));
    else if (piece.cut === "," || open.parts.length === 0) open.parts.push(piece.text);
    else open.parts[open.parts.length - 1] = `${open.parts[open.parts.length - 1]} ${piece.text}`;
  }
  for (const { refs: some, parts } of entries) {
    const written = writtenOf(parts);
    for (const ref of some) {
      const key = `${ref.repo ?? ""}#${ref.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push({ ...ref, ...written, ...(some.length > 1 && written.written !== "" ? { shared: true } : {}) });
    }
  }
  return refs;
}

/**
 * What the panel shows for one pull request, so it does not change once GitHub
 * answers (Mock Verifier on #419, 2026-12-07): the note's title where it wrote
 * one for this pull request alone, else GitHub's (words written once for
 * several, "tex#593/#598 (addressee facts)", give way to each one's own title
 * where GitHub has it: Dev2, 2026-12-07); and the note's mark where GitHub has nothing more
 * telling. "live" and "staging" say more than GitHub's "merged" or "open",
 * and "held" more than "open" or "draft"; a closed or merged pull request the
 * note still calls held is GitHub's to say.
 */
export function withWritten(read: PrInfo, ref: PrWritten): PrInfo {
  const mark = ref.mark;
  const markWins =
    mark !== null &&
    (read.state === "unknown" ||
      ((mark === "live" || mark === "staging") && (read.state === "merged" || read.state === "open")) ||
      (mark === "held" && (read.state === "open" || read.state === "draft")));
  return {
    repo: read.repo,
    number: read.number,
    state: markWins ? mark : read.state,
    title: ref.written !== "" && (ref.shared !== true || read.title === "") ? ref.written : read.title,
  };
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

/** The refs with their states, read when `on`; each starts with what the note says and fills in as GitHub answers. */
export function usePrStates(refs: readonly PrWritten[], on: boolean): PrInfo[] {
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
  const read = infos !== null && infos.key === key ? infos.list : refs.map((ref): PrInfo => ({ repo: ref.repo, number: ref.number, state: "unknown", title: "" }));
  return read.map((each, index) => withWritten(each, refs[index]!));
}
