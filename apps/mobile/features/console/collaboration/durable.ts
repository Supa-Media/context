import * as Y from "yjs";
import { scopedKeyFor } from "../../offline/keys";
import { openStore } from "../../offline/store";
import { createSharedDoc, fromBase64, toBase64, type SharedDoc } from "../presence/sharedDoc";
import { applyTextDiff, applyTextEdits } from "./textEdits";
import { DRAFT_WAIT_MS, documentIdOf, draftFromLegacy, holdsDocument, isSnapshotOf } from "./offlineDraft";
import { closeNote, endLive, openNote, setLive } from "./noteLease";
import { authorized } from "./mintFor";
import { maySend } from "../../offline/filed";
import { captureQueuedRecovery } from "./queuedRecovery";
import { emptyRecord, isOfAnother, layHeldOverStored, readStoredRecord, recordAfter, supersededKey, type NoteNow, type Persisted } from "./record";
import { isRetryable, isRevoked, isSyncRefused, isTurnedDown, isUnavailable } from "./refusals";
import { mergeTyping, UnseenWords } from "./unseenWords";
import { applyLiveUpdate, applyNativeUpdate, applyVersionedSnapshot } from "./snapshotEdits";

export { textEdits } from "./textEdits";
export { keepsEveryWord } from "./offlineDraft";

import type { CollaborationResponse, CollaborationTransport, DurableCollaboration, DurableControllerOptions, DurableStatus, LiveUpdate, Unsynced } from "./durableContract";
export type { CollaborationResponse, CollaborationTransport, DurableCollaboration, DurableControllerOptions, DurableStatus, LiveUpdate, Unsynced } from "./durableContract";

const RETRIES = [500, 1500, 5000];

/** The longest a rename may keep a note's typing from being sent. */
const HOLD_LIMIT_MS = 30_000;

/**
 * A small durable client for one note. It stores the CRDT identity and update
 * queue, never a competing full-file draft. Each HTTP write mints a fresh
 * grant, and a response can only settle the updates included in that request.
 */

export class DurableCollaborationController {
  private options: DurableControllerOptions;
  private readonly store: ReturnType<typeof openStore>;
  private key: string;
  private readonly now: () => number;
  private readonly doc: SharedDoc;
  private record = emptyRecord();
  private readyState = false;
  /** Whether this note may take typing before it is ready; see `offlineDraft.ts`. */
  private draftable = false;
  private draftTimer: ReturnType<typeof setTimeout> | null = null;
  /** Whether the document holds anything from the server or the device's record, so a save keeps it. */
  private seeded = false;
  private statusState: DurableStatus = "loading";
  private persistChain: Promise<void> = Promise.resolve();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private repairTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** A rename of this note is on its way; see `hold`. */
  private held = false;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** Where the note is now, which `retarget` catches the writes up to. */
  private target: string;
  private flushing = false;
  private persistFailed = false;
  private reading: Promise<void> | null = null;
  private readAgain = false;
  private loading: Promise<void> | null = null;
  private readonly liveListeners = new Set<(frame: LiveUpdate) => void>();
  /** Whether `start` has read the record this device kept; see `persist`. */
  private loaded = false;
  private markLoaded = () => {};
  private readonly whenLoaded = new Promise<void>((done) => (this.markLoaded = done));
  /** The record this editor holds against a background send; see `noteLease.ts`. */
  private leased: string | null = null;
  /** Whether the last answer was sync turning requests away; see `isSyncRefused`. */
  private refused = false;
  private readonly unseen = new UnseenWords();
  /** Typed before this device's record was read, which then won over what the editor held: put in once ready. */
  private late: { from: string; text: string } | null = null;
  /** The note's text once an early draft was thrown away on a refusal; see `dropEarlyDraft`. */
  private refusedBase: string | null = null;
  /** Whether early typing has been enabled for this controller, on construction or when the flag answered. */
  private earlyTyping = false;
  /** Draft made this opening while online before authorization, and whether early typing was refused and discarded. */
  private draftedEarly = false;
  private discarded = false;

  constructor(options: DurableControllerOptions) {
    this.options = options;
    this.store = options.store ?? openStore();
    this.key = scopedKeyFor("collaboration", options.scope, options.workspaceId, options.path);
    this.now = options.now ?? Date.now;
    this.doc = createSharedDoc({ onLocalUpdateBytes: (update) => this.localUpdate(update) });
    this.target = options.path;
    Object.assign(this.doc, { notePath: () => this.target, placeOf: this.unseen.placeOf, heldFor: this.unseen.heldFor });
    // Typing the editor already holds, or is about to, on a note just shared under it:
    // taken as a draft from the start (`draftFromLegacy`), never held for a read.
    const sharedEtag = options.base?.().etag ?? null;
    const legacy = draftFromLegacy(options.legacyDraft, sharedEtag);
    if (legacy !== undefined) {
      this.record = { ...this.record, documentId: documentIdOf(legacy.baseEtag) ?? documentIdOf(sharedEtag), recovery: legacy };
      this.unseen.shows(legacy.desired);
    }
    if (legacy !== undefined || ((options.draftWaitMs === 0 || options.dropEarlyDraftOnRevoked === true) && this.mayDraft())) this.draftable = true;
    this.earlyTyping = options.dropEarlyDraftOnRevoked === true;
  }

