import { forgetConsoleGrants } from "../agent/forgetConsoleGrants";
import { forgetSavedMail, forgetSavedMailExcept, forgetSavedMailOf } from "./savedMail";
import { forgetServerTree, forgetServerTrees } from "./serverTree";
import {
  forgetDeparted,
  forgetEverything,
  forgetWorkspace,
  waitingOnDevice,
} from "./cache";
import { endSession } from "./epoch";
import { keysForDepartedContexts, keysForWorkspace, ownedKeys } from "./keys";
import { forgetSetupProgress, forgetSetupProgressFor } from "../agentSetup/useSetupProgress";
import { setupKeys, setupKeysForWorkspace } from "../agentSetup/progress";
import { forgetPlace, placeKeys } from "../console/lastPlace";
import { forgetAllMeetings } from "../meetings/local";
import { forgetSpooledAudio, spooledAudioCounts } from "../meetings/capture";
import { meetingKeys } from "../meetings/keys";
import type { OutboxCounts } from "./outbox";
import { openMailStore } from "./mailStore";
import { openStore } from "./store";
import { openMirrorStore } from "./mirrorStore";
import { forgetMirrorStatus } from "./mirrorStatus";
import { forgetDownloadChoices } from "./downloadChoice";
import { forgetMirrorLists } from "./mirrorLists";
import { forgetPageCache } from "../console/files/folderPage/pageCache";
import { forgetPageCopies } from "./pageCopies";
import { forgetNoteLedes } from "../console/home/noteLedes";
import { forgetOrgDrafts } from "../console/orgApp/draft";
import { forgetTexPages } from "../tex/page/texPageMemory";
import { forgetMirrorSearch } from "./mirrorSearch";
import { accountLeaving, currentAccount } from "./account";
import { clearSavedRecords, deviceOf, everyCopy, parseFiled } from "./filed";
import { rememberNobody } from "./lastAccount";
import { clearCopies, rootsOf } from "./mirrorFiled";
import { isSavedCopy } from "./savedCopies";

