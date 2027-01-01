/** Start, restore and stop a recording. See controller/shape.ts for the shared instance. */
import { errorWords } from "../../console/files/browser/errorWords";
import type { MeetingsControllerShape } from "./shape";
import { discardRecording, removalMarker } from "./discard";
import { letFinishedGo } from "./letGo";
import { bindRecorder } from "./bindRecorder";
import { gatewayFor } from "./account";
import { withDeadline } from "./deadline";
import { currentTypingEpoch } from "../../offline/epoch";
import type { AppRecorder } from "@context/sdk/recordings";
import { newMeetingId } from "../ids";
import { meetingKey, parseMeetingKey } from "../keys";
import { NOT_DURABLE_REASON, finishedElsewhere, verifyReleased, loadMeetings } from "../local";
import { emptyAck, type MeetingRecord } from "../record";
import { mayResume } from "../resume";
import { recordings } from "../recordings";
import { PROTOCOL_VERSION, type Attendee } from "../protocol";
import { can, hasNothingCaptured, isLive, seedProjection, transcriptionFor } from "../session";
import { type ConfigureInput, type StartInput, type ContinueInput, DRAIN_DEADLINE_MS, DEFAULT_EMPTY_REASON, RECORDING_ELSEWHERE, UNCONFIGURED } from "./types";

export class LifecycleMixin {
  /* ------------------------------- lifecycle ------------------------------ */