  /** `notes.keep-early-typing` turned on after construction: take typing in place, never rebuilding the controller. */
  enableEarlyTyping(): void {
    if (this.stopped || this.earlyTyping) return;
    this.earlyTyping = true;
    this.options = { ...this.options, dropEarlyDraftOnRevoked: true };
    if (this.statusState === "revoked") {
      // Refusal beat the flag answer: drop this opening's early draft, or a stored early one, now.
      void this.dropEarlyDraft().then(() => { if (!this.stopped) this.emit("revoked"); });
      return;
    }
    const kept = this.record.recovery;
    if (kept !== undefined && kept.early !== true && this.draftedEarly && this.options.online?.() !== false) {
      this.record.recovery = { ...kept, early: true };
      void this.persist();
    }
    const before = this.drafting();
    this.armDraft(true);
    if (!before && this.drafting()) this.emit(this.statusState);
  }

  /** Flag turned off while open: wait read-only for the connection as before. */
  disableEarlyTyping(): void {
    if (this.stopped || !this.earlyTyping) return;
    this.earlyTyping = false;
    this.options = { ...this.options, dropEarlyDraftOnRevoked: false };
    if (this.readyState || this.record.recovery !== undefined || this.options.draftWaitMs === 0 || !this.draftable) return;
    this.draftable = false;
    if (this.draftTimer !== null) clearTimeout(this.draftTimer);
    this.draftTimer = null;
    this.armDraft(false);
    this.emit(this.statusState);
  }

  get state(): DurableCollaboration {
    return {
      mode: "durable",
      // A controller stopped for a restart takes nothing more; its replacement reports when it can.
      ready: this.readyState && !this.stopped,
      status: this.statusState,
      pending: this.pendingCount(),
      etag: this.record.etag,
      documentId: this.record.documentId,
      text: this.shownText(),
      revision: this.doc.snapshot(),
      drafting: this.drafting(),
      ...this.unsynced(),
      ...(this.record.recovery === undefined ? {} : { recovery: this.record.recovery }),
      onUpdate: (documentId, update) => this.applyLocalUpdate(documentId, update),
      shared: this.doc,
      onChange: (text) => this.change(text),
      onVersionedChange: (text, base) => this.changeFromSnapshot(base, text),
      repair: () => void this.readRemote(),
      subscribeLiveUpdates: (listener) => this.subscribeLiveUpdates(listener),
      receiveLiveUpdate: (documentId, update) => this.receiveLiveUpdate(documentId, update),
    };
  }

  /** The note this controller writes to. */
  get path(): string {
    return this.options.path;
  }

  /**
   * Stop talking to the gateway while this note is being renamed.
   *
   * Typing goes on: it lands in the document and the queue as always, and is
   * kept on the device. It is not sent, and the note is not read, while the
   * gateway is moving it — a write or a read caught by the move is refused,
   * and a refused write used to end the queue in an error nothing retried.
   * `retarget` (the rename landed) or `release` (it was refused) sends it.
   */
  hold(): void {
    this.held = true;
    // A rename that never says how it ended must not keep this note's typing
    // on the device for good.
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(() => this.release(), HOLD_LIMIT_MS);
  }

  release(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    if (!this.held) return;
    this.held = false;
    // Straight away: what was typed during the rename has waited long enough.
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.scheduleFlush(0);
  }

  /**
   * The same note, at its new name: the same document, the same queue, the
   * same editor binding, now sent to `path`.
   *
   * **This is the fix for "I rename and start typing … it deletes everything
   * I typed already"** (owner, 2026-10-14). Rebuilding the controller for the
   * new path threw away what had not been sent yet, under the old path's
   * key, and the new one's first read put the bucket's older text over the
   * editor. The gateway moves a note's document with it (same id, same
   * history), so nothing about the document changes but where it is written.
   */
  /**
   * Say the new name now, before `retarget` moves the writes there.
   *
   * Called while the hook renders, because the editor decides whether to stay
   * in this room in its own effect, and a child's effects run before the
   * hook's: by then the document has to answer to the name the editor has.
   * Only a field: idempotent, and nothing is sent.
   */
  follow(path: string): void {
    this.target = path;
  }

  retarget(path: string): void {
    this.target = path;
    if (this.stopped || path === this.options.path) {
      this.release();
      return;
    }
    const from = this.key;
    this.options = { ...this.options, path };
    this.key = scopedKeyFor("collaboration", this.options.scope, this.options.workspaceId, path);
    if (this.leased !== null) {
      closeNote(this.leased);
      endLive(this.leased, this.answered);
      this.leased = this.key;
      void openNote(this.key);
      setLive(this.key, this.answered);
    }
    void this.persist().then((saved) => {
      if (saved) return this.store.remove(from).catch(() => {});
    });
    this.release();
    this.scheduleFlush(0);
  }

