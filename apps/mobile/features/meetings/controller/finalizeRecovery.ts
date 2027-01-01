import { ERRORS } from "../protocol";
/**
 * `MeetingsController`'s finalize/recovery and gateway-sync half: recovering
 * interrupted recordings and stuck finalizes at launch, discard/retry, and
 * the drain that syncs records and kept audio to the gateway.
 *
 * Split out of `controller.ts` the same way `lifecycle.ts` is — see its
 * header for the mechanism (`applyMixins`, `controller/shape.ts`) and the
 * guarantee (no behaviour change, only file location).
 */
import { replayLocalQueue } from "./localQueue";
import { letFinishedGo } from "./letGo";
import type { MeetingsControllerShape } from "./shape";
import { currentTypingEpoch } from "../../offline/epoch";
import { maySend } from "../../offline/filed";
import type { UnsentCount } from "@context/sdk/recordings";
import { recordings } from "../recordings";
import { discardRecording, finishRemovals } from "./discard";
import { meetingKey } from "../keys";
import { forgetMeeting } from "../local";
import { MeetingGatewayError } from "../gateway";
import { MEETING_WRITE_SENTENCES } from "../writeRefusals";
import { isSynced, markSyncRejected, reopenFinalize, parseRecord, retrySync, standingRefusal, type MeetingRecord } from "../record";
import { checkFinalizeTimeout } from "../recovery";
import { acceptsTranscript, hasNothingCaptured, isLive } from "../session";
import { drainMeetings, writerFor } from "../sync";
import { landingKey, meetingLanding } from "../landing";
import { SYNC_THROTTLE_MS, INTERRUPTED_EMPTY_REASON } from "./types";

function sameCounts(
  a: Readonly<Record<string, UnsentCount>>,
  b: Readonly<Record<string, UnsentCount>>,
): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key]?.kept === b[key]?.kept && a[key]?.waiting === b[key]?.waiting);
}

export class FinalizeRecoveryMixin {