  /**
   * Point the controller at a context and read what is already on the device.
   *
   * Re-configuring for the *same* workspace is a no-op rather than a reload:
   * every screen in this feature calls it on mount, and re-reading the store
   * because somebody navigated between two of them would drop the live
   * session's projection on the floor.
   *
   * **A recording keeps the recorder it started with**, which is the half that
   * was missing. See `retainedRecorder`.
   */
  async configure(this: MeetingsControllerShape, asked: ConfigureInput): Promise<void> {
    const input = { ...asked, gateway: gatewayFor(asked.gateway, asked.store) };
    if (this.config !== null && this.config.store.filed?.account() !== input.store.filed?.account()) {
      this.leaveAccount({ keep: true });
    }
    // A meeting keeps its workspace while it records: a switch dropped its projections, and the running
    // recorder's words with them, so it waits for `end()` (docs/decisions/meetings.md, 2026-12-01).
    if (this.config !== null && this.config.workspaceId !== input.workspaceId && this.snapshot.live !== null) {
      this.deferredConfigure = input;
      return;
    }
    this.deferredConfigure = null;
    if (this.config?.workspaceId === input.workspaceId) {
      this.config = { ...input, recorder: this.retainedRecorder(input.recorder) };
      const current = this.config;
      if (this.snapshot.status !== "ready") return;
      const foreignIds = [...(this.snapshot.foreignIds ?? [])];
      if (foreignIds.length) {
        try {
          const stores = new Set([...foreignIds.map(id => this.journalStores.get(id) ?? input.store), input.store]);
          for (const store of stores) for (const key of await store.keys()) {
            if (current !== this.config) return;
            const parsed = parseMeetingKey(key);
            if (parsed?.workspaceId === input.workspaceId && !this.find(parsed.meetingId) &&
                !foreignIds.includes(parsed.meetingId)) {
              foreignIds.push(parsed.meetingId);
              this.journalStores.set(parsed.meetingId, store);
            }
          }
        } catch { return; }
        if (current !== this.config) return;
      }
      const finished = foreignIds.length ? await finishedElsewhere(input.workspaceId, foreignIds,
        id => this.journalStores.get(id) ?? input.store) : [];
      if (current !== this.config) return;
      const canContinue = !!finished && !this.snapshot.unreadable && input.gateway.canContinue === true;
      if (this.snapshot.canContinue !== canContinue || foreignIds.length) {
        this.set({ ...this.snapshot, canContinue, foreignIds: finished ? [] : foreignIds,
          records: finished?.length ? [...finished, ...this.snapshot.records] : this.snapshot.records });
      }
      return;
    }

    this.journalStores.clear();
    this.held += 1;
    this.config = { ...input };
    this.epoch = currentTypingEpoch();
    this.projections.clear();
    this.activityControlTokens.clear();
    this.audioOff?.();
    this.audioOff = recordings.unsent.onChange(() => {
      this.refreshAudio();
      this.requestAudioDrain();
    });
    this.set({
      ...UNCONFIGURED,
      workspaceId: input.workspaceId,
      status: "loading",
      capture: input.recorder.capability,
      offline: this.offlineNow,
      canContinue: false,
    });

    const held = this.held;
    const loaded = await loadMeetings(input.store, input.workspaceId);
    const elsewhere = await recordings.tabs.elsewhere();
    if (held !== this.held) return;
    const removing = new Map([...this.pendingRemoval].filter(([, item]) =>
      item.epoch === this.epoch && item.record.workspaceId === input.workspaceId &&
      item.account === input.store.filed?.account()));
    for (const record of loaded.records) {
      const retry = this.removalIds.get(record.session.id);
      if (retry?.workspace === input.workspaceId && retry.account === input.store.filed?.account())
        removing.set(record.session.id, { record: removalMarker(record, Date.now()), store: input.store, epoch: this.epoch });
    }
    loaded.records = loaded.records.filter(r => !removing.has(r.session.id));
    // A foreign recording is owned by its tab. Never put a writable copy in
    // this controller, where an old acknowledgement could resurrect a discard.
    const { records, unreadable } = await verifyReleased(input.store, input.workspaceId, loaded, elsewhere);
    for (const item of removing.values()) records.push(item.record);
    const foreignIds = loaded.records.map(r => r.session.id).filter(id => elsewhere.has(id));
    const durable = input.store.durable && !records.some(record =>
      input.store.transient?.(meetingKey(input.workspaceId, record.session.id)));
    if (held !== this.held) return;
    for (const id of foreignIds) this.journalStores.set(id, input.store);
    // Use the same leases for recovery and the audio scan. A second query
    // could see a released lease after skipping that meeting's pending audio.
    let unavailable = false;
    if (!input.visitor) {
      try {
        await recordings.unsent.restore(elsewhere);
      } catch {
        unavailable = true;
        console.warn("meeting_audio_index_unavailable");
      }
    }
    if (held !== this.held) return;
    // An unavailable audio index is not evidence that a recording was empty.
    // Hold only records that might still need their audio, leaving New available.
    const pending = unavailable ? records.filter((r) => isLive(r.session.state) || r.session.state === "finalizing" || r.session.state === "idle") : [];
    const ready = pending.length ? records.filter((r) => !pending.includes(r)) : records;
    if (pending.length) {
      const epoch = this.epoch;
      const current = () => held === this.held && this.config?.workspaceId === input.workspaceId && epoch === currentTypingEpoch();
      const retry = async () => {
        if (!current()) return;
        try {
          const leased = await recordings.tabs.elsewhere();
          await recordings.unsent.restore(leased);
          if (!current()) return;
          const others = new Set(leased);
          for (const record of this.snapshot.records) others.add(record.session.id);
          // Another tab may have finished since the original read.
          const fresh = await loadMeetings(input.store, input.workspaceId);
          if (!current()) return;
          const ids = new Set(pending.map((r) => r.session.id));
          const recovered = fresh.records.filter((r) => ids.has(r.session.id) && !others.has(r.session.id));
          for (const record of recovered) {
            this.journalStores.set(record.session.id, input.store);
            if (record.discarding) continue;
            this.projections.set(record.session.id, { session: record.session, runningSince: record.runningSince });
          }
          this.set({ ...this.snapshot, audio: recordings.unsent.counts(input.recorder), records: [...this.snapshot.records, ...recovered] });
          this.recoverInterruptedRecordings(undefined, others);
          this.requestAudioDrain();
          this.requestSync();
        } catch {
          if (current()) setTimeout(() => void retry(), 15_000);
        }
      };
      setTimeout(() => void retry(), 5_000);
    }
    for (const record of ready) {
      this.journalStores.set(record.session.id, removing.get(record.session.id)?.store ?? input.store);
      if (record.discarding) continue;
      this.projections.set(record.session.id, {
        session: record.session,
        runningSince: record.runningSince,
      });
    }

    this.set({
      ...this.snapshot,
      status: "ready",
      foreignIds,
      canContinue: !pending.length && !unreadable && !foreignIds.length && this.config?.gateway.canContinue === true,
      audio: recordings.unsent.counts(input.recorder),
      records: ready,
      live: ready.find((record) => isLive(record.session.state)) ?? null,
      unreadable,
      durable,
      durabilityReason: durable ? null : NOT_DURABLE_REASON,
      capture: input.recorder.capability,
    });

    // Recover the verified journals before exposing a new start to another task.
    this.recoverInterruptedRecordings(undefined, elsewhere);
    // A previous process cannot own a recorder after launch; clear any stale
    // system surface left visible by an unclean termination.
    this.activity.reconcile(null);

    this.recoverStaleFinalizes();
    void this.healFinishedNotes().then(() => letFinishedGo(this));
    this.requestAudioDrain();
    for (const record of ready) {
      if (record.discarding) await discardRecording(this, record.session.id, "again");
      if (held !== this.held) return;
    }
  }