  changeForHook(text: string): void {
    this.change(text);
  }

  changeVersionedForHook(text: string, base: string): string | void {
    return this.changeFromSnapshot(base, text);
  }

  /**
   * Accept an update produced by the native WebView's Y.Doc. The document ID
   * is part of the message because a WebView can outlive a note navigation;
   * applying an update from the previous note would otherwise merge private
   * edits into the next generation. A non-remote origin sends it through the
   * same durable queue as web edits.
   */
  applyLocalUpdate(documentId: string, update: string): boolean {
    if (this.stopped || !this.readyState || this.statusState === "revoked") return false;
    if (this.record.documentId === null || documentId !== this.record.documentId) { this.emit("error"); return false; }
    if (applyNativeUpdate(this.doc, update)) return true;
    this.emit("error");
    return false;
  }

  repairForHook(): void {
    if (!this.loaded) { void this.load(); return; }
    if (this.record.recovery !== undefined) void this.replaceRecovery();
    else void this.readRemote();
  }

  /** A live receipt is not a bucket acknowledgment. Keep it recoverable locally. */
  receiveLiveUpdate(documentId: string, update: string): boolean {
    if (this.stopped || !this.readyState || this.statusState === "revoked" ||
        this.statusState === "unavailable" || documentId !== this.record.documentId) return false;
    const live = applyLiveUpdate(this.doc, update);
    if (live === null) return false;
    if (!live.changed) return true;
    // A writable peer can finish persisting an operation if its original
    // author closes. The same Yjs identities make those retries idempotent.
    // Read-only peers retain it but never publish it to the bucket.
    this.record.pending.push({ id: this.id(), update });
    const persisted = this.persist();
    this.emit("storing");
    this.options.onText(this.doc.markdown());
    void persisted.then((ok) => {
      if (ok && !this.stopped && this.statusState !== "revoked") this.emit("local");
    });
    this.scheduleFlush();
    return true;
  }

  subscribeLiveUpdates(listener: (frame: LiveUpdate) => void): () => void {
    this.liveListeners.add(listener);
    return () => { this.liveListeners.delete(listener); };
  }

  async start(): Promise<void> {
    if (this.options.background !== true) {
      this.leased = this.key;
      setLive(this.key, this.answered);
      await openNote(this.key);
    }
    await this.load();
  }

  /** Read the device record and lay what is held over it; a failed read is retried by repair. */
  private load(): Promise<void> {
    if (this.stopped || this.loaded) {
      if (this.stopped) this.markLoaded();
      return Promise.resolve();
    }
    if (this.loading !== null) return this.loading;
    this.loading = this.loadOnce().finally(() => { this.loading = null; });
    return this.loading;
  }

  private async loadOnce(): Promise<void> {
    const held = this.record;
    const read = await readStoredRecord(this.key, this.store);
    if (this.stopped) { this.markLoaded(); return; }
    if (read.failed) { // Unread record: keep what is held in memory and report it, never overwrite or send over it.
      this.markLoaded();
      if (this.statusState === "revoked" || this.statusState === "unavailable") return;
      this.persistFailed = true;
      this.emit("error");
      this.scheduleRepair();
      return;
    }
    if (this.statusState === "revoked" || this.statusState === "unavailable") { this.markLoaded(); return; }
    const laid = layHeldOverStored(read.raw, held);
    this.record = laid.record;
    if (laid.late !== null) this.late = laid.late;
    if (laid.clearEarly) this.draftedEarly = false;
    this.loaded = true;
    this.markLoaded();
    if (this.record.recovery !== undefined) {
      if (this.record.recovery !== laid.kept || laid.kept === held.recovery) await this.persist();
      this.readyState = false;
      // An offline draft from an earlier visit goes on taking typing.
      this.armDraft(true);
      let matched: Awaited<ReturnType<typeof captureQueuedRecovery>>;
      try {
        matched = await captureQueuedRecovery(this.store, this.options.workspaceId, this.options.path, () => this.record.recovery);
      } catch {
        matched = undefined;
      }
      if (!this.stopped && matched !== undefined && this.record.recovery === matched.recovery) {
        this.record.recovery = { ...matched.recovery, adopt: matched.adopt };
        await this.persist();
      }
      if (this.stopped) return;
      if (this.options.online?.() === false) this.emit("offline");
      else await this.replaceRecovery();
      this.scheduleRepair();
      return;
    }
    // Write the ownership marker before the first remote read. A crash or
    // reload during that read must leave the legacy full-file queue parked for
    // the next controller, rather than allowing a background drain to mint a
    // second set of Yjs IDs for the same draft.
    if (this.options.legacyDraft !== undefined && this.record.snapshot === "" && this.record.pending.length === 0 && this.record.documentId === null) {
      // Keep the empty snapshot sentinel intact so the authoritative response
      // remains the first Yjs content that can establish character IDs.
      try {
        await this.store.set(this.key, JSON.stringify(this.record));
      } catch {
        this.persistFailed = true;
        this.emit("error");
      }
    }
    if (holdsDocument(this.record.snapshot)) {
      this.applyServer(this.record.snapshot);
      this.readyState = true;
      this.unseen.leaves(this.options.base?.().text, this.doc.markdown());
      this.emit("local");
      this.options.onText(this.doc.markdown());
      this.putInLate();
    }
    // Nothing of the shared document on this device: the note takes typing
    // offline at once, and on a slow link once the read has had its moment.
    this.armDraft(this.options.online?.() === false);
    if (this.options.online?.() === false) {
      this.emit("offline");
    } else {
      await this.readRemote();
    }
    this.scheduleRepair();
  }

