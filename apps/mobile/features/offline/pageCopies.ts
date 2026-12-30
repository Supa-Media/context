/**
 * The browser's copy of the project, bot and folder pages a person opened (`app.browser-copy`, SUPA-272 option C).
 *
 * One record per opened page, holding what the page was drawn from. A copy is only ever shown read-only until the
 * current page arrives (`folderPage/pageCache.ts`, `useFolderPage.ts`); this file forgets them, and
 * `pageCopiesKept.ts` keeps and finds them. Forgetting is in the first load, so no sign-out or refusal waits for a chunk.
 *
 * Filed by workspace **and clearance**, as every other copy is, so a page read as an owner is never drawn for a
 * session that reads as a member. Bounded by age, count and size. Every operation runs in one queue, and a write
 * checks the session epoch inside it, so a page read before a sign-out is never filed after the clear.
 *
 * The queue and the epoch are one tab's. For the others there is `SESSION`, a mark in the store itself: every clear
 * replaces it before it removes anything — a refusal and an emptied folder too, not only a sign-out — and a save is
 * written only while the mark is the one its page was opened under, checked in the write's own transaction. So no tab
 * saves a page of anything any tab has refused, found emptied, left or signed out, even if its timer was already due.
 *
 * A clear is verified by listing again after its removals, retried, and reported. While a clear is still owed — in
 * this tab or another, now or after a reload — `SESSION` is held at `UNCLEAR` and the owed job is written to the store
 * (`OWED_KEY`), so no copy is shown or added to (`pageCopiesUnclear`, `storeHasOwedClear`); the next read or save tries
 * it again. A browser mirror in `localStorage` lets a fresh tab know synchronously before the store has answered.
 */

import type { KeyValueStore } from "./memory";
import { openPageCopyStore, type PageCopyStore } from "./pageCopyStore";

export const PREFIX = "page.v1:";
/** The browser session's mark: a random word, replaced by every clear, and nothing about whose session it was. */
export const SESSION = "session.v1";
/** Owed clear jobs, serializable so a reload or another tab can retry them. */
export const OWED_KEY = "clear.v1";
/** The session mark held while any clear is still owed: no copy is shown or saved under it. */
const UNCLEAR = "unclear.v1";
/** A quick synchronous view of owed jobs for a browser tab; the store copy is authoritative. */
const MIRROR_KEY = "context.lc.page-copies-owed";

export interface PageCopyKey {
  readonly workspaceId: string;
  readonly scope: string;
  readonly folder: string;
}

type WorkspaceLeaves = (workspaceId: string) => boolean;
type KeyLeaves = (workspaceId: string, folder: string) => boolean;

/** What one owed clear removes, in a form another tab or reload can run again. */
export type ClearSpec =
  | { readonly kind: "all" }
  | { readonly kind: "list"; readonly workspaces: readonly string[] }
  | { readonly kind: "except"; readonly keep: readonly string[] }
  | { readonly kind: "folder"; readonly workspaceId: string; readonly folder: string }
  | { readonly kind: "keys"; readonly keys: readonly string[] };

export interface ClearJob {
  readonly id: string;
  readonly label: string;
  readonly spec: ClearSpec;
}

let queue: Promise<unknown> = Promise.resolve();
/** Every forget asked for, in order: a read or a save asked for before one that covers its page is dropped. */
export const forgets: KeyLeaves[] = [];
export const forgotSince = (asked: number, key: PageCopyKey) => forgets.slice(asked).some((leaves) => leaves(key.workspaceId, key.folder));

export function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

export const nameOf = (key: PageCopyKey) => `${PREFIX}${JSON.stringify([key.workspaceId, key.scope, key.folder])}`;

/** Whether this browser holds any opened-page copy; a read failure rejects so account detection fails closed. */
export async function hasPageCopies(open = openPageCopyStore): Promise<boolean> {
  const store = await open();
  if (store === null) return false;
  return (await store.keys()).some((name) => name.startsWith(PREFIX));
}

/** The workspace and folder in a page's name: null for anything else kept here, both empty where it can't be read. */
function pageOf(name: string): { workspace: string; folder: string } | null {
  if (!name.startsWith(PREFIX)) return null;
  try {
    const parts: unknown = JSON.parse(name.slice(PREFIX.length));
    if (Array.isArray(parts) && typeof parts[0] === "string") return { workspace: parts[0], folder: String(parts[2] ?? "") };
  } catch {
    // Named by nothing this file writes.
  }
  return { workspace: "", folder: "" };
}