  /**
   * A session found `recording` or `paused` when the app opens has no capture
   * behind it — not probably, unconditionally.
   *
   * Every `MeetingRecorder` this app can hand `configure()` — `recordings/appRecorder.ts`,
   * `recordings/notesOnly.ts`,
   * `capture/fake.ts` — is a fresh object that starts at `"idle"` and has no way
   * to reattach to an input a previous process was holding: there is no OS API
   * a recorder here calls to ask "is something already recording for session
   * X", and none of them tries. So the only way `configure()` — the closest
   * thing this app has to "on launch", per the header above — ever finds a
   * `live` record is that the process which was recording it is gone, and
   * `elapsedMs` computing wall clock from that record's `startedAt` is exactly
   * the zombie recording this method exists to close: a bar that has been
   * "recording" for however long the app was shut, backed by no microphone at
   * all, with the meeting row itself still reading Draft.
   *
   * The move is `fail`, chosen over two tempting alternatives. Silently
   * resetting the session to `idle` would erase the transcript and the notes
   * already captured, which is the one outcome `docs/decisions/meetings.md`'s
   * finalize-deadline section already refuses for a stale finalize — the same
   * refusal applies one state earlier. Finalizing it automatically, unasked,
   * would write a note the person never agreed was over — a meeting that was
   * merely interrupted by a restart may well continue. `fail` does neither: it
   * closes the open interval at `now` (so `elapsedMs` reports exactly what was
   * captured and stops, rather than climbing forever from a `startedAt` in the
   * past or freezing at a wall-clock instant that never happened), it keeps the
   * transcript and the notes intact, it is visible on the meeting row rather
   * than silent, and `failed -> finalizing` already exists, so
   * `retryFinalize`'s Retry reaches a real finalize with what this session
   * actually captured — the same recovery `recoverStaleFinalizes` beside this
   * gives a stuck finalize, composing rather than duplicating it.
   *
   * **Unless nothing was captured at all, in which case `fail` is the wrong
   * move and this method used to make it anyway.** `INTERRUPTED_RECORDING_REASON`
   * says "the rest of this meeting was not captured — what was recorded is kept
   * below", which is false about a session with no transcript and no typed
   * notes: there is no "rest", and nothing is kept below. Worse, `failed` here
   * reads as a *transient* outcome — Retry is right there — when a genuinely
   * empty session cannot be filed no matter how many times it is retried; the
   * gateway (and, for the ordinary end-of-meeting path, `end()` right above)
   * both already treat that as `empty`, never `failed`. Recovery at launch is
   * the one caller of `fail` that had not been taught the same check, so it
   * was the one place a killed-in-the-first-few-seconds recording still ended
   * up parked behind a message that assumed content it never had — and, once
   * parked, a stuck `session` sync step for that record could still exhaust
   * `MAX_SYNC_ATTEMPTS` and reach `markSyncFailed`'s own backstop for exactly
   * this case. Folding straight to `empty` — the same two-event path `end()`
   * takes, `end` then `empty`, since `MEETING_TRANSITIONS` only allows `empty`
   * from `finalizing` — closes both: the honest reason is on the meeting from
   * the moment the app relaunches, and there is no `failed` session left for
   * anything downstream to mis-park.
   *
   * Deliberately **not** run from `sync()`. A record legitimately `recording`
   * during this same process's lifetime is exactly what `sync()` runs beside
   * without touching, and the guarantee above holds only at the one moment a
   * fresh recorder has just been handed in — which is here, and only on the
   * branch of `configure()` that is not the same-workspace fast path (that
   * branch keeps the *live* recorder, see `retainedRecorder`, and never reaches
   * this method).
   */
  recoverInterruptedRecordings(
    this: MeetingsControllerShape,
    now?: number,
    recordingElsewhere: ReadonlySet<string> = new Set(),
  ): void {
    const config = this.config;
    if (config === null) return;
    const at = now ?? config.now?.() ?? Date.now();

    for (const record of this.snapshot.records) {
      if (record.discarding || this.discards.has(record.session.id)) continue;
      // One already refused was not cut off: its reason is on screen, and stays.
      const unstarted = record.session.state === "idle" && record.rejection === undefined;
      if (!unstarted && !isLive(record.session.state)) continue;
      /*
        Not interrupted: another tab of this browser holds its recording lease
        and is recording it now. Ending it here filed its first minutes as the
        whole meeting while that tab kept recording (`recordingLease.ts`).
      */
      if (recordingElsewhere.has(record.session.id)) continue;
      const at_ = new Date(at).toISOString();

      /*
        Stopped between Record's two writes: made, and never marked as
        recording. With nothing in it there was no meeting, and it would sit in
        the list for good. With anything at all it is one, interrupted.
      */
      if (unstarted) {
        const { id, notePath } = record.session;
        const kept = this.snapshot.audio[id]?.kept ?? 0;
        if (hasNothingCaptured(record.session) && !record.localQueue && kept === 0 && !record.checkpoint && notePath === null) {
          void forgetMeeting(this.journalStores.get(id) ?? config.store, config.workspaceId, id).catch(() => {});
          this.set({ ...this.snapshot, records: this.snapshot.records.filter((each) => each.session.id !== id) });
          continue;
        }
      }

      /*
        Mirrors `end()`, **including the half of its question that is not
        about the session**: nothing here was ever going to be a note, so it
        is `empty` rather than a `failed` this device will only ever offer a
        Retry that cannot succeed.

        `hasNothingCaptured` alone is not that question. A meeting recorded
        entirely offline has no transcript — no chunk has reached a
        transcriber — and often no typed notes, because the person was
        listening; everything it has is audio on disk. `empty` is terminal,
        so calling it empty here would refuse every word that audio comes
        back as, which is exactly the bug `end()` carries its own kept count
        for. The counts are taken by `configure` before this runs, for
        `recoverStaleFinalizes`' sake, and they answer this too.
      */
      if (
        hasNothingCaptured(record.session) && !record.localQueue &&
        (this.snapshot.audio[record.session.id]?.kept ?? 0) === 0
      ) {
        this.apply(record.session.id, { type: "end", at: at_ });
        this.apply(record.session.id, { type: "empty", at: at_, reason: INTERRUPTED_EMPTY_REASON });
        continue;
      }

      /*
        `end`, the same event the button folds, so the ordinary queue files
        this meeting with no further press. See the header for why this
        stopped being `fail`.
      */
      this.apply(record.session.id, { type: "end", at: at_ });
      const ended = this.find(record.session.id);
      if (ended !== undefined) {
        this.put({ ...retrySync(ended), interrupted: true }, { immediate: true });
      }
    }
  }

