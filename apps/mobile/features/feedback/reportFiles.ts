import { currentAccount, homeOf } from "../offline/account";
import { openStore } from "../offline/store";
import type { FeedbackDraft } from "./model";
import { FIRST_SESSION, endingsHere, newMark, queueSession } from "./queueSession";

/**
 * Where waiting reports are kept: one list for each account.
 *
 * Every function here takes the account it works on. None of them asks who is
 * signed in once it has started, so a change of account while the store is
 * answering cannot move a write into somebody else's list.
 *
 * Reports used to share one list under `OLD_QUEUE_KEY`. A tab or app that has
 * not updated still reads and writes that name, so the lists here have new
 * ones it cannot send from (`settleOldReports`).
 */

export const REPORTS_PREFIX = "context.feedback.reports.v2\u001f";
const REFUSED_PREFIX = "context.feedback.reports.refused.v2\u001f";
export const OLD_QUEUE_KEY = "context.feedback.queue.v1";
export const OLD_MARK_KEY = "context.feedback.queue.v1.session";

export function reportsKey(account: string): string {
  return REPORTS_PREFIX + account;
}

/** The account a writer's reports are filed under, or null when nobody can be named. */
export function fileOf(writerId: string | null | undefined): string | null {
  return homeOf(writerId || null);
}

export function fileOfCurrent(): string | null {
  return homeOf(currentAccount());
}

/** A report as the store holds it, with the mark it was queued under. */
export type QueuedReport = FeedbackDraft & { session?: string };

async function read(key: string): Promise<string | null> {
  const store = openStore();
  return (store.getOrThrow ?? store.get)(key);
}

/** One account's list. Rejects when the store cannot say, so a failed read is never written over. */
export async function readReports(account: string): Promise<QueuedReport[]> {
  const raw = await read(reportsKey(account));
  const parsed: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Invalid feedback queue");
  return parsed as QueuedReport[];
}

async function writeList(key: string, list: QueuedReport[]): Promise<void> {
  const store = openStore();
  if (list.length === 0) await store.remove(key);
  else await store.set(key, JSON.stringify(list));
}

const turns = new Map<string, Promise<unknown>>();

/**
 * The only way a list is written: read it, edit it, and write it back if the
 * mark it was read under still stands. The store has no lock, so the mark is
 * asked for again after the write, and anything written back over a sign-out
 * is taken out again. Within this tab the edits to one list take turns, so two
 * at once cannot each write back a list without the other's.
 *
 * Answers what was written, or null when the mark had moved.
 */
export function changeReports(
  account: string,
  under: string,
  edit: (queue: QueuedReport[]) => QueuedReport[],
): Promise<QueuedReport[] | null> {
  const mine = (turns.get(account) ?? Promise.resolve()).then(async () => {
    const before = await readReports(account);
    if ((await queueSession(account)) !== under) return null;
    const next = edit(before.filter((item) => item.session === under));
    await writeList(reportsKey(account), next);
    const after = await queueSession(account);
    if (after === under) return next;
    const current = await readReports(account);
    await writeList(reportsKey(account), current.filter((item) => item.session === after));
    return null;
  });
  turns.set(account, mine.catch(() => {}));
  return mine;
}

/** An edit the store never answered must not hold up what comes after a sign-out. */
export function dropTurns(account: string): void {
  turns.delete(account);
  settling = Promise.resolve();
}

interface OldList {
  /** Every entry the old name holds. */
  all: number;
  /** Those with a writer on record that no sign-out has deleted. */
  owned: (QueuedReport & { writerId: string })[];
}

/** Null when there is nothing there, or nothing that can be read as a list. */
async function readOld(): Promise<OldList | null> {
  const raw = await read(OLD_QUEUE_KEY);
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const mark = (await read(OLD_MARK_KEY)) ?? FIRST_SESSION;
  const owned = (parsed as (QueuedReport | null)[]).filter(
    (item): item is QueuedReport & { writerId: string } =>
      typeof item?.writerId === "string" && item.writerId !== "" && (item.session === undefined || item.session === mark),
  );
  return { all: parsed.length, owned };
}

/** This account's reports still under the old name, for a count made before they could be moved. */
export async function oldReportsOf(account: string): Promise<QueuedReport[]> {
  return (await readOld())?.owned.filter((item) => fileOf(item.writerId) === account) ?? [];
}