  /** Keep the recorder that owns the active microphone through remounts. */
  retainedRecorder(this: MeetingsControllerShape, incoming: AppRecorder): AppRecorder {
    const current = this.config?.recorder;
    if (current === undefined || current === incoming) return incoming;
    return this.snapshot.live === null ? incoming : current;
  }

  /** Forget the configuration, for a sign-out or a context switch. */
  reset(this: MeetingsControllerShape): void {
    this.journalStores.clear();
    this.held += 1;
    const activityMeetingId = this.snapshot.live?.session.id ?? null;
    this.deferredConfigure = null;
    this.detachRecorder();
    this.audioOff?.();
    this.audioOff = null;
    if (this.audioRetryTimer !== null) clearTimeout(this.audioRetryTimer);
    this.audioRetryTimer = null;
    if (this.removalTimer !== null) clearTimeout(this.removalTimer);
    this.removalTimer = null;
    this.removalTries = 0;
    this.audioAgain = false;
    for (const timer of this.persistTimers.values()) clearTimeout(timer);
    this.persistTimers.clear();
    if (this.syncTimer !== null) clearTimeout(this.syncTimer);
    this.syncTimer = null;
    this.projections.clear();
    this.activityControlTokens.clear();
    this.config = null;
    this.set({ ...UNCONFIGURED, offline: this.offlineNow });
    if (activityMeetingId !== null) {
      this.activityControlTokens.delete(activityMeetingId);
      this.activity.end(activityMeetingId);
    }
    this.activity.reconcile(null);
  }

  /* ------------------------------- recording ------------------------------ */