  /**
   * A session stuck `finalizing` too long is retried once, then failed.
   *
   * The glue around `checkFinalizeTimeout` (`@context/meetings/recovery`, the
   * pure rule) — see its own header for why "retry once, then fail" rather
   * than either extreme. Called here on `configure()` (the phone's nearest
   * thing to "on launch") and at the top of `sync()`, so a session that goes
   * stale while the app stays open is not left until somebody happens to
   * relaunch it.
   *
   * `retrySync` clears `rejection` on the way through both branches: a
   * *retry* must actually reach the gateway even if a previous attempt at
   * this same finalize was parked, and a *fail* must reach it too, or the
   * local `fail` this method just folded sits on the device forever behind a
   * rejection nothing is asking it to clear.
   *
   * This changes local state and persists it, the same as every other event
   * this controller folds — it does not itself ask for a drain. `sync()`
   * calls it immediately before reading what is waiting, so a call already in
   * progress picks up the change in the same pass; a screen watching the
   * snapshot asks for one the ordinary way, through its own `requestSync()`
   * effect, the ones already wired for every other local change.
   */
  recoverStaleFinalizes(this: MeetingsControllerShape, now?: number): void {
    const config = this.config;
    if (config === null) return;
    const at = now ?? config.now?.() ?? Date.now();

    for (const record of this.snapshot.records) {
      if (record.discarding || this.discards.has(record.session.id)) continue;
      if (record.session.state !== "finalizing") continue;
      // An invalid destination needs a deliberate retry. A deadline alone
      // must never recreate a note somebody moved out of a shared folder.
      if (record.rejection?.code === ERRORS.invalid || record.reopened === true) continue;
      /*
        A meeting whose audio is still on this device is not stuck, it is
        waiting — on a connection, not on a finalize that got lost. Failing it
        after ten minutes offline would put "Failed" over a meeting that is
        doing exactly what it should.
      */
      if (this.audioHeld(record.session.id)) continue;
      /*
        Nor is one the desktop shell is holding. Its outbox sends the finalize
        on its own timer and every drain here asks it again, so the path
        arrives when the note lands. Failing it would draw "Not saved" over a
        meeting that is on its way, and a failed session is never asked again.
      */
      if (record.handedOver === true) continue;
      const outcome = checkFinalizeTimeout(record.session, at, { retriedAt: record.retriedAt ?? null });
      if (outcome.action === "none") continue;

      if (outcome.action === "retry") {
        /*
          `reopenFinalize`, not `retrySync`: a finalize the gateway accepted
          without a path has no `rejection` to clear, so `retrySync` returned
          the record untouched and this branch sent nothing at all. See that
          function's header — it is the bug that lost a meeting.
        */
        this.put(reopenFinalize({ ...record, retriedAt: at }), { immediate: true });
        continue;
      }

      this.apply(record.session.id, {
        type: "fail",
        at: new Date(at).toISOString(),
        reason: outcome.reason ?? "it did not finish saving in time",
      });
      const failed = this.find(record.session.id);
      if (failed !== undefined) this.put(retrySync(failed), { immediate: true });
    }
  }

  /** Forget a meeting on this device. The only path that destroys a recording. */
  async discard(this: MeetingsControllerShape, meetingId: string): Promise<void> {
    await discardRecording(this, meetingId);
  }

  /**
   * Close the stranded-meeting bar for this meeting's current problem.
   *
   * Hides the notice and nothing else: the meeting stays on the device, in the
   * list and on its own page, and a different problem brings the bar back.
   */
  dismissNotice(this: MeetingsControllerShape, meetingId: string): void {
    const record = this.find(meetingId);
    if (record === undefined) return;
    const landing = meetingLanding(record);
    if (landing === null) return;
    this.put({ ...record, noticeDismissed: landingKey(landing) }, { immediate: true });
  }

  /** Put a parked meeting back in the queue, at the person's request. */
  async retry(this: MeetingsControllerShape, meetingId: string): Promise<void> {
    const record = this.find(meetingId);
    if (record === undefined) return;
    if (record.session.state === "complete" && record.leftOver?.length) {
      await this.addLeftOver(record);
      return;
    }
    if (record.rejection?.code === "EDITED_COPY") {
      await this.healFinishedNotes();
      return;
    }
    this.put({ ...retrySync(record), reopened: undefined }, { immediate: true });
    await this.sync();
  }