let sessionVersion = 0;
/** Changes every time a clear is asked for here, so a page opened after it reads the new session mark. */
export const pageCopySessionVersion = (): number => sessionVersion;
/** The last clear asked for in this tab: a new page session waits for the mark it writes. */
let lastClear: Promise<unknown> = Promise.resolve();

async function strictGet(store: KeyValueStore, key: string): Promise<string | null> {
  return store.getOrThrow !== undefined ? await store.getOrThrow(key) : await store.get(key);
}

/** The browser session now, for `putPageCopy`: `mark` null where nobody has signed out here, all of it null with no store. */
export async function pageCopySession(open = openPageCopyStore): Promise<{ readonly mark: string | null } | null> {
  try {
    // A clear already asked for here rotates the mark first, so a page opened after it sees the new one.
    await lastClear;
    const store = await open();
    if (store === null) return null;
    const mark = await strictGet(store, SESSION);
    // A clear is owed: no page opened now may be saved until it succeeds.
    return mark === UNCLEAR ? null : { mark };
  } catch {
    return null;
  }
}

const newMark = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const newJobId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function browserStorage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

function readMirror(): ClearJob[] {
  const storage = browserStorage();
  if (storage === null) return [];
  try {
    const raw = storage.getItem(MIRROR_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isJob) : [];
  } catch {
    return [];
  }
}

function writeMirror(jobs: readonly ClearJob[]): void {
  const storage = browserStorage();
  if (storage === null) return;
  try {
    if (jobs.length === 0) storage.removeItem(MIRROR_KEY);
    else storage.setItem(MIRROR_KEY, JSON.stringify(jobs));
  } catch {
    // Blocked or full storage: the store's owed marker still holds.
  }
}

function mirrorAdd(job: ClearJob): void {
  const jobs = readMirror();
  if (!jobs.some((each) => each.id === job.id)) writeMirror([...jobs, job]);
}

function mirrorRemove(jobId: string): void {
  const jobs = readMirror();
  const left = jobs.filter((each) => each.id !== jobId);
  if (left.length !== jobs.length) writeMirror(left);
}

/** Sign-out and account switch clear the synchronous owed-clear hint too; a failed clear writes it again. */
export function forgetPageCopyOwedMirror(): void {
  try {
    browserStorage()?.removeItem(MIRROR_KEY);
  } catch {
    // Blocked storage: the store's owed marker still holds.
  }
}

function isSpec(value: unknown): value is ClearSpec {
  if (!value || typeof value !== "object") return false;
  const spec = value as Record<string, unknown>;
  if (spec.kind === "all") return true;
  if (spec.kind === "list" || spec.kind === "except" || spec.kind === "keys") {
    return Array.isArray(spec.kind === "keys" ? spec.keys : spec.kind === "list" ? spec.workspaces : spec.keep);
  }
  if (spec.kind === "folder") return typeof spec.workspaceId === "string" && typeof spec.folder === "string";
  return false;
}

function isJob(value: unknown): value is ClearJob {
  if (!value || typeof value !== "object") return false;
  const job = value as Record<string, unknown>;
  return typeof job.id === "string" && typeof job.label === "string" && isSpec(job.spec);
}

/** Everything a clear leaves unresolved: retried on the next read or save, and blocking both until it succeeds. */
const pendingClears: ClearJob[] = [];
const CLEAR_ATTEMPTS = 3;

/** Whether a clear could not be verified; no copy is shown or added to until one succeeds. */
export const pageCopiesUnclear = (): boolean => pendingClears.length > 0 || readMirror().length > 0;

/** Read the owed clear jobs from the store; a failed read rejects so callers fail closed. */
export async function readOwedJobs(store: KeyValueStore): Promise<ClearJob[]> {
  const raw = await strictGet(store, OWED_KEY);
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [{ id: "corrupt", label: "unreadable page-copy clear record", spec: { kind: "all" } }];
  }
  if (!Array.isArray(parsed) || !parsed.every(isJob)) {
    return [{ id: "corrupt", label: "unreadable page-copy clear record", spec: { kind: "all" } }];
  }
  return parsed;
}

/** Whether `store` holds an owed clear or its sentinel mark. A failed read rejects. */
export async function storeHasOwedClear(store: KeyValueStore): Promise<boolean> {
  if ((await readOwedJobs(store)).length > 0) return true;
  return (await strictGet(store, SESSION)) === UNCLEAR;
}

async function writeOwedJobs(store: KeyValueStore, jobs: readonly ClearJob[]): Promise<void> {
  if (jobs.length === 0) await store.remove(OWED_KEY);
  else await store.set(OWED_KEY, JSON.stringify(jobs));
}

/**
 * Try every clear that is still owed. A failed clear stays owed; a successful one is dropped. Callers use this before
 * showing or adding to a copy, so a recovered store starts working again without another open.
 */
