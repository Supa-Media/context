import type { QueuePass } from "../queuePasses";
import { localPathOf, retargetCreate } from "../outbox";
import { newOpId, reconcile } from "./reconcile";
import type { DrainInputs } from "./drain";

/** What folding a finished pass into the live queue reads. */
export type ApplyInputs = Pick<
  DrainInputs,
  | "commit"
  | "outboxRef"
  | "onMoved"
  | "onWrittenRef"
  | "onOpDoneRef"
  | "setLastDrain"
  | "folderDefaultRef"
  | "rememberCreated"
  | "rememberSent"
>;

/**
 * Fold one finished pass into the console's live queue, its editor and the
 * device's copies: its own drain's, or one `drainAll` ran on this queue.
 */
export function applyPass(
  {
    commit,
    outboxRef,
    onMoved,
    onWrittenRef,
    onOpDoneRef,
    setLastDrain,
    folderDefaultRef,
    rememberCreated,
    rememberSent,
  }: ApplyInputs,
  { from, next, report }: QueuePass,
): void {
  /*
    Anything queued *while* the drain was running is in `outboxRef` and
    not in `next`, which was derived from the snapshot the drain started
    with. Re-applying the drain's result over the newer state — rather
    than replacing it — is what stops a save made mid-drain from being
    silently dropped.
  */
  // Keep aliases before completed moves leave the queue. The editor may
  // already show the destination while this write used the source name.
  const live = report.moved.reduce((outbox, { from, to }) => retargetCreate(outbox, from, to), outboxRef.current);
  const shownPaths = new Map(report.sent.map((sent) => [
    sent.path, localPathOf(live, sent.path),
  ]));
  // Before the commit, so nothing draws the old name with no note behind it.
  for (const { from, to } of report.moved) onMoved(from, to);
  commit(
    reconcile(outboxRef.current, next, report, { id: newOpId, now: Date.now() }),
    true,
  );
  // Reconcile first. The editor needs to know whether a newer write was
  // queued while this request was in flight before it marks a create
  // settled or upgrades it to a canonical collaboration generation.
  for (const sent of report.sent) {
    const created = sent.sentBaseEtag === null;
    onWrittenRef.current?.({ path: sent.path, etag: sent.etag, shownAt: shownPaths.get(sent.path), created, text: sent.text });
  }
  // Writes land before moves. Deliver their acknowledgements in that
  // order so a move can advance the version the write just established.
  for (const done of report.ops.done) onOpDoneRef.current?.(done);
  setLastDrain(report);
  rememberLanded({ folderDefaultRef, rememberCreated, rememberSent }, { from, next, report });
}

/**
 * What was sent is in the bucket now, at the etag the write returned, so the
 * device's copy moves onto it — the same thing a Save that lands does
 * (`rememberBody`). Without it, an edit made offline and drained reads back
 * offline as the version it replaced until the next sync.
 */
export function rememberLanded(
  { folderDefaultRef, rememberCreated, rememberSent }: Pick<
    DrainInputs,
    "folderDefaultRef" | "rememberCreated" | "rememberSent"
  >,
  { from, report }: QueuePass,
): void {
  for (const sent of report.sent) {
    const sourcePath = report.moved.find((one) => one.to === sent.path)?.from ?? sent.path;
    const entry = from.writes.find((write) => write.path === sourcePath);
    if (entry === undefined) continue;
    if (sent.sentBaseEtag === null) {
      /*
        A note created offline is in the bucket now, and in nothing on
        the device: the queue has let it go and the mirror never held it,
        so the tree drawn offline would lose it until the next sync
        fetched it. It goes into the mirror as what was written, drawn
        with its folder's default for a badge — the next complete sync
        replaces that with the server's own answer.
      */
      const visibility = folderDefaultRef.current?.(sent.path) ?? "private";
      rememberCreated({
        path: sent.path,
        text: entry.text,
        etag: sent.etag,
        visibility,
        inherited: visibility,
        exception: false,
        readOnly: false,
      });
      continue;
    }
    rememberSent({ path: sent.path, text: entry.text, etag: sent.etag });
  }
}