  stop(): void {
    this.halt();
    this.doc.destroy();
  }

  /** Resolves once every save this controller started has landed. */
  settled(): Promise<void> {
    return this.persistChain;
  }

  private halt(): void {
    this.stopped = true;
    if (this.leased !== null) {
      closeNote(this.leased);
      endLive(this.leased, this.answered);
    }
    this.leased = null;
    this.liveListeners.clear();
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    if (this.repairTimer !== null) clearTimeout(this.repairTimer);
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    if (this.draftTimer !== null) clearTimeout(this.draftTimer);
  }

  private applyServer(update: string): void {
    this.doc.applyRemote(update);
    this.seeded = true;
  }

  /**
   * The words this note is, for the editor. Before the shared document has
   * anything in it, that is the text the editor opened with, never the empty
   * document: a failed first read used to report `""`, and the editor drew
   * the note blank a moment after it opened.
   */
  private shownText(): string {
    return this.record.recovery?.desired ?? this.refusedBase ??
      (this.seeded ? this.doc.markdown() : this.options.base?.().text ?? this.options.initialText);
  }

  /**
   * On `401`/`403`, drop early typing from this opening or a stored early draft when the flag asked for it; older
   * offline, review and legacy drafts (including words merged from one before `start` loaded) keep revoked behaviour.
   */
  private async dropEarlyDraft(): Promise<void> {
    if (this.stopped || this.options.dropEarlyDraftOnRevoked !== true) return;
    const recovery = this.record.recovery;
    if (recovery === undefined || this.readyState || (recovery.early !== true && !this.draftedEarly)) return;
    this.statusState = "revoked";
    const base = recovery.baseline;
    // Clear on the device before memory: if the write fails the stored draft stays, so report it as kept, not discarded.
    const cleared: Persisted = { ...this.record, recovery: undefined };
    if (this.loaded && !(await this.persist(cleared, false))) return;
    if (this.stopped) return;
    this.record = cleared;
    this.late = null;
    this.draftedEarly = false;
    this.discarded = true;
    this.refusedBase = base;
    this.unseen.shows(base);
    this.options.onText(base);
  }

  /** Updates waiting for the bucket, an offline draft counted as one. */
  private pendingCount(): number {
    return this.record.pending.length + (this.record.recovery?.offline === true ? 1 : 0);
  }

  /** Set only while there are words to speak of; `refused` only while they are on the device and will go. */
  private unsynced(): { unsynced?: Unsynced } {
    if (this.discarded) return { unsynced: "discarded" };
    if (this.record.recovery === undefined && this.record.pending.length === 0) return {};
    if (this.statusState === "revoked" || this.options.canWrite?.() === false) return { unsynced: "revoked" };
    if (this.earlyTyping && !this.readyState && this.record.recovery !== undefined) {
      // Early typing that cannot reach the bucket says "Not saved", not "Saving soon".
      if (this.persistFailed) return { unsynced: "unstored" };
      if (this.statusState === "error") return { unsynced: "error" };
      if (!(this.refused && this.options.online?.() !== false) && this.statusState === "offline") return { unsynced: "offline" };
      if (this.statusState === "unavailable") return { unsynced: "unavailable" };
    }
    return this.refused && !this.persistFailed && this.options.online?.() !== false ? { unsynced: "refused" } : {};
  }

  /** Whether typing before the first read can become an offline draft: see `offlineDraft.ts`. */
  private mayDraft(): boolean {
    const kept = this.record.recovery;
    if (kept !== undefined && kept.offline !== true) return false;
    if ((kept === undefined && this.options.legacyDraft !== undefined) || this.options.canWrite?.() === false) return false;
    const documentId = documentIdOf(kept?.baseEtag ?? this.options.base?.().etag) ?? this.record.documentId;
    return documentId !== null && (this.record.documentId === null || this.record.documentId === documentId);
  }