  /**
   * Take a meeting recovery gave up on back to `finalizing`, at the person's
   * own request.
   *
   * **The other half of "retry once, then fail".** `recoverStaleFinalizes`
   * ends at a `failed` session with a reason on the badge, and
   * `MEETING_TRANSITIONS.failed` has allowed `failed -> finalizing` since a
   * partial recording had to be writable out — but nothing in this app ever
   * made that move, and `pendingSteps` only offers a `finalize` for a session
   * in `finalizing`. So without this method a stuck finalize that timed out
   * was not "failed until somebody retries", it was **never sent again**: a
   * phone that lost signal for twenty minutes after a meeting kept the words
   * somebody typed on the device permanently, behind a badge that said the
   * meeting had failed and no control that did anything about it.
   *
   * `end` is the event, exactly as `end()` folds it: it moves `failed ->
   * finalizing`, clears `failureReason` on the way through, and restamps
   * `endedAt` — which is also the clock `checkFinalizeTimeout` reads, so a
   * retry a person asked for gets its own full window rather than being
   * failed again on the next tick. `retriedAt` is cleared with it, for the
   * same reason `queueWrite` clears the desktop's copy: the one retry this
   * session had spent belongs to the attempt that failed, not to this one.
   *
   * **`acked.finalized` is cleared too, and that is the half without which
   * this method does nothing at all in the case it exists for.** The stuck
   * meeting the owner reported is a gateway that *accepted* a finalize and
   * never came back with a path — `sync.ts`'s "finalize accepted but no path
   * came back" branch — and that acknowledgement is exactly what stops
   * `pendingSteps` from offering the step again. Asking again is the whole
   * request being made here, and the protocol is idempotent by construction:
   * a second finalize on a session the gateway did write answers with the
   * note it already wrote.
   */
  async retryFinalize(this: MeetingsControllerShape, meetingId: string): Promise<void> {
    const record = this.find(meetingId);
    if (record === undefined || record.session.state !== "failed") return;
    this.apply(meetingId, { type: "end", at: this.nowIso() });
    const reopened = this.find(meetingId);
    if (reopened !== undefined) {
      this.put({ ...reopenFinalize(reopened), retriedAt: undefined }, { immediate: true });
    }
    await this.sync();
  }

  /** The person asked for the words the finished note was left without. A failure leaves everything as it was. */
  async addLeftOver(this: MeetingsControllerShape, record: MeetingRecord): Promise<void> {
    const config = this.config;
    const { id } = record.session;
    const writer = config && writerFor(config.gateway, record);
    if (!writer?.addLeftOver || !record.leftOver) return;
    const held = () => this.config === config && !this.discards.has(id) && this.find(id) !== undefined && !this.find(id)!.discarding;
    try {
      if (!(await writer.addLeftOver(record.destination, record.session, record.leftOver, held))) return;
    } catch (error) {
      console.warn(`meeting_left_over_failed meeting=${id} reason=${error instanceof Error ? error.message : "unknown"}`);
      return;
    }
    const current = this.find(id);
    if (!held() || !current) return;
    const { leftOver: _added, ...rest } = retrySync(current);
    this.put({ ...rest, noteChecked: true }, { immediate: true });
  }

  /* ------------------------------ healing notes ----------------------------- */