export async function retryPageCopyClears(open = openPageCopyStore): Promise<void> {
  const processed = new Set<string>();
  const runJob = async (job: ClearJob): Promise<void> => {
    processed.add(job.id);
    let left = -1;
    try {
      left = await runClearSpec(job.spec, open);
    } catch {
      left = -1;
    }
    if (left !== 0) return;
    // The copy is gone: stop blocking this tab before the bookkeeping awaits, so the next open or save can go on.
    const at = pendingClears.indexOf(job);
    if (at !== -1) pendingClears.splice(at, 1);
    mirrorRemove(job.id);
    try {
      await dropPersistedJob(job.id, open);
    } catch {
      // The store's owed marker remains; the next retry clears the job again.
    }
  };
  // Jobs already in this tab start before anything else is awaited, so their clear holds its place in the queue.
  for (const job of [...pendingClears]) await runJob(job);
  const known = new Map<string, ClearJob>();
  for (const job of readMirror()) known.set(job.id, job);
  try {
    const store = await open();
    if (store !== null) for (const job of await readOwedJobs(store)) known.set(job.id, job);
  } catch {
    // The store could not be read; memory and the browser mirror still block.
  }
  for (const job of known.values()) if (!pendingClears.some((each) => each.id === job.id)) pendingClears.push(job);
  for (const job of [...pendingClears]) if (!processed.has(job.id)) await runJob(job);
  writeMirror(pendingClears);
}
async function endSession(store: Awaited<ReturnType<typeof openPageCopyStore>>): Promise<void> {
  if (store === null) return;
  try {
    await store.set(SESSION, newMark());
  } catch {
    throw new Error("page_copies_session_not_ended");
  }
}

async function persistOwed(job: ClearJob, open: () => Promise<PageCopyStore | null>): Promise<void> {
  if (!pendingClears.some((each) => each.id === job.id)) pendingClears.push(job);
  mirrorAdd(job);
  try {
    await inTurn(async () => {
      const store = await open();
      if (store === null) return;
      const existing = await readOwedJobs(store);
      if (!existing.some((each) => each.id === job.id)) existing.push(job);
      await writeOwedJobs(store, existing);
      await store.set(SESSION, UNCLEAR);
    });
  } catch {
    // The store itself could not record it; the tab's memory and the browser mirror still block reads and saves.
  }
}

async function dropPersistedJob(jobId: string, open: () => Promise<PageCopyStore | null>): Promise<void> {
  await inTurn(async () => {
    const store = await open();
    if (store === null) return;
    const jobs = await readOwedJobs(store);
    const remaining = jobs.filter((each) => each.id !== jobId);
    await writeOwedJobs(store, remaining);
    if (remaining.length > 0) await store.set(SESSION, UNCLEAR);
    else if ((await strictGet(store, SESSION)) === UNCLEAR) await store.set(SESSION, newMark());
  });
}

/** Record a failed removal of specific page keys, from inside the store queue. */
export async function oweKeysInQueue(store: PageCopyStore, keys: readonly string[], label: string): Promise<void> {
  const job: ClearJob = { id: newJobId(), label, spec: { kind: "keys", keys: [...keys] } };
  if (!pendingClears.some((each) => each.id === job.id)) pendingClears.push(job);
  mirrorAdd(job);
  try {
    const existing = await readOwedJobs(store);
    if (!existing.some((each) => each.id === job.id)) existing.push(job);
    await writeOwedJobs(store, existing);
    await store.set(SESSION, UNCLEAR);
  } catch {
    // The store itself could not record it; memory and the browser mirror still block.
  }
  console.warn(`[offline] ${label}: page copy(ies) could not be removed from this device`);
}

async function trackedClear(
  label: string,
  run: () => Promise<number>,
  open: () => Promise<PageCopyStore | null>,
  spec: ClearSpec | (() => ClearSpec),
): Promise<number> {
  let left = -1;
  let failure: unknown;
  for (let attempt = 0; attempt < CLEAR_ATTEMPTS; attempt += 1) {
    try {
      left = await run();
      if (left === 0) return 0;
    } catch (error) {
      failure = error;
      left = -1;
    }
  }
  const resolved = typeof spec === "function" ? spec() : spec;
  const job: ClearJob = { id: newJobId(), label, spec: resolved };
  await persistOwed(job, open);
  console.warn(
    `[offline] ${label}: ${left > 0 ? `${left} page copy(ies)` : "page copies (count unknown)"} could not be removed from this device`,
  );
  if (left > 0) return left;
  throw failure instanceof Error ? failure : new Error("page_copies_clear_failed");
}