/**
 * The hygiene layer, wired to the platform's store.
 *
 * `cache.ts` says what forgetting means and takes a `KeyValueStore`; this says
 * *where* — it opens the one the platform gives (`store.web.ts` /`store.ts`)
 * so the console never has to plumb a store down to a sign-out button. The
 * split is the same one every other module in this folder keeps: the rules are
 * pure and testable against a `memoryStore()`, and exactly one file knows which
 * platform it is on.
 *
 * ## The clear is a barrier, not a moment
 *
 * A `remove()` loop deletes the keys that exist while it runs, and that is all
 * it can ever be. The offline layer's writers are fire-and-forget over an async
 * store and the reads that feed them are Convex actions with no client-side
 * timeout, so one started before the press lands arbitrarily long after it —
 * and a private note body goes back onto the device *behind* the clear, keyed
 * by workspace and by nothing about who read it. So `endSession()` is called
 * **before** anything is removed: the epoch is what makes "stays gone" a claim
 * rather than a hope, and bumping it first is what stops a write racing the
 * clear from landing in the gap between the last `remove()` and the return.
 * `epoch.ts` carries the argument; `useOfflineNotes` holds the other half.
 *
 * ## Why the store is opened here rather than shared with the hook
 *
 * `useOfflineNotes` opens its own and holds it for the life of the app. On
 * every store that actually persists anything — `localStorage` on web,
 * `AsyncStorage` on native — a second handle is the *same* data, so clearing
 * through this one clears what that one wrote. The exception is the in-memory
 * fallback a browser with site data blocked lands on (`memoryStore()`), where
 * two handles are two `Map`s: this would then clear an empty one. That is not a
 * leak, because the hook's `Map` is unreachable the moment the console unmounts
 * and never survived a reload in the first place — but it is the reason this
 * file does not *claim* to have cleared what it cannot see, and why that case
 * answers `unmeasured` rather than `cleared`.
 *
 * ## The failure stance
 *
 * **Never block.** Being unable to end a session is worse than a cache that
 * outlives one, so nothing here throws: every call is wrapped, and the caller's
 * sign-out proceeds on any outcome. A rejection is not the only way a store
 * fails to answer, and this codebase is precise about the difference elsewhere
 * — `ConvexReactClient.action()` "neither resolves nor rejects" is why the
 * offline read path exists at all. `AsyncStorage` is a bridge call, and a
 * wedged bridge never settles, so the stance needs a **deadline** as well as a
 * `catch`: without one, "awaited, and first" is a sign-out button that hangs
 * forever, which is the exact failure the stance forbids.
 *
 * **Never silently.** An empty `catch` is how "we clear on sign-out" becomes a
 * sentence in a comment that nothing does — which is exactly the state this
 * module was written to end. So the clear is *verified*: it re-lists the keys it
 * owns afterwards rather than trusting that its removals landed, and returns
 * that verdict. A store that lies about its own keys cannot be checked from
 * here at all, which is stated rather than defended against.
 *
 * **That verification depended on something that was not true, and this is the
 * record of it.** This paragraph used to end: *"Both real stores swallow their
 * own failures (`remove` catches, `keys` answers `[]`), so a clear that did
 * nothing cannot announce itself any other way."* Both halves were accurate
 * about the code and the conclusion was backwards — a `keys()` that answers
 * `[]` when it cannot list is not a clear unable to announce itself, it is a
 * clear **announcing `cleared`** over a device it never read. Measured through
 * the real `localStorage` store with listing broken: verdict `cleared`, no
 * warning, and the note body still in the bucket afterwards.
 *
 * So the port changed rather than this file: `keys()` now rejects on both real
 * stores, which is what makes the `catch` below reachable and the `unmeasured`
 * verdict real. `remove` still swallows, and that is still right — a key that
 * could not be removed is caught by the re-listing, which is the whole reason
 * the re-listing exists.
 *
 * Every verdict but `cleared` is warned about once, with a count and no path
 * and no note text — the same rule that keeps note content out of structured
 * logs. The one exception is the in-memory fallback, which answers
 * `unmeasured` silently: there is nothing durable to report on, so a warning
 * would be an alarm about records nothing holds.
 *
 * This sentence has now been wrong twice, in opposite directions, which is
 * worth leaving on the record in a file whose comments are the record. It
 * first claimed the non-durable branch warned like the others; the correction
 * then over-swung and said `unmeasured` never warns. It comes from three
 * places and two of them do — `clearEverything`'s catch via
 * `warnStoreUnusable`, and the deadline via `warnStoreSilent`. Only the
 * `!store.durable` early return is quiet. A
 * log is the only channel that outlives the screen: by the time this answers,
 * the session is over and the console is being replaced, so there is nobody
 * left to show a notice to. The verdict is returned as well as warned about, so
 * a caller that *does* still have a surface can use it; the two that exist
 * today deliberately do not.
 */

/**
 * How long the clear may take before the session ends without it.
 *
 * Generous by orders of magnitude for what it bounds — a `localStorage` sweep
 * is microseconds and an `AsyncStorage` one is a few milliseconds — because
 * this is not a latency budget, it is the answer to a bridge that has stopped
 * answering at all. Short enough that nobody experiences it as a hung button.
 *
 * The ordering claim survives it: `endSession()` has already run by the time
 * the deadline can fire, so a clear still grinding away behind a timed-out
 * sign-out cannot be overtaken by a new write, and the removals it does land
 * still land.
 */
export const CLEAR_DEADLINE_MS = 2_000;

/**
 * What this device is holding, after the attempt.
 *
 * Three answers rather than a boolean, because "cleared" and "could not be
 * checked" are different facts and collapsing them is how a verdict starts
 * lying. The in-memory fallback is the case that forces it: this file opens its
 * own handle, so on a `memoryStore()` it measures a `Map` it constructed one
 * line earlier — empty by construction — and a `boolean` has no way to say so.
 * Reporting that as `cleared` would be assumed rather than measured, which is
 * what this module exists not to do; reporting it as *not* cleared would raise
 * an alarm about records nothing durable is holding.
 */