  /**
   * Check every finished meeting this device still holds against its note,
   * once, and add whatever the note lacks.
   *
   * The device keeps the whole transcript after the note is written, so a
   * note that came out short — another tab filed it early, a build with a bug
   * wrote part of it — is repaired the next time the app opens, rather than
   * only by somebody noticing. One at a time, after everything else
   * `configure` does, and never in the way of it: a failure is logged and the
   * record is asked about again on the next open. A resumed part is left
   * alone, because its words sit in the note behind a seam and a clock offset
   * this check does not read.
   */
  async healFinishedNotes(this: MeetingsControllerShape): Promise<void> {
    const config = this.config;
    const heal = config?.gateway.heal;
    if (config === null || heal === undefined) return;
    const due = this.snapshot.records.filter(
      (record) => !record.discarding &&
        record.session.state === "complete" &&
        record.session.notePath !== null &&
        record.continues === undefined &&
        record.leftOver === undefined &&
        record.noteChecked !== true,
    );
    for (const record of due) {
      if (this.config !== config || this.offlineNow) return;
      try {
        const verified = await heal.call(config.gateway, record.destination, record.session);
        if (verified === false || (record.rejection?.code === "EDITED_COPY" && verified !== true)) continue;
      } catch (error) {
        if (error instanceof MeetingGatewayError && error.message === MEETING_WRITE_SENTENCES.editedCopy) {
          if (this.config !== config) return;
          const current = this.find(record.session.id);
          if (current?.session === record.session && !current.rejection) {
            this.put(markSyncRejected(current, { code: "EDITED_COPY", message: error.message },
              config.now?.() ?? Date.now()), { immediate: true });
          }
          continue;
        }
        console.warn(
          `meeting_note_check_failed meeting=${record.session.id} reason=${error instanceof Error ? error.message : "unknown"}`,
        );
        continue;
      }
      if (this.config !== config) return;
      const current = this.find(record.session.id);
      if (current?.session === record.session) {
        const checked = current.rejection?.code === "EDITED_COPY" ? retrySync(current) : current;
        this.put({ ...checked, noteChecked: true }, { immediate: true });
      }
    }
    await letFinishedGo(this);
  }

  /* --------------------------------- sync --------------------------------- */