  /** Persist before opening the recorder so a refused mic still leaves a notepad. */
  async start(this: MeetingsControllerShape, input: StartInput): Promise<string> {
    if (this.stoppingDiscard) {
      const generation = this.held;
      await this.stoppingDiscard;
      if (generation !== this.held || this.snapshot.live) throw Error("Meeting changed");
    }
    if (this.snapshot.status !== "ready") throw Error("Meeting storage is loading");
    const config = this.require();
    if (this.snapshot.foreignIds?.length) {
      const ids = this.snapshot.foreignIds;
      const locked = await recordings.tabs.elsewhere(ids);
      const finished = await finishedElsewhere(config.workspaceId, ids.filter(id => locked.has(id)),
        id => this.journalStores.get(id) ?? config.store);
      if (config !== this.config || this.snapshot.live || !finished)
        throw Error(RECORDING_ELSEWHERE);
    }
    const noStorage = !input.typedOnly && !config.visitor && config.recorder.requiresDurableStore && !config.store.durable;
    if (noStorage) input = { ...input, typedOnly: true };
    const now = config.now?.() ?? Date.now();
    const at = new Date(now).toISOString();
    const id = newMeetingId(config.randomBytes);
    this.journalStores.set(id, config.store);

    const projection = seedProjection({
      id,
      title: input.title,
      startedAt: at,
      source: input.source ?? { kind: "unknown" },
      device: config.device,
      attendees: withSelf(input.attendees, config.selfName?.() ?? null),
      /*
        Taken from the recorder this build has, at the one moment a session is
        built, so the note that lands in somebody's bucket says how it was made.
        It names the engine that is about to run rather than the one that turned
        out to produce words: a recorder that ships audio to a service and then
        fails still shipped it, and a note that said `none` because nothing came
        back would be wrong in the only direction that matters.
      */
      transcription: transcriptionFor(input.typedOnly ? "nowhere" : config.recorder.capability.transcribesAt),
      version: PROTOCOL_VERSION,
    });
    this.projections.set(id, projection);

    const record: MeetingRecord = {
      version: 1,
      workspaceId: config.workspaceId,
      session: projection.session,
      /*
        Written down with the meeting, at the one moment somebody said it, and
        never read back off a screen afterwards — the same rule `transcription`
        follows two lines up. Finalize is minutes later and possibly a process
        later, by which time the sheet that asked is gone.
      */
      destination: input.destination ?? (input.continues ? null : config.defaultDestination?.() ?? null),
      ...(input.typedOnly ? { typedOnly: true as const } : {}),
      ...(input.continues === undefined ? {} : { continues: input.continues }),
      acked: emptyAck(),
      runningSince: null,
      updatedAt: now,
      attempts: 0,
    };
    this.put(record, { immediate: true });
    // Held until End, so another tab of this browser does not end it for us.
    recordings.tabs.hold(id);

    this.apply(id, { type: "start", at });
    this.set({
      ...this.snapshot,
      captureError: noStorage ? "Recording needs device storage. You can still type notes." : null,
      typedOnly: input.typedOnly === true || !config.recorder.capability.audio,
      backgroundCaptureWarning: null,
      callAudioWarning: null,
      callAudioNote: null,
    });

    if (input.typedOnly) return id;

    // Install failure reporting before opening the recorder: an audio backend
    // may synchronously downgrade background capture during `start()`.
    this.listenToRecorder(id);

    try {
      /*
        The meeting's own id goes to the recorder, and it is the only thing in
        this call that is not the person's choice.

        Every recorder mints its chunk ids from it, since a chunk id that names
        no meeting is a segment the identity guard
        (`assertSegmentsAddressed`/`foreignSegmentSessions`) cannot tell apart
        from a foreign one, which is what let a leaked recorder subscription
        contaminate a note undetected. `notesOnlyRecorder` and `fakeRecorder`
        still ignore it — one captures nothing, and the other only records what
        it was asked for. The desktop shell also queues writes in another
        process keyed by session, so a capture started under any other name
        would be a second meeting in somebody's bucket.
      */
      await config.recorder.start({
        sessionId: id,
        visitor: config.visitor,
        bindLocalQueue: async key => {
          const target = this.find(id);
          if (!target || this.config !== config || target.workspaceId !== config.workspaceId) throw Error("Recording changed");
          if (!config.store.durable) throw Error("Recording needs device storage");
          this.put({ ...target, localQueue: key }, { immediate: false });
          try { await this.persistNow(id); }
          catch (error) {
            const latest = this.find(id);
            if (this.config === config && latest?.localQueue === key) {
              this.put({ ...latest, localQueue: undefined }, { immediate: true });
            }
            throw error;
          }
        },
        persistTranscript: chunk => this.persistNow(id, chunk),
        markCloud: () => this.markCloud(id),
        /*
          Absent means "whatever this build can take", which is the machine's
          own audio wherever the recorder offers it. There was a setting to
          turn it off, and people who did recorded one side of their calls; it
          is gone (Dev2, 2026-10-01). A caller may still say no, which only
          tests do.
        */
        systemAudio: input.systemAudio ?? config.recorder.capability.systemAudio,
      });
      // Show native recording chrome only after an audio recorder really opens.
      if (
        config.recorder.capability.audio &&
        config.recorder.state === "recording" &&
        this.snapshot.backgroundCaptureWarning === null
      ) this.updateMeetingActivity(id);
    } catch (error) {
      /*
        The session stays `recording` and the reason goes on the *snapshot*.
        Moving it to `failed` and straight back — the first version of this —
        was worse in both directions: the reducer clears `failureReason` on the
        way back to `recording`, so the sentence was lost one line after it was
        written, and while it existed the meeting was marked as having failed
        when nothing about the meeting had.

        A refused microphone is a fact about this phone. The notepad is the
        product, so it keeps running and the screen says what is not being
        captured.
      */
      this.set({
        ...this.snapshot,
        typedOnly: true,
        captureError: errorWords(error, "The recorder would not start."),
      });
    }

    return id;
  }