  private drafting(): boolean {
    return this.draftable && this.mayDraft() && !this.readyState && !this.stopped &&
      this.statusState !== "revoked" && this.statusState !== "unavailable";
  }

  /** Take typing now, or once the first read has had `draftWaitMs`. */
  private armDraft(now: boolean): void {
    if (this.readyState || this.draftable || !this.mayDraft()) return;
    if (now) {
      if (this.draftTimer !== null) clearTimeout(this.draftTimer);
      this.draftTimer = null;
      this.draftable = true;
      return;
    }
    if (this.draftTimer !== null) return;
    this.draftTimer = setTimeout(() => {
      this.draftTimer = null;
      if (this.stopped || this.readyState || !this.mayDraft()) return;
      this.draftable = true;
      this.emit(this.statusState);
    }, this.options.draftWaitMs ?? DRAFT_WAIT_MS);
  }

  /**
   * Typing before the shared document is here: kept whole, against the
   * version it was typed on, and sent as a replacement when it can be.
   */
  private draft(text: string): void {
    // A key can land before the page is drawn read-only for the first read: taken now, never dropped (SUPA-455).
    if (!this.drafting()) this.armDraft(true);
    if (!this.drafting() || this.options.canWrite?.() === false) return;
    const kept = this.record.recovery;
    const base = this.options.base?.();
    if (kept === undefined ? base === undefined || text === base.text : text === kept.desired) return;
    if (kept === undefined) this.unseen.shows(text);
    else text = this.unseen.over(kept.desired, base?.text, text);
    const baseEtag = kept?.baseEtag ?? base?.etag ?? null;
    // A draft over a raw base (a note made offline, reread as shared) still keeps the
    // document id its shared version names; the replacement goes against the raw base.
    const documentId = documentIdOf(baseEtag) ?? (kept === undefined ? null : this.record.documentId);
    if (documentId === null) return;
    this.record.documentId ??= documentId;
    const online = this.options.online?.() !== false;
    if (kept === undefined) this.draftedEarly = online;
    const early = this.earlyTyping && online;
    this.record.recovery = kept === undefined
      ? { baseline: base!.text, desired: text, baseEtag, offline: true, ...(early ? { early: true as const } : {}) }
      : { ...kept, desired: text };
    const persisted = this.persist();
    this.emit("storing");
    this.options.onText(text);
    void persisted.then((ok) => {
      if (!ok || this.stopped || this.record.recovery?.desired !== text) return;
      if (this.options.online?.() === false) {
        this.emit("offline");
        return;
      }
      this.emit("local");
      this.scheduleDraftSend();
    });
  }

  private putInLate(): void {
    const late = this.late;
    this.late = null;
    if (late !== null) applyTextEdits(this.doc.text, mergeTyping(late.from, late.text, this.doc.markdown(), false).gained);
  }

  private scheduleDraftSend(): void {
    if (this.draftTimer !== null || this.stopped || this.held) return;
    this.draftTimer = setTimeout(() => {
      this.draftTimer = null;
      void this.readRemote();
    }, 600);
  }