export type ForgetVerdict =
  /** Nothing this feature owns is left, re-listed after the removals. */
  | "cleared"
  /** Records this feature owns are still on the device. */
  | "left-behind"
  /** The store could not be read or written, or this handle cannot see it. */
  | "unmeasured";

export interface ForgetResult {
  verdict: ForgetVerdict;
}

/**
 * Say that something was left behind, and say nothing about what.
 *
 * Counts only. A key carries a bucket path, and a path is a note's name — the
 * same rule that keeps note content out of structured logs applies to this one.
 */
function warnLeftBehind(what: string, left: number): void {
  console.warn(`[offline] ${what}: ${left} record(s) could not be removed from this device`);
}

/** The store itself failed. Neither real one can — see the file comment. */
function warnStoreUnusable(what: string): void {
  console.warn(`[offline] ${what}: this device's store could not be read or written`);
}

/** The store never answered at all, which is not the same as refusing. */
function warnStoreSilent(what: string): void {
  console.warn(`[offline] ${what}: this device's store did not answer in time`);
}

/**
 * Run the clear, or stop waiting for it.
 *
 * A timeout, not a cancellation: `work` keeps running and its removals still
 * land. What is bounded is how long a person can be held on a sign-out button
 * by a store that has stopped answering — and it is warned about rather than
 * absorbed, because "did not answer" is a different fact from "refused" and
 * the failure stance above forbids either being silent. The timer is always
 * cleared, because a two-second handle left dangling on every sign-out is a
 * two-second handle holding the process open in every test that presses one.
 */
/*
  Frozen because it is returned by identity from both failure paths, so a
  caller that mutated what it received would poison the constant for every
  later call — turning "reported as nothing waiting rather than as a
  fabricated number", which is this function's whole stated promise, into a
  fabricated number that persists. No caller does that today; freezing costs
  nothing and removes the question.
*/
const NOTHING_WAITING: OutboxCounts = Object.freeze({ pending: 0, conflicted: 0, rejected: 0 });