  /**
   * Pick a stopped meeting back up: record a new part that is added to its note.
   *
   * A part is an ordinary recording in every way but where it lands, so this
   * is `start` with a continuation on the record — the recorder, the notepad,
   * the lock screen and the queue do not know the difference, and the writer
   * is the only thing that does (`MeetingsGateway.finalize`'s `continues`).
   * The first part is not reopened: `complete` stays terminal.
   *
   * Refused, with `null`, wherever `mayResume` says no — something is already
   * recording, a part of this meeting has not landed yet, or this device's
   * writer cannot add to a note. The surfaces ask the same question before
   * they draw the offer; this is the answer holding when two presses race.
   */
  async continueMeeting(this: MeetingsControllerShape, input: ContinueInput): Promise<string | null> {
    if (
      !mayResume({
        records: this.snapshot.records,
        live: this.snapshot.live,
        canContinue: this.snapshot.canContinue,
        meetingId: input.continues.meetingId,
      })
    ) {
      return null;
    }
    if (input.destination !== null && this.config?.onAComputer?.(input.destination.contextSlug)) return null;
    return this.start({
      title: input.title,
      destination: input.destination ?? undefined,
      continues: input.continues,
    });
  }

  /**
   * Ask for the call's audio again, from the warning's button.
   *
   * Must run inside the press: the recorder opens the browser's picker, which
   * needs the press's activation, so nothing is awaited before it is asked.
   * The warning clears only once the call's audio is actually in the
   * recording; a refusal leaves it up, reworded by the recorder's own report.
   */
  async shareCallAudio(this: MeetingsControllerShape): Promise<boolean> {
    const recorder = this.config?.recorder;
    if (recorder?.shareSystemAudio === undefined || this.snapshot.live === null) return false;
    let shared = false;
    try {
      shared = await recorder.shareSystemAudio();
    } catch {
      shared = false;
    }
    if (shared) this.set({ ...this.snapshot, callAudioWarning: null, callAudioNote: null });
    return shared;
  }

  async pause(this: MeetingsControllerShape): Promise<void> {
    const live = this.snapshot.live;
    if (live === null || !can(live.session.state, "paused")) return;
    const recorder = this.require().recorder;
    try {
      await recorder.pause();
    } catch {
      this.invalidateMeetingActivity(live.session.id);
      return;
    }
    if (recorder.state !== "paused") {
      this.invalidateMeetingActivity(live.session.id);
      return;
    }
    this.apply(live.session.id, { type: "pause", at: this.nowIso() });
    this.updateMeetingActivity(live.session.id);
  }

  async resume(this: MeetingsControllerShape): Promise<void> {
    const live = this.snapshot.live;
    if (live === null || !can(live.session.state, "recording")) return;
    const recorder = this.require().recorder;
    try {
      await recorder.resume();
    } catch {
      this.invalidateMeetingActivity(live.session.id);
      return;
    }
    if (recorder.state !== "recording") {
      this.invalidateMeetingActivity(live.session.id);
      return;
    }
    this.apply(live.session.id, { type: "resume", at: this.nowIso() });
    this.updateMeetingActivity(live.session.id);
  }