  private id(): string {
    return `${this.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  private emit(status: DurableStatus, legacyAdopted?: { path: string; text: string; baseEtag: string }): void {
    const effective = this.persistFailed && status !== "revoked" ? "error" : status;
    this.statusState = effective;
    this.options.onState({
      status: effective,
      pending: this.pendingCount(),
      etag: this.record.etag,
      documentId: this.record.documentId,
      ready: this.readyState,
      drafting: this.drafting(),
      text: this.shownText(),
      ...this.unsynced(),
      ...(legacyAdopted === undefined ? {} : { legacyAdopted }),
      ...(this.record.recovery === undefined ? {} : { recovery: this.record.recovery }),
    });
  }

  private persist(record: Persisted = this.record, report = true): Promise<boolean> {
    // Not over the kept record before it is read: `start` lays what is held over it, then saves.
    if (!this.loaded) return Promise.resolve(false);
    // Only a document that holds something: see `holdsDocument`.
    if (this.seeded) record.snapshot = this.doc.snapshot();
    const value = JSON.stringify(record);
    const operation = this.persistChain.then(async () => {
      try {
        await this.store.set(this.key, value);
        this.persistFailed = false;
        return true;
      } catch {
        // The in-memory queue remains authoritative. The UI stays local/error
        // rather than claiming a restart can recover data that could not fit.
        this.persistFailed = true;
        if (report) this.emit("error");
        return false;
      }
    });
    this.persistChain = operation.then(() => undefined);
    return operation;
  }

  /** Retry an explicitly retained legacy draft through the gateway's exact-base replacement path. */
  private async replaceRecovery(): Promise<void> {
    const recovery = this.record.recovery;
    const documentId = this.record.documentId;
    if (recovery === undefined || !this.loaded) return;
    if (this.options.canWrite?.() === false) {
      // Kept, and not sent for somebody who may no longer write here; asked again by the repair.
      this.emit("local");
      return;
    }
    if (this.options.online?.() === false) {
      this.emit("offline");
      return;
    }
    if (documentId === null || recovery.baseEtag === undefined || recovery.baseEtag === null) {
      // There is no retained server base to compare against. Keep the desired
      // text visible and durable for a later explicit migration decision.
      this.emit("error");
      return;
    }
    const expectedBaseEtag = recovery.baseEtag;
    const text = recovery.sent ?? recovery.desired;
    try {
      if (recovery.sent === undefined) {
        // On the device before it goes: a reload must send the same text again.
        this.record.recovery = { ...recovery, sent: text };
        if (!(await this.persist())) {
          if (this.record.recovery !== undefined && this.record.recovery.sent === text) {
            this.record.recovery = { ...this.record.recovery, sent: undefined };
          }
          return;
        }
        if (this.stopped || this.isRevokedState()) return;
      }
      const response = await this.send({
        path: this.options.path,
        replacement: {
          expectedEtag: expectedBaseEtag,
          text,
          ...(recovery.offline === true && recovery.adopt === undefined ? { unseen: true } : {}),
        },
      });
      if (this.stopped || this.statusState === "revoked") return;
      if (response.documentId !== documentId) {
        this.emit("error");
        return;
      }
      if (response.update) this.applyServer(response.update);
      if (response.applied === false || response.pendingDependencies === true) {
        if (!(await this.persist())) return;
        this.emit("error");
        return;
      }
      // Clear recovery only after an authorized response for the exact same generation. A response from a recreated
      // note must never consume an old offline draft.
      const adopted = recovery;
      const now = this.record.recovery;
      // Two sends of one text can be out at once (`start` and a repair): the first answer settled it.
      if (now === undefined || now.sent !== text || now.baseEtag !== expectedBaseEtag) return;
      // The answer can hold somebody else's words, which no editor here has drawn yet.
      const { all, missing } = this.unseen.answered({ baseline: now.baseline, sent: text, answer: response.text, now: now.desired, shared: this.doc.text, again: now.again });
      this.record.documentId = response.documentId;
      this.record.etag = response.etag;
      if (now.desired !== text || missing) {
        // Typed while this was on its way, or not put in by the server: sent next, before the editor binds, merged into the
        // version that just answered. Sent as typed, it would read as deleting what that version gained (SUPA-368).
        this.record.recovery = { ...now, baseline: response.text, desired: all, baseEtag: response.etag, sent: undefined, again: missing || undefined };
        this.options.onText(all);
        if (!(await this.persist())) return;
        this.emit("syncing");
        void this.readRemote();
        return;
      }
      this.record.recovery = undefined;
      this.draftedEarly = false;
      this.readyState = true;
      this.options.onText(this.doc.markdown());
      if (!(await this.persist())) return;
      // An offline draft was never in the legacy queue, unless it began as the editor's own (`adopt`).
      this.emit(this.record.pending.length > 0 ? "syncing" : "saved", adopted.adopt !== undefined
        ? { path: this.options.path, ...adopted.adopt }
        : adopted.offline === true ? undefined : { path: this.options.path, text, baseEtag: expectedBaseEtag });
      this.scheduleFlush();
    } catch (error) {
      // Turned down, so the server does not hold it: the newest words go next.
      if (isTurnedDown(error) && this.record.recovery !== undefined) this.record.recovery = { ...this.record.recovery, sent: undefined };
      // A draft kept for an earlier note at this path names that note's
      // document, and the gateway refuses it; see whether the note was replaced.
      if (error instanceof Error && error.message === "409" && (await this.adoptIfReplaced())) return;
      if (isRevoked(error)) {
        await this.dropEarlyDraft();
        this.emit("revoked");
      } else if (isUnavailable(error)) this.emit("unavailable");
      else if (isRetryable(error) || this.refused) this.emit("offline");
      else this.emit("error");
    }
  }

  private change(text: string): void {
    if (this.stopped) return;
    if (!this.readyState) {
      this.draft(text);
      return;
    }
    const shared = this.doc.markdown();
    if (text !== shared) applyTextDiff(this.doc.text, shared, this.unseen.overShared(shared, text));
  }

  /** Derive an update from the exact rendered Yjs snapshot, then apply it to now. */
  private changeFromSnapshot(baseSnapshot: string, text: string): string | void {
    if (this.stopped) return;
    if (!this.readyState) {
      this.draft(text);
      return;
    }
    try {
      applyVersionedSnapshot(this.doc, baseSnapshot, text);
      return this.doc.snapshot();
    } catch {
      this.emit("error");
      return;
    }
  }

  private localUpdate(update: Uint8Array): void {
    if (this.stopped || !this.readyState) return;
    this.record.pending.push({ id: this.id(), update: toBase64(update) });
    const persisted = this.persist();
    this.emit("storing");
    void persisted.then((ok) => {
      if (ok && !this.stopped && this.statusState !== "revoked") {
        this.emit("local");
        if (this.record.documentId !== null && this.options.canWrite?.() !== false) {
          const frame = { documentId: this.record.documentId, update: toBase64(update) };
          for (const listener of this.liveListeners) {
            try { listener(frame); } catch { /* The durable queue still retries. */ }
          }
        }
      }
    });
    this.options.onText(this.doc.markdown());
    this.scheduleFlush();
  }

  private scheduleFlush(delay = 120): void {
    if (this.flushTimer !== null || this.stopped || this.held) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, delay);
  }

  /**
   * One read at a time. Focus, a reconnect and the periodic repair can all ask within the same second; one follow-up
   * read answers every caller that arrived while one was already in flight.
   */
  private async readRemote(): Promise<void> {
    if (!this.loaded) { await this.load(); return; }
    if (this.reading !== null) {
      this.readAgain = true;
      return this.reading;
    }
    this.reading = (async () => {
      try {
        do {
          this.readAgain = false;
          await this.readRemoteOnce();
        } while (this.readAgain && !this.stopped);
      } finally {
        this.reading = null;
      }
    })();
    return this.reading;
  }

  private async readRemoteOnce(): Promise<void> {
    if (this.stopped || this.held || this.statusState === "revoked") return;
    if (this.record.recovery !== undefined) {
      await this.replaceRecovery();
      return;
    }
    if (this.options.online?.() === false) {
      this.emit("offline");
      return;
    }
    try {
      const response = await this.send({
        path: this.options.path,
      });
      if (this.stopped || this.isRevokedState()) return;
      if (this.record.documentId !== null && response.documentId !== this.record.documentId) {
        await this.adoptGeneration(response);
        return;
      }
      if (this.record.recovery !== undefined) {
        // Typing began while this read was out (`draft`): it goes next, as a
        // replacement against the version it was typed on.
        this.readAgain = true;
        return;
      }
      this.record.documentId = response.documentId;
      // Only the server's Yjs update may establish IDs; response.text is presentation data and never seeds the CRDT.
      if (response.update) this.applyServer(response.update);
      // The page still shows the text it opened with, so a key typed next is an edit of that.
      if (!this.readyState) this.unseen.leaves(this.options.base?.().text, this.doc.markdown());
      const coldStart = this.record.snapshot === "" && this.record.pending.length === 0;
      this.readyState = true;
      if (coldStart && this.options.legacyDraft !== undefined) {
        // Even when the etag appears to match, the old full-file queue must
        // take the exact replacement path. Applying a local text diff would
        // mint new Yjs IDs and leave the stale outbox able to duplicate it.
        this.record.recovery = this.options.legacyDraft;
        this.readyState = false;
        this.record.etag = response.etag;
        if (!(await this.persist())) return;
        await this.replaceRecovery();
        return;
      }
      this.record.etag = response.etag;
      if (isSnapshotOf(response.update, this.doc.snapshot())) this.record.pending = [];
      this.options.onText(this.doc.markdown());
      this.putInLate();
      if (!(await this.persist())) return;
      this.emit(this.record.pending.length > 0 ? "syncing" : "saved");
      this.scheduleFlush();
    } catch (error) {
      this.armDraft(true);
      if (isRevoked(error)) {
        await this.dropEarlyDraft();
        this.emit("revoked");
      } else if (isUnavailable(error)) this.emit("unavailable");
      else this.emit(this.record.pending.length > 0 || isRetryable(error) || this.refused ? "offline" : "error");
    }
  }

  private async flush(): Promise<void> {
    if (this.flushing || this.stopped || this.held || this.record.pending.length === 0 || this.statusState === "revoked" || this.options.canWrite?.() === false) return;
    if (this.options.online?.() === false) {
      this.emit("offline");
      return;
    }
    this.flushing = true;
    const batch = this.record.pending.slice();
    const update = toBase64(Y.mergeUpdates(batch.map((one) => fromBase64(one.update))));
    this.emit("syncing");
    try {
      let response: CollaborationResponse | null = null;
      let last: unknown;
      for (let attempt = 0; attempt < RETRIES.length + 1; attempt += 1) {
        try {
          response = await this.send({
            path: this.options.path,
            ...(this.record.documentId === null ? {} : { documentId: this.record.documentId }),
            update,
          });
          break;
        } catch (error) {
          last = error;
          if (!isRetryable(error) || attempt >= RETRIES.length) throw error;
          await new Promise((resolve) => setTimeout(resolve, RETRIES[attempt]));
        }
      }
      if (response === null) throw last ?? new Error("No collaboration response");
      // A concurrent read or an auth callback may have revoked this
      // generation while the write was in flight. Never let a late response
      // acknowledge or apply content after that terminal decision.
      if (this.stopped || this.isRevokedState()) return;
      if (this.record.documentId !== null && response.documentId !== this.record.documentId) {
        this.emit("error");
        return;
      }
      if (response.pendingDependencies === true || response.applied === false) {
        if (response.update) this.applyServer(response.update);
          this.record.etag = response.etag;
          if (!(await this.persist())) return;
          this.options.onText(this.doc.markdown());
        this.emit("syncing");
        this.scheduleFlush(500);
        return;
      }
      this.record.pending = this.record.pending.filter((one) => !batch.some((sent) => sent.id === one.id));
      this.record.documentId = response.documentId;
      if (response.update) this.applyServer(response.update);
      this.record.etag = response.etag;
      if (!(await this.persist())) {
        this.record.pending = [
          ...batch.filter((sent) => !this.record.pending.some((one) => one.id === sent.id)),
          ...this.record.pending,
        ];
        return;
      }
      this.options.onText(this.doc.markdown());
      this.emit(this.record.pending.length > 0 ? "syncing" : "saved");
      if (this.record.pending.length > 0) this.scheduleFlush();
    } catch (error) {
      if (isRevoked(error)) {
        await this.dropEarlyDraft();
        this.emit("revoked");
      } else this.emit(isUnavailable(error) ? "unavailable" : isRetryable(error) || this.refused ? "offline" : "error");
      if (isRetryable(error)) this.scheduleFlush(1500);
    } finally {
      this.flushing = false;
    }
  }

  /**
   * The bucket's note at this path is not the document this device holds.
   *
   * The record is keyed by path, and a path outlives its document: a note
   * renamed, moved or deleted leaves its record behind, and the next note
   * made at that name — every `untitled-<date>` of the day, the moment the
   * first one takes its title — opened on the old note's text and identity.
   * Every write then carried the old document's id and was refused, the
   * status sat on an error nothing drew, and the new note kept only the
   * title it was created with (reported 2026-09-26).
   *
   * So the bucket's document wins, and nothing is thrown away. The old record
   * is kept on the device under its own key, and unsent words that are the
   * new note's too are carried onto it (`recordAfter`). Otherwise the note opens
   * as the bucket has it. Either way the controller is rebuilt with a fresh
   * Yjs document, because the old one's items cannot be merged into a
   * document they never belonged to.
   */
  private async adoptGeneration(response: NoteNow, typeOn = false): Promise<void> {
    if (!this.loaded) return;
    const previous = this.record;
    const next = recordAfter(previous, previous.recovery?.desired ?? this.doc.markdown(), response, typeOn);
    try {
      await this.store.set(supersededKey(this.key, previous), JSON.stringify(previous));
      await this.store.set(this.key, JSON.stringify(next));
    } catch {
      this.persistFailed = true;
      this.emit("error");
      return;
    }
    if (this.stopped) return;
    this.record = next;
    // The editor shows what the new controller will: the carried draft, or
    // the bucket's text when there was nothing to carry. Nothing this
    // controller still has in flight may touch the new record.
    this.options.onText(next.recovery?.desired ?? response.text);
    this.halt();
    this.options.onRestart?.();
  }

  /** The app read the note while sync could not (`replacedNote.ts`): another note at this path is taken up at once. */
  private readonly answered = async (note: NoteNow): Promise<void> => {
    await this.whenLoaded;
    if (!maySend(this.store)) return;
    if (!this.loaded) return; // an unread record is adopted after a repair reads it
    // Synced, it hears of another note itself, and a read out since before then may be the older of the two.
    if (!this.stopped && this.statusState !== "saved" && isOfAnother(this.record, note.documentId)) await this.adoptGeneration(note, true);
  };

  /** Read the note once; adopt it and report true when it is another document. */
  private async adoptIfReplaced(): Promise<boolean> {
    try {
      const response = await this.send({ path: this.options.path });
      if (this.stopped || this.isRevokedState()) return true;
      if (this.record.documentId === null || response.documentId === this.record.documentId) return false;
      await this.adoptGeneration(response);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * One authorized request, with at most one credential refresh.
   *
   * The console's grant is shared by the editor, presence and the agent, and
   * minting for this instance revokes the token minted before it. So a 401 is
   * usually a token another consumer rotated, or one the server expired first,
   * not a revocation: treating it as terminal stranded a note on "access
   * revoked". A 401 with the replacement, or a 403, is the gateway's real answer.
   */
  private async send(body: Parameters<CollaborationTransport["request"]>[1]): Promise<CollaborationResponse> {
    try {
      const response = await authorized(this.store, this.options.transport, body, () => this.stopped);
      this.refused = false;
      return response;
    } catch (error) {
      this.refused = isSyncRefused(error);
      throw error;
    }
  }

  private isRevokedState(): boolean {
    return this.statusState === "revoked";
  }

  private scheduleRepair(): void {
    if (this.stopped || this.statusState === "revoked" || this.repairTimer !== null) return;
    this.repairTimer = setTimeout(() => {
      this.repairTimer = null;
      void this.readRemote().finally(() => this.scheduleRepair());
    }, 30_000);
  }
}