async function withDeadline<T>(
  work: Promise<T>,
  what: string,
  whenSilent: () => T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => {
          warnStoreSilent(what);
          resolve(whenSilent());
        }, CLEAR_DEADLINE_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Forget every local copy, for every context.
 *
 * Called on sign-out and on account deletion. Note text is the customer's
 * private content and a signed-out browser has no business holding a readable
 * copy of it; the queue goes with it, because a queue that survived would drain
 * into the bucket of whoever signs in next on that machine.
 *
 * The epoch is ended first and synchronously — before the store is even opened
 * — so that everything after this line is about keys that already exist.
 */
export async function forgetLocalCopies(): Promise<ForgetResult> {
  accountLeaving({ keep: false });
  endSession();
  forgetInMemory();
  const result = await withDeadline(clearEverything(), "sign-out", () => ({ verdict: "unmeasured" }) as ForgetResult);
  if (result.verdict === "cleared") await rememberNobody();
  return result;
}

/** File waiting edits by account. */
export async function forgetSavedCopies(): Promise<ForgetResult> {
  accountLeaving({ keep: true });
  endSession({ keepTyping: true });
  forgetInMemory();
  const result = await withDeadline(clearSavedCopies(), "switching account", () => ({ verdict: "unmeasured" }) as ForgetResult);
  if (result.verdict === "cleared") await rememberNobody();
  return result;
}

function forgetInMemory(): void {
  // The tokens this page reads with, in memory only.
  forgetConsoleGrants();
  // A browser tab's tree: names of notes, in memory and this tab's session.
  forgetServerTrees();
  // And Agent Mail's first drawing, kept the same way (`savedMail.ts`).
  forgetSavedMail();
  forgetMirrorStatus();
  forgetDownloadChoices();
  // The device search's in-memory copy of the same bodies (`mirrorSearch.ts`).
  forgetMirrorSearch();
  forgetMirrorLists();
  // And what folder pages were drawn from, held in memory (`pageCache.ts`).
  forgetPageCache();
  forgetNoteLedes();
  forgetTexPages();
  forgetOrgDrafts();
}

async function clearSavedCopies(): Promise<ForgetResult> {
  try {
    const store = openStore();
    await clearSavedRecords(store, isSavedCopy);
    const mirror = await openMirrorStore();
    let mirrorRoots = mirror === null ? 0 : await clearCopies(mirror, store, () => true);
    // And the pages this browser opened, kept across a reload (`pageCopies.ts`). After the notes, here and below, so
    // a page store that fails never leaves them uncleared.
    mirrorRoots += await forgetPageCopies();
    if (!store.durable && mirrorRoots === 0) return { verdict: "unmeasured" };
    const left = (await deviceOf(store).keys()).filter((key) => parseFiled(key) === null && isSavedCopy(key)).length + mirrorRoots;
    if (left > 0) {
      warnLeftBehind("switching account", left);
      return { verdict: "left-behind" };
    }
    return { verdict: "cleared" };
  } catch {
    warnStoreUnusable("switching account");
    return { verdict: "unmeasured" };
  }
}

async function clearEverything(): Promise<ForgetResult> {
  /*
    The meeting audio kept on this device to be transcribed later
    (`meetings/capture/spool.ts`), first. It is not in the key store — it is
    files, in the app's documents directory — which is exactly why it is named
    here rather than assumed: a clear that walked the store and reported
    `cleared` would say nothing about minutes of somebody's meeting still on the
    phone. First, because it needs no store, so a store that throws cannot stand
    between a sign-out and it. The epoch was ended before this was called, so a
    recorder or a drain still running writes nothing back behind it, and what it
    answers is a re-count, not a hope.
  */
  const audio = forgetSpooledAudio();
  try {
    // Through the mail store, which also holds what the device had no room for.
    const store = everyCopy(openMailStore());
    await forgetEverything(store);
    await clearSavedRecords(store, () => false);
    /*
      The last file page this device was on goes with the copies.

      It is not one of them — it holds no note text, only a context slug and a
      path (`console/lastPlace.ts`) — but a path is the *name* of one of
      somebody's notes, and leaving it behind would also hand the next person to
      sign in on this machine a redirect into a context they have never seen.
      It lives under its own namespace, so it is cleared and verified
      explicitly rather than being swept up by `ownedKeys`; a clear this module
      does not measure is exactly the silent half-clear its "never silently"
      stance exists to prevent.
    */
    await forgetPlace(store);
    /*
      And the meetings namespace, for the same reason and one more.

      A meeting on this device is note content — typed notes and a transcript —
      so it belongs with the copies rather than beside them. What made it a
      separate call is that it also holds the destination somebody last chose:
      a context slug and a folder name, which is the same "name of one of
      somebody's notes" argument the paragraph above makes about a path, and
      which would otherwise be handed to the next person to sign in here.

      `keys.ts` claimed sign-out already swept this; its own file header said
      it did not, and the header was right. Cleared and verified explicitly,
      like the page above, rather than trusted to `ownedKeys`.
    */
    await forgetAllMeetings(store);
    /*
      And the agent-setup guide's record, for the first of those two reasons.

      It holds no note text either — a step, the topics picked, when the prompt
      was copied — but `written` is the list of paths the agent wrote during
      somebody's setup, and `bringView` renders that list from the record alone
      before any fresh activity is fetched. So the next person to sign in on
      this machine, opening the same context's guide, is shown the names of
      notes that were never theirs to see. Its namespace is its own, like the
      page above and the meetings beside it, so it is cleared and verified
      explicitly rather than trusted to `ownedKeys`.
    */
    await forgetSetupProgress(store);
    /*
      And the mirror — every note body on the device, not only the opened ones.
      Through the store's own queue, which the epoch bumped above already
      guards: a sync write still in flight is either before the clear in that
      queue (and removed by it) or after it (and refused), never in between.
    */
    const mirror = await openMirrorStore();
    let mirrorRoots =
      mirror === null ? 0 : await clearCopies(mirror, store, () => true, rootsOf(currentAccount()));
    // And the pages this browser opened, kept across a reload (`pageCopies.ts`).
    mirrorRoots += await forgetPageCopies();
    // What cannot be re-counted without a durable store is the key-value half;
    // the audio spool and the mirror are measured on their own either way.
    if (!store.durable && mirrorRoots === 0 && audio.left === 0) return { verdict: "unmeasured" };
    const keys = store.durable ? await store.keys() : [];
    const left = [
      ...ownedKeys(keys),
      ...placeKeys(keys),
      ...meetingKeys(keys),
      ...setupKeys(keys),
    ];
    if (left.length + mirrorRoots + audio.left > 0) {
      warnLeftBehind("sign-out", left.length + mirrorRoots + audio.left);
      return { verdict: "left-behind" };
    }
    return { verdict: "cleared" };
  } catch {
    // Reachable on both real stores since `keys()` stopped swallowing a failed
    // listing — a blocked or full `localStorage`, a corrupt or full AsyncStorage
    // database — as well as by a substituted store. Reporting failure is the
    // honest answer; refusing to sign out is not.
    warnStoreUnusable("sign-out");
    return { verdict: "unmeasured" };
  }
}

/**
 * This tab found itself signed out: another tab ended the session, or the server did. The tab that signed out cleared
 * the copies first and told the server after, so a page opened here in between may have been read and saved since.
 * What pages were drawn from goes, here and in the browser, and saves still waiting are dropped.
 *
 * Only pages, which the server gives back. Never `forgetLocalCopies`: that takes edits nobody has sent yet, and a tab
 * can look signed out for a moment while its token is renewed.
 */
export async function forgetOpenedPages(): Promise<void> {
  forgetPageCache();
  await forgetPageCopies().catch(() => warnStoreUnusable("signed out elsewhere"));
}

/**
 * Forget one context.
 *
 * For a context that was **left** — the one caller there is. What is cached
 * then is a copy of somewhere the person can no longer reach.
 *
 * The two neighbouring cases a comment here used to claim are deliberately not
 * wired, and the reason is different for each:
 *
 *  - **Revoked.** An owner removing somebody's membership happens on another
 *    machine. There is no event on this device to hang a clear on, and polling
 *    for one would be the console asking "am I still allowed" on a schedule.
 *    **The half of this that was about *membership* is now wired** — see
 *    `forgetDepartedContexts`, which needs no poll because the context list the
 *    console already subscribes to *is* the answer. What is left here is the
 *    narrower case the paragraph was always right about: a grant revoked while
 *    the membership stands. The age bound still bounds that one, and it already
 *    fails closed on every *read* — `isServerRefusal` keeps a refusal from
 *    being served off the device.
 *  - **Rebound.** A rebind is very often somebody repairing a broken binding,
 *    and `STORAGE_NOT_CONNECTED` / `STORAGE_UNUSABLE` are on the overridable
 *    allow-list precisely so a person whose bucket is unreachable can still
 *    read what is on their machine (see `cachedAfterRefusal.test.ts`).
 *    Clearing on disconnect would blank the notes of exactly the person that
 *    fallback exists for, at exactly the moment it is doing its job.
 *
 * The residual is stated rather than papered over: an owner who deliberately
 * disconnects storage keeps reading notes off this device until the sweep's
 * age bound catches them. That is a consequence of the allow-list, not of this
 * function, and every such read is stamped with the copy's age on screen.
 */
export async function forgetContextCopies(workspaceId: string): Promise<ForgetResult> {
  return withDeadline(clearContext(workspaceId), "leave", () => ({ verdict: "unmeasured" }));
}

async function clearContext(workspaceId: string): Promise<ForgetResult> {
  try {
    const store = everyCopy(openMailStore());
    await forgetWorkspace(store, workspaceId);
    // A context somebody left takes its guide record with it, for the reason
    // sign-out takes all of them: `written` names notes in a context they can
    // no longer reach.
    await forgetSetupProgressFor(store, workspaceId);
    forgetMirrorStatus(workspaceId);
    forgetMirrorSearch(workspaceId);
    forgetMirrorLists(workspaceId);
    forgetPageCache();
    forgetNoteLedes();
    forgetTexPages();
    forgetOrgDrafts(workspaceId);
    forgetServerTree(workspaceId);
    forgetSavedMailOf(workspaceId);
    const mirror = await openMirrorStore();
    let mirrorRoots =
      mirror === null
        ? 0
        : await clearCopies(mirror, store, (id) => id === workspaceId, rootsOf(currentAccount(), workspaceId));
    mirrorRoots += await forgetPageCopies((each) => each === workspaceId);
    if (!store.durable && mirrorRoots === 0) return { verdict: "unmeasured" };
    // The same set the clear took, through the same function. A verification
    // with its own idea of which keys belong to this context is a verification
    // that reports `cleared` over records nothing looked at — which is the
    // failure this module's "never silently" stance exists to prevent.
    const remaining = store.durable ? await store.keys() : [];
    const left =
      (store.durable
        ? keysForWorkspace(remaining, workspaceId).length +
          setupKeysForWorkspace(remaining, workspaceId).length
        : 0) + mirrorRoots;
    if (left > 0) {
      warnLeftBehind("leave", left);
      return { verdict: "left-behind" };
    }
    return { verdict: "cleared" };
  } catch {
    warnStoreUnusable("leave");
    return { verdict: "unmeasured" };
  }
}

/**
 * Forget every context that is not in the person's list any more.
 *
 * `forgetContextCopies` covers the one ending this device witnesses: the person
 * pressing Leave. The file comment above lists the two it does not — revoked
 * and rebound — and argues, correctly, that neither can be hung on a local
 * event. That argument is about *storage bindings and grants*. It is not an
 * argument about **membership**, and membership is the one this function is
 * for: an owner removing somebody, or deleting a shared context, ends a
 * membership on another machine, and this device goes on holding that context's
 * note bodies until `sweep`'s thirty-day age bound reaches them. Thirty days is
 * a cache-hygiene number. Nobody chose it as the time it takes for a removal to
 * take effect on somebody's laptop.
 *
 * Nothing has to be polled to fix that, which is what made it worth doing: the
 * console already subscribes to the person's context list, and that list *is*
 * the set of live memberships, recomputed server-side on every tick. So the
 * purge is driven by data the console is already holding, at the moment it
 * changes, and a removal lands here on the next subscription tick rather than
 * within a month.
 *
 * ## Being wrong in each direction costs something different
 *
 * A false positive — purging a context the person is still a member of —
 * deletes a copy the server will hand back on the next successful read. A false
 * negative leaves a stale body on a device a month longer. Between those, the
 * first is cheap *only* because of what is excluded: the set is notes and
 * listings, never a `draft` or an `outbox` record. Those two are somebody's own
 * typing and this device is the only place they exist, so a purge that took
 * them would turn a slow subscription into lost work.
 *
 * The residual is the one every clear in this file has and is worth naming
 * rather than implying: a read already in flight for a context this call just
 * purged can put its answer back afterwards. `endSession()` is the barrier that
 * closes that gap on sign-out, and it is deliberately *not* used here — ending
 * the session would stop the offline layer writing for the contexts the person
 * still has. So a copy re-added behind this call survives until the console is
 * mounted again — the caller runs this on mount as well as on every change to
 * the list — and not, as the paragraph above might be read to say, on the next
 * tick: a list that does not change again does not re-run anything.
 *
 * Which leaves one precondition, and it is the caller's: **the list must be
 * known.** An empty array is what a caller looks like before its subscription
 * has answered *and* what an account with no contexts looks like, and only the
 * second may reach a `remove()`. This function cannot tell them apart, so it
 * takes the safe reading of an empty list — purge nothing, and report
 * `unmeasured` rather than claiming a clear it did not attempt.
 */
export async function forgetDepartedContexts(
  known: readonly string[],
): Promise<ForgetResult> {
  if (known.length === 0) return { verdict: "unmeasured" };
  forgetSavedMailExcept(known);
  return withDeadline(clearDeparted(known), "departed contexts", () => ({
    verdict: "unmeasured",
  }));
}

async function clearDeparted(known: readonly string[]): Promise<ForgetResult> {
  try {
    const store = everyCopy(openStore());
    await forgetDeparted(store, known);
    const live = new Set(known);
    let mirrorRoots = 0;
    const mirror = await openMirrorStore();
    if (mirror !== null) {
      for (const { workspaceId } of await mirror.roots()) {
        if (live.has(workspaceId)) continue;
        forgetMirrorStatus(workspaceId);
        forgetMirrorSearch(workspaceId);
        forgetMirrorLists(workspaceId);
      }
      mirrorRoots += await clearCopies(mirror, store, (id) => !live.has(id));
    }
    mirrorRoots += await forgetPageCopies((each) => !live.has(each));
    if (!store.durable && mirrorRoots === 0) return { verdict: "unmeasured" };
    // Re-listed through the same selector that took them, for the reason
    // `clearContext` gives: a verification with its own idea of which keys were
    // in scope reports `cleared` over records nothing looked at.
    const left =
      (store.durable ? keysForDepartedContexts(await store.keys(), known).length : 0) +
      mirrorRoots;
    if (left > 0) {
      warnLeftBehind("departed contexts", left);
      return { verdict: "left-behind" };
    }
    return { verdict: "cleared" };
  } catch {
    warnStoreUnusable("departed contexts");
    return { verdict: "unmeasured" };
  }
}

/**
 * How many meetings have audio on this phone that has not been transcribed.
 *
 * Counted for the sign-out question, because `forgetLocalCopies` wipes the
 * spool and nothing else would ever say so. Every meeting in every context —
 * the spool is device-wide and so is the wipe — and every kept chunk,
 * including ones the drain has set aside: they are the person's audio and they
 * go with the rest. A spool that cannot be read answers zero, the same floor
 * `unsentOnDevice` takes; it is synchronous, so there is no deadline to add.
 */
export function unsentMeetingAudio(): number {
  try {
    return Object.values(spooledAudioCounts()).filter((counts) => counts.kept > 0).length;
  } catch {
    return 0;
  }
}

/**
 * What this device is holding that the bucket has never seen.
 *
 * Queued writes outside the context on screen, plus every draft. The console
 * knows its own queue and nothing about the others; sign-out discards all of
 * them. See `waitingOnDevice` for why the open context's queue is excluded
 * rather than re-counted, and for when the caller must stop excluding it.
 */
export async function unsentOnDevice(
  exceptQueueIn: string | null,
): Promise<OutboxCounts> {
  /*
    Bounded for the same reason the clear is, and the ordering is why it
    matters: `onSignOut` awaits this *first*, so an unbounded count would hang
    the button before the clear's own deadline could ever be reached. A store
    that throws was already handled below; a store that simply never answers is
    the other half, and on native these are bridge calls — `forget.ts` draws
    exactly that distinction one paragraph up and then this call ignored it.
  */
  try {
    return await withDeadline(
      waitingOnDevice(openMailStore(), exceptQueueIn),
      "the count of unsent work",
      () => NOTHING_WAITING,
    );
  } catch {
    // A count that could not be read is reported as nothing waiting rather
    // than as a fabricated number. It makes the warning a floor, which is the
    // direction the note census fails in too.
    return NOTHING_WAITING;
  }
}