  /**
   * End the meeting: stop the device, move to `finalizing`, and try to sync.
   *
   * The recorder is stopped **first and unconditionally**, before any state
   * check. A session whose state machine says it cannot end — a bug, or a
   * double press racing itself — must not leave the microphone open; on iOS
   * that is a red bar across somebody's status bar after they thought they had
   * finished.
   *
   * ## A session with nothing in it is never sent to sync
   *
   * The owner's own bug report: a refused microphone left four empty notes in
   * the bucket, one per attempt — "0 min, typed session", no transcript, no
   * typed notes. `hasNothingCaptured` is checked right here, on the device,
   * before `sync()` ever gets a chance to ask a gateway to finalize: there is
   * no request worth making for a session that has nothing in it, on either
   * writer this app holds (`createConvexGateway` writes nothing for it either,
   * defensively, in case this check is ever bypassed — see its own header).
   *
   * `captureError` is the device-local reason a recorder never got going — a
   * refused microphone, a device already in use — and it is exactly the fact
   * `MeetingSession.emptyReason` exists to carry once a meeting has nothing
   * else in it. Absent, a generic sentence takes its place rather than an
   * empty string.
   *
   * ## The wait is announced before it starts, not explained after it
   *
   * `recorder.stop()` is the slow line here and it is slow on purpose — it
   * drains the last chunk so the end of the meeting is in the note rather than
   * arriving after the first sync. Until this method published
   * `snapshot.ending`, every screen went on drawing a live recording with a
   * running clock for the whole of that drain, which is how a deliberate
   * few-second wait reads as a button that did nothing. See the field.
   *
   * Set **before** the await and cleared in a `finally` that also covers the
   * fold, so two things hold: the flag does not clear one tick *before* the
   * session leaves `recording` — which would flash the live screen back to a
   * running clock on the way to the note — and nothing thrown out of that body
   * can leave the app saying a meeting is ending forever, with End and Pause
   * both refused. The second is belt and braces rather than a live path:
   * `stopAndFold` swallows the recorder's own failure where it happens, which
   * is why the check for it sabotages the *clear* rather than the `finally`.
   *
   * The `await this.sync()` is deliberately outside it. By then the session is
   * `finalizing` and `MeetingPage` is drawn, and that screen already says
   * what the drain is doing in its own words; holding "Ending…" over a network
   * round trip would be a second, worse answer to a question already answered.
   */
  async end(this: MeetingsControllerShape): Promise<void> {
    const config = this.require();
    const activityMeetingId = this.snapshot.live?.session.id ?? null;
    if (activityMeetingId !== null) this.setEnding(activityMeetingId);
    try {
      await this.stopAndFold(config, activityMeetingId);
    } finally {
      this.setEnding(null);
    }
    /*
      THE MEETING HAS ENDED BY HERE, AND THE SLOW PART IS AFTER IT.

      `stop()` resolves once the microphone is back and the audio is off the
      device; `drain()` waits for what is still being transcribed. They used to
      be one call, and the whole of it ran before the fold above — so a session
      stayed `recording` for as long as a transcription took. The person got
      the live screen, a running clock and a microphone chip over a meeting
      they had finished: *"the post processing step was just really slow… the
      countdown doesn't stop."*

      Ordered this way the wait is unchanged in length and completely different
      to sit through: `stopAndFold` has already moved the session to
      `finalizing`, so `[id].tsx` is drawing `MeetingPage` and that screen
      says what is outstanding in its own words.

      **Before `sync()`, and that is the reason the wait exists at all.** The
      finalize composes the note from the transcript this session holds, so a
      segment that arrives after it is a note missing the end of the meeting —
      usually the decision. Waiting here is what puts it in.
    */
    if (activityMeetingId !== null) this.setTranscribing(activityMeetingId);
    try {
      await withDeadline(
        config.recorder.drain?.() ?? Promise.resolve(),
        config.drainDeadlineMs ?? DRAIN_DEADLINE_MS,
      );
    } catch {
      /*
        A drain that fails is not a reason to refuse to file the meeting. What
        it means is that some audio never came back as words — and that audio
        is now in the spool, so the note waits for it (`audioHeld`) rather than
        being written without it.
      */
    } finally {
      /*
        AND ONLY NOW STOP LISTENING.

        This used to happen straight after `stop()`, before the wait — so every
        segment that came back *during* the wait was emitted to nobody, and the
        last seconds of a meeting, the ones this wait exists for, were dropped
        on the floor. It holds the listener until the wait is over. A send that
        answers later still is not lost either: the recorder sees nobody
        listening, leaves its chunk in the spool, and the drain below delivers
        it by the meeting id it carries.
      */
      if (this.listeningFor === activityMeetingId) this.detachRecorder();
      this.setTranscribing(null);
    }
    /*
      Not awaited. A pass over kept audio is paced by the transcription budget
      — minutes, for a meeting recorded offline — and `end()` is what the
      meeting's foot awaits before it navigates. The note does not need this to
      finish: `sync()` holds a meeting whose audio is still waiting, and the
      drain asks for a sync when it is done.
    */
    void this.drainAudio();
    await this.sync();
    const deferred = this.deferredConfigure;
    if (deferred !== null && this.snapshot.live === null) {
      this.deferredConfigure = null;
      await this.configure(deferred);
    }
  }