  /**
   * Ask for a drain, at most one every `SYNC_THROTTLE_MS`.
   *
   * What the app's "something changed, send it" effect calls. Everything that
   * changes a meeting changes it on a keystroke, so this is the only entry
   * point that is safe to call from a render-driven effect — see
   * `SYNC_THROTTLE_MS` for why it is a throttle rather than a debounce.
   */
  requestSync(this: MeetingsControllerShape): void {
    if (this.syncTimer !== null) return;
    const delay = this.config?.syncThrottleMs ?? SYNC_THROTTLE_MS;
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      void this.sync();
    }, delay);
  }

  /**
   * Send everything waiting.
   *
   * Guarded against overlapping runs rather than queued: two drains in flight
   * would each read the same records and send the same segments twice, which is
   * harmless by the protocol's idempotency and pointless against somebody's
   * request quota. The second caller gets the first one's outcome by watching
   * the snapshot.
   */
  async sync(this: MeetingsControllerShape): Promise<void> {
    const config = this.config;
    if (config === null || this.snapshot.syncing || !maySend(config.store)) return;
    const held = this.held;

    // A session that went stale while the app stayed open, caught on the same
    // schedule as everything else that reaches the gateway — not only on the
    // next `configure()`. See `recoverStaleFinalizes`'s own header.
    this.recoverStaleFinalizes(config.now?.() ?? Date.now());

    const waiting = this.snapshot.records.filter(
      (record) =>
        !record.discarding && !this.discards.has(record.session.id) && !isSynced(record) &&
        record.rejection === undefined &&
        /*
          HELD WHILE ITS AUDIO IS STILL ON THE DEVICE.

          Finalizing composes the note from the transcript this record holds,
          and a `complete` meeting refuses every segment after it
          (`acceptsTranscript`). So a meeting finalized with chunks still in
          the spool would be a note missing part of the meeting *for good*:
          the words would arrive, and be refused. The note waits instead, and
          the screen says what it is waiting for.
        */
        !(record.session.state === "finalizing" && this.audioHeld(record.session.id)) &&
        /*
          And held while `end()` is still waiting on the recorder's last sends,
          for the same reason one step earlier. `end()` calls `sync()` itself
          once the wait is over; a drain asked for by anything else in the
          meantime — the app's "something changed" effect fires on the `end`
          event itself — would otherwise write the note without the last
          seconds of the meeting, which is exactly what the wait is for.
        */
        this.snapshot.transcribing !== record.session.id,
    );
    if (waiting.length === 0) return;

    this.set({ ...this.snapshot, syncing: true });
    try {
      const drain = drainMeetings(waiting, {
        gateway: config.gateway,
        maySend: id => {
          const record = this.find(id);
          return held === this.held && !!record && !record.discarding && !this.discards.has(id);
        },
        now: () => config.now?.() ?? Date.now(),
        keepCheckpoint: async (meetingId, checkpoint) => {
          const record = this.find(meetingId);
          if (held !== this.held || !record || record.discarding) return;
          // A device that will not keep it still sends: the mark only matters if the app stops here.
          this.put({ ...record, checkpoint: checkpoint ?? undefined }, { immediate: false });
          this.cancelPersist(meetingId);
          await this.persist(this.find(meetingId)!);
        },
        keepLeftOver: async (meetingId, segmentIds) => {
          const record = this.find(meetingId);
          if (held !== this.held || !record || record.discarding) return false;
          this.put({ ...record, leftOver: [...segmentIds] }, { immediate: false });
          this.cancelPersist(meetingId);
          // A full browser may refuse this, and the note is finished all the same: what was typed may be in memory alone.
          await this.persist(this.find(meetingId)!);
          return held === this.held && this.find(meetingId)?.discarding === undefined && !this.discards.has(meetingId) && this.find(meetingId) !== undefined;
        },
        storedLeftOver: async (meetingId) => {
          const store = this.journalStores.get(meetingId) ?? config.store;
          return parseRecord(await store.get(meetingKey(config.workspaceId, meetingId)), config.workspaceId)?.leftOver;
        },
        onEvents: (meetingId, events) => {
          if (held !== this.held) return;
          for (const event of events) this.apply(meetingId, event);
        },
      });
      this.draining = drain;
      const { records } = await drain;
      /*
        Only the sync bookkeeping is written back, never the session.

        The drain works from the records it was handed, and `onEvents` has
        already folded the gateway's answer — a `written` with the note's path —
        through the reducer while it ran. Putting the whole returned record back
        would overwrite that with the pre-drain session, so a meeting would
        finish `finalizing` forever with the path it was just given thrown away.
        Measured: `meetingsController.test.ts`'s "the device is released and the
        note is written" is the test that caught it.
      */
      if (held !== this.held) return;
      for (const drained of records) {
        const existing = this.find(drained.session.id);
        if (!existing || existing.discarding) continue;
        const { handedOver: _wasHeld, ...current } = existing;
        this.put(
          {
            ...current,
            acked: drained.acked,
            // Judged against the meeting as it is now: words may have come in while the send was out.
            ...standingRefusal({ ...drained, session: current.session }),
            // Sync bookkeeping like the four above it: the gateway's answer
            // about the request this drain just made, not about the session.
            ...(drained.folderRejected === true ? { folderRejected: true as const } : {}),
            ...(drained.handedOver === true ? { handedOver: true as const } : {}),
            // Where the meeting was saved while recording, and when.
            checkpoint: drained.checkpoint,
            // Words its note was left without. Until the note is known to be finished, what the device named stands.
            reopened: drained.reopened,
            leftOver: drained.leftOver ?? (drained.acked.finalized ? undefined : current.leftOver),
          },
          { immediate: true },
        );
      }
    } finally {
      if (held === this.held) {
        this.draining = null;
        this.set({ ...this.snapshot, syncing: false });
      }
    }
  }

  /* ------------------------------ kept audio ------------------------------ */

  /**
   * Mirror the reachability hook in. Coming back is a drain.
   *
   * Two receivers and one call, on purpose: the snapshot is what the screens
   * read to say "offline — this is being kept on the phone", and the capture
   * module is what the recorder reads to decide whether to send a chunk now or
   * keep it. `useMeetingsSetup` calls this just after `useRecordingsHost` calls `setCaptureOffline`.
   */
  setOffline(this: MeetingsControllerShape, offline: boolean): void {
    const cameBack = this.offlineNow && !offline;
    this.offlineNow = offline;
    if (this.snapshot.offline !== offline) this.set({ ...this.snapshot, offline });
    if (!offline || recordings.unsent.worksOffline()) this.requestAudioDrain();
    if (cameBack) {
      this.removalTries = 0;
      void finishRemovals(this);
    }
  }

  /**
   * Send what the spool is holding for the meetings in this context.
   *
   * One pass at a time; a request made during a pass runs another after it,
   * because a chunk kept mid-pass was not in that pass's listing. A pass the
   * transcriber rate-limited comes back when it was told to. Never throws.
   */
  async drainAudio(this: MeetingsControllerShape): Promise<void> {
    if (this.audioDraining !== null) {
      this.audioAgain = true;
      return this.audioDraining;
    }
    const config = this.config;
    if (config === null || (this.snapshot.offline && !recordings.unsent.worksOffline() && !this.snapshot.records.some(r => r.localQueue))) return;
    const epoch = this.epoch;
    const run = (async () => {
      do {
        this.audioAgain = false;
        for (const record of this.snapshot.records) {
          if (record.discarding || !record.localQueue || isLive(record.session.state) || !acceptsTranscript(record.session.state)) continue;
          try { await replayLocalQueue(this, record); }
          catch { if (this.config === config) this.retryAudioAfter(15_000); }
        }
        const report = await recordings.unsent.send({
          recorder: config.recorder,
          markCloud: (id) => this.markCloud(id),
          owns: (meetingId) => {
            const projection = this.projections.get(meetingId);
            return !this.discards.has(meetingId) && !this.find(meetingId)?.discarding && projection !== undefined && acceptsTranscript(projection.session.state);
          },
          saved: (meetingId, chunk) => this.find(meetingId)?.savedChunks?.includes(chunk) === true,
          deliver: async (meetingId, segments, chunk) => {
            if (segments.length) this.apply(meetingId, { type: "segments", segments });
            await this.persistNow(meetingId, chunk);
          },
          mine: () => this.config === config && epoch === currentTypingEpoch() && maySend(config.store),
        }).catch(() => null);
        if (report === null || report.stoppedEarly) {
          // A transient fault can happen on a perfectly connected machine. No
          // foreground or network change is guaranteed to wake that last chunk.
          if (this.config === config && (!this.snapshot.offline || recordings.unsent.worksOffline())) {
            this.retryAudioAfter(report?.retryAfterMs ?? 15_000);
          }
          break;
        }
      } while (this.audioAgain && this.config === config);
    })();
    this.audioDraining = run;
    try {
      await run;
    } finally {
      this.audioDraining = null;
    }
    if (this.config !== config) {
      this.requestAudioDrain();
      return;
    }
    this.refreshAudio();
    /*
      A meeting whose last chunk just landed is no longer held, and its note
      can be written now rather than on the next keystroke that asks.
    */
    this.requestSync();
  }

  /** Whether this meeting's note is waiting on audio still on the device. */
  audioHeld(this: MeetingsControllerShape, meetingId: string): boolean {
    return !!this.find(meetingId)?.localQueue || (this.snapshot.audio[meetingId]?.waiting ?? 0) > 0;
  }

  requestAudioDrain(this: MeetingsControllerShape): void {
    if (this.config === null || this.audioRetryTimer !== null) return;
    void this.drainAudio();
  }

  retryAudioAfter(this: MeetingsControllerShape, ms: number): void {
    if (this.audioRetryTimer !== null) return;
    this.audioRetryTimer = setTimeout(() => {
      this.audioRetryTimer = null;
      this.requestAudioDrain();
    }, ms);
  }

  /** Re-read the counts, and publish only if they changed. */
  refreshAudio(this: MeetingsControllerShape): void {
    if (this.config === null) return;
    const next = recordings.unsent.counts(this.config.recorder);
    if (sameCounts(this.snapshot.audio, next)) return;
    this.set({ ...this.snapshot, audio: next });
  }

  /** A fallback upload requires the meeting to stop claiming device-only processing first. */
  async markCloud(this: MeetingsControllerShape, meetingId: string): Promise<void> {
    const record = this.find(meetingId);
    const projection = this.projections.get(meetingId);
    if (!record || !projection) throw Error("Meeting no longer open");
    if (record.session.transcription !== "cloud") {
      const session = { ...record.session, transcription: "cloud" as const };
      this.projections.set(meetingId, { ...projection, session });
      this.put({ ...record, session }, { immediate: true });
    }
    await this.persistNow(meetingId);
  }

  /** Write a record down now and wait for it: a spooled chunk's words, before it is let go. */
  async persistNow(this: MeetingsControllerShape, meetingId: string, chunkId?: string): Promise<void> {
    let record = this.find(meetingId);
    if (!record || record.discarding || this.discards.has(meetingId) || !acceptsTranscript(record.session.state)) throw new Error("Meeting unavailable");
    if (chunkId && !record.savedChunks?.includes(chunkId)) {
      record = { ...record, savedChunks: [...(record.savedChunks ?? []), chunkId] };
      this.put(record, { immediate: false });
    }
    this.cancelPersist(meetingId);
    const config = this.config;
    if (!config || !(await this.persist(record)) || config !== this.config ||
        (!config.visitor && !(this.journalStores.get(meetingId) ?? config.store).durable)) throw new Error("Transcript save failed");
  }
}