async function forgetNow(leaves: WorkspaceLeaves, open = openPageCopyStore, observed?: Set<string>): Promise<number> {
  return inTurn(async () => {
    const store = await open();
    if (store === null) return 0;
    // First, so another tab's save is either already here to be removed or refused.
    await endSession(store);
    const mine = async () => (await store.keys()).filter((name) => {
      const workspace = pageOf(name)?.workspace ?? null;
      if (workspace === null) return false;
      if (workspace === "" || leaves(workspace)) {
        observed?.add(workspace);
        return true;
      }
      return false;
    });
    for (const name of await mine()) await store.remove(name);
    return (await mine()).length;
  });
}

/**
 * Forget the pages of every workspace `leaves` names (all of them by default), at every clearance, and say how many
 * are still there. Every clear replaces `SESSION`, so no other tab's pending save can land after it. A failed listing
 * or removal is retried, reported and blocks copies until a retry succeeds; the count returned is what the final
 * listing still holds (or 1 where it could not be counted).
 */
export function forgetPageCopies(only?: WorkspaceLeaves, open = openPageCopyStore, spec?: ClearSpec): Promise<number> {
  const leaves = only ?? (() => true);
  forgets.push(leaves);
  sessionVersion += 1;
  const observed = new Set<string>();
  let resolved: ClearSpec | (() => ClearSpec);
  if (spec !== undefined) resolved = spec;
  else if (only === undefined) resolved = { kind: "all" };
  else resolved = () => (observed.size > 0 ? { kind: "list", workspaces: [...observed] } : { kind: "all" });
  const clearing = trackedClear(only === undefined ? "sign-out clear" : "refusal clear", () => forgetNow(leaves, open, observed), open, resolved);
  lastClear = clearing.catch(() => undefined);
  return clearing;
}

async function forgetFolderNow(workspaceId: string, folder: string, open = openPageCopyStore): Promise<number> {
  const inside = (at: string) => at === folder || at.startsWith(`${folder}/`);
  // As the copy's JSON writes a path in the folder: the opening quote, so no other folder's name can end this way.
  const named = JSON.stringify(`${folder}/`).slice(0, -1);
  return inTurn(async () => {
    const store = await open();
    if (store === null) return 0;
    // First, so another tab's pending save of a page above or inside it is refused.
    await endSession(store);
    const matches = async () => {
      const found: string[] = [];
      for (const name of await store.keys()) {
        const page = pageOf(name);
        if (page?.workspace !== workspaceId) continue;
        if (inside(page.folder) || (await strictGet(store, name))?.includes(named) === true) found.push(name);
      }
      return found;
    };
    for (const name of await matches()) await store.remove(name);
    return (await matches()).length;
  });
}

/** Remove specific page keys, from whatever spec names them, for retries after a reload. */
async function forgetKeysNow(keys: readonly string[], open = openPageCopyStore): Promise<number> {
  return inTurn(async () => {
    const store = await open();
    if (store === null) return 0;
    for (const key of keys) await store.remove(key);
    const all = await store.keys();
    return keys.filter((key) => all.includes(key)).length;
  });
}

function runClearSpec(spec: ClearSpec, open = openPageCopyStore): Promise<number> {
  if (spec.kind === "folder") return forgetFolderNow(spec.workspaceId, spec.folder, open);
  if (spec.kind === "keys") return forgetKeysNow(spec.keys, open);
  if (spec.kind === "all") return forgetNow(() => true, open);
  if (spec.kind === "list") {
    const wanted = new Set(spec.workspaces);
    return forgetNow((workspace) => wanted.has(workspace), open);
  }
  const keep = new Set(spec.keep);
  return forgetNow((workspace) => !keep.has(workspace), open);
}

/**
 * Forget every copy that holds something of `folder`, which the server now says holds nothing: its own page, those of
 * the folders inside it, and any other of the workspace (a page above it) whose words name a path in it. At every
 * clearance, as a refusal does. Returns how many matching copies the final listing still holds (or 1 if unknown).
 */
export function forgetFolderCopies(workspaceId: string, folder: string, open = openPageCopyStore): Promise<number> {
  const inside = (at: string) => at === folder || at.startsWith(`${folder}/`);
  // One on its way when this was asked is dropped unread, so a page above the folder counts whatever it holds.
  forgets.push((workspace, at) => workspace === workspaceId && (inside(at) || folder.startsWith(`${at}/`)));
  sessionVersion += 1;
  const clearing = trackedClear(
    "emptied-folder clear",
    () => forgetFolderNow(workspaceId, folder, open),
    open,
    { kind: "folder", workspaceId, folder },
  );
  lastClear = clearing.catch(() => undefined);
  return clearing;
}