  /** `end()`'s body, split out so one `finally` covers all of it. */
  async stopAndFold(this: MeetingsControllerShape, 
    config: ConfigureInput,
    activityMeetingId: string | null,
  ): Promise<void> {
    const endedAt = this.nowIso(); // The press, not when the last audio was back.
    if (!this.snapshot.live?.typedOnly) await config.recorder.stop().catch(() => {
      // A recorder that will not stop is not a reason to refuse to end a
      // meeting. It is reported through `onError`, which is already wired.
    });
    if (activityMeetingId !== null) {
      this.activityControlTokens.delete(activityMeetingId);
      this.activity.end(activityMeetingId);
    }
    /*
      The listener is **not** detached here any more; `end()` does it once the
      recorder's wait is over. The recorder on a Mac detaches from the shell
      after the stop for the reason this used to give — the last segments are
      emitted while the input is closing — and the phone's last segments arrive
      later still, after the stop, while `drain()` waits on them. A start of the
      next meeting in that window replaces the listener anyway
      (`listenToRecorder`), so the window between two meetings is still never
      one with two listeners.

      With nothing live there is nothing to wait for, so nothing to keep a
      listener for either.
    */
    if (activityMeetingId === null) this.detachRecorder();

    const live = this.snapshot.live;
    if (live === null) return;
    this.apply(live.session.id, { type: "end", at: endedAt });
    recordings.tabs.release(live.session.id);

    /*
      Audio still on the phone is something captured. A meeting recorded
      entirely offline has no transcript and, often, no typed notes at this
      moment — and `empty` is terminal, so calling it empty here would refuse
      every word its audio later comes back as. Re-read now rather than trusted
      to the last notification: the recorder's stop has just kept its last
      chunks, and the announcement of that is a microtask behind.
    */
    this.refreshAudio();
    const ended = this.find(live.session.id);
    if (
      ended &&
      hasNothingCaptured(ended.session) && !ended.localQueue &&
      (this.snapshot.audio[live.session.id]?.kept ?? 0) + (config.recorder.heldPieces?.() ?? 0) === 0
    ) {
      this.apply(live.session.id, {
        type: "empty",
        at: endedAt,
        reason: this.snapshot.captureError ?? DEFAULT_EMPTY_REASON,
      });
    }

    this.flush(live.session.id);
  }

  listenToRecorder(this: MeetingsControllerShape, meetingId: string): void {
    bindRecorder(this, meetingId);
  }

  /** Stop listening to the recorder. Safe to call when nothing is attached. */
  detachRecorder(this: MeetingsControllerShape): void {
    const offs = this.recorderOff;
    this.recorderOff = [];
    this.listeningFor = null;
    for (const off of offs) {
      try {
        off();
      } catch {
        // A recorder that throws on unsubscribe is a recorder bug, and it must
        // not stop the next meeting from starting.
      }
    }
  }
}

/**
 * The attendees a meeting starts with, plus the person recording it.
 *
 * Their row is what lets a two-sided call's transcript say whose voice the
 * microphone heard (see `ConfigureInput.selfName`). Not added twice when the
 * caller already named them, and never with an empty name.
 */
export function withSelf(attendees: Attendee[] | undefined, name: string | null): Attendee[] | undefined {
  const label = name?.replace(/\s+/g, " ").trim() ?? "";
  const list = attendees ?? [];
  if (label === "" || list.some((attendee) => attendee.self === true)) return attendees;
  return [{ name: label, self: true }, ...list];
}