let settling: Promise<unknown> = Promise.resolve();

/**
 * Empty the old name. A report with a writer on record moves to that account's
 * list. One with none can never be sent or shown, so it is deleted (decided
 * for this project: nobody can say whose it is). One a sign-out had already
 * deleted goes too. Run before every count and every send, because a tab that
 * has not updated can still add one.
 *
 * Nothing owned leaves the old name until its new list has taken it.
 */
export function settleOldReports(): Promise<void> {
  const mine = settling.then(settleNow);
  settling = mine.catch(() => {});
  return mine;
}

async function settleNow(): Promise<void> {
  const old = await readOld();
  if (old === null) return;
  // First, what nobody can be sent: this write only makes the value smaller.
  if (old.owned.length !== old.all) await writeList(OLD_QUEUE_KEY, old.owned);
  const moved = new Set<string>();
  for (const account of new Set(old.owned.map((item) => fileOf(item.writerId)!))) {
    const ended = endingsHere(account);
    const under = await queueSession(account);
    // Read again after the mark: a sign-out deletes from here after changing it.
    const still = await oldReportsOf(account);
    const written = await changeReports(account, under, (queue) => {
      if (endingsHere(account) !== ended) return queue;
      const have = new Set(queue.map((item) => item.clientReportId));
      return [
        ...queue,
        ...still.filter((item) => !have.has(item.clientReportId)).map((item) => ({ ...item, writerId: account, session: under })),
      ];
    });
    if (written !== null) for (const item of still) moved.add(item.clientReportId);
  }
  if (moved.size === 0) return;
  const now = await readOld();
  if (now !== null) await writeList(OLD_QUEUE_KEY, now.owned.filter((item) => !moved.has(item.clientReportId)));
}

/**
 * Delete this account's reports from the old name, and every entry there with
 * no writer. Once it is empty its mark moves on, so a tab that has not updated
 * cannot write an answer back. Says whether the account had any there, and
 * whether any are left.
 */
export async function forgetOldReports(account: string): Promise<{ had: boolean; left: boolean }> {
  const old = await readOld();
  const others = old?.owned.filter((item) => fileOf(item.writerId) !== account) ?? [];
  if (old !== null && others.length !== old.all) await writeList(OLD_QUEUE_KEY, others);
  // Not being able to move it leaves nothing behind, so it does not fail the clear.
  if (others.length === 0) await openStore().set(OLD_MARK_KEY, newMark()).catch(() => {});
  const had = old !== null && others.length !== old.owned.length;
  return { had, left: (await oldReportsOf(account)).length > 0 };
}

/** How many of this account's reports the server refused for good while waiting. A count, never what they said. */
export async function refusedCount(account: string): Promise<number> {
  const count = Number(await read(REFUSED_PREFIX + account));
  return Number.isInteger(count) && count > 0 ? count : 0;
}

export async function noteRefused(account: string): Promise<void> {
  await openStore().set(REFUSED_PREFIX + account, String((await refusedCount(account)) + 1));
}

/** For closing the notice and for deleting the account. Signing out leaves it. */
export async function forgetRefused(account: string): Promise<void> {
  await openStore().remove(REFUSED_PREFIX + account);
}

/** The server closed one account into another: its waiting reports are the second one's now. */
export async function moveReports(from: string, into: string): Promise<void> {
  if (from === into) return;
  await settleOldReports();
  const theirs = await readReports(from);
  const mark = await queueSession(from);
  const live = theirs.filter((item) => item.session === mark);
  if (live.length > 0) {
    const under = await queueSession(into);
    const written = await changeReports(into, under, (queue) => {
      const have = new Set(queue.map((item) => item.clientReportId));
      return [
        ...queue,
        ...live.filter((item) => !have.has(item.clientReportId)).map((item) => ({ ...item, writerId: into, session: under })),
      ];
    });
    if (written === null) return;
  }
  if (theirs.length > 0) await openStore().remove(reportsKey(from));
  const refused = await refusedCount(from);
  if (refused > 0) {
    await openStore().set(REFUSED_PREFIX + into, String((await refusedCount(into)) + refused));
    await forgetRefused(from);
  }
}
