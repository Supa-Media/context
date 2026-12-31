/**
 * What `runFileOperation` accepts and returns: the operation union and the
 * result union.
 *
 * Split out of `functions/files.ts`, which registers the barrier that uses
 * them; that file's header holds the rules they keep.
 */

import { v } from "convex/values";
import {
  activityValidator,
  contextMoveExportedValidator,
  contextMoveFinishedValidator,
  contextMoveLandedValidator,
  contextMoveRemovedValidator,
  deletedValidator,
  fileValidator,
  folderCreatedValidator,
  folderPathsValidator,
  imageValidator,
  imageWrittenValidator,
  emojiImageValidator,
  emojiRemovedValidator,
  emojiStoredValidator,
  listingValidator,
  manifestValidator,
  treeChangesValidator,
  folderNotesValidator,
  chaosScoreValidator,
  movedValidator,
  notesValidator,
  storageLayoutReadValidator,
  storageMigrationResultValidator,
  vaultClearResultValidator,
  vaultImportResultValidator,
  visibilityResultValidator,
  activityRecordedValidator,
  visibilityValidator,
  writtenValidator,
} from "./validators";
import {
  contextAppKeptValidator,
  contextPluginsValidator,
  pluginBundleValidator,
  pluginInventoryValidator,
  pluginManagedInstallsValidator,
  pluginManagedValidator,
  pluginSettingsValidator,
} from "./pluginValidators";
import {
  formAnswerValidator,
  formNotifyReadValidator,
  formResultValidator,
  googleForwardSyncValidator,
  googleSyncRunValidator,
} from "./syncAndFormValidators";
import {
  indexMaintainedValidator,
  indexProjectedValidator,
  meaningProjectedValidator,
  notePathsValidator,
  workspaceGraphValidator,
  visiblePathsValidator,
  searchResultsValidator,
} from "./searchValidators";

export const operationResultValidator = v.union(
  v.object({ kind: v.literal("sheetAppended"), path: v.string(), etag: v.string(), appended: v.number() }),
  v.object({
    kind: v.literal("routineRuns"),
    runs: v.array(v.object({ at: v.number(), outcome: v.string(), text: v.string() })),
  }),
  v.object({ kind: v.literal("publishedImages"), pictures: v.array(v.object({ leaf: v.string(), bytes: v.bytes() })) }),
  v.object({ kind: v.literal("websiteReleaseWritten"), pages: v.number() }),
  v.object({ kind: v.literal("websiteReleaseDesign"), text: v.union(v.string(), v.null()) }),
  v.object({ kind: v.literal("nodesKept"), complete: v.boolean() }),
  v.object({ kind: v.literal("indexPruned"), deleted: v.number(), checked: v.boolean() }),
  v.object({ kind: v.literal("trashedText"), path: v.string(), text: v.string(), encrypted: v.boolean() }),
  v.object({ kind: v.literal("linksRepaired"), notes: v.number(), links: v.number(), capped: v.boolean(), failed: v.array(v.string()), waiting: v.optional(v.number()), behind: v.optional(v.literal(true)) }),
  v.object({
    kind: v.literal("oldCopiesHidden"),
    cursor: v.union(v.string(), v.null()),
    days: v.number(),
    contacts: v.number(),
    files: v.number(),
    firstDay: v.optional(v.string()),
    lastDay: v.optional(v.string()),
    stopped: v.optional(v.string()),
    looked: v.optional(v.object({ rows: v.number(), unread: v.number(), theirs: v.number() })),
  }),
  v.object({ kind: v.literal("messagesErased"), deleted: v.number(), next: v.union(v.null(), v.string()) }),
  v.object({ kind: v.literal("messagesReads"), reads: v.array(v.object({ at: v.number(), who: v.string(), how: v.string() })) }),
  v.object({
    kind: v.literal("messagesLog"),
    objects: v.array(v.object({ key: v.string(), text: v.string() })),
    next: v.union(v.null(), v.string()),
  }),
  v.object({
    kind: v.literal("oldCopyTexts"),
    results: v.array(
      v.union(
        v.object({ path: v.string(), outcome: v.literal("read"), note: v.object({ text: v.string() }) }),
        v.object({ path: v.string(), outcome: v.literal("error"), code: v.string(), message: v.string() }),
      ),
    ),
  }),
  v.object({
    kind: v.literal("moveQueued"),
    queued: v.boolean(),
    count: v.optional(v.number()),
    rowed: v.optional(v.boolean()),
    historyCarried: v.optional(v.boolean()),
    moved: v.optional(v.array(v.object({ from: v.string(), to: v.string() }))),
    error: v.optional(v.string()),
    message: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("moveBatch"),
    ok: v.boolean(),
    moves: v.optional(v.array(v.object({ from: v.string(), to: v.string() }))),
    error: v.optional(v.string()),
    message: v.optional(v.string()),
  }),
  treeChangesValidator,
  folderNotesValidator,
  chaosScoreValidator,
  v.object({
    kind: v.literal("websiteReleasePages"),
    results: v.array(
      v.union(
        v.object({
          path: v.string(),
          outcome: v.literal("read"),
          text: v.string(),
        }),
        v.object({ path: v.string(), outcome: v.literal("missing") }),
      ),
    ),
  }),
  v.object({ kind: v.literal("websiteReleaseDeleted"), objects: v.number() }),
  listingValidator,
  fileValidator,
  manifestValidator,
  notesValidator,
  writtenValidator,
  movedValidator,
  deletedValidator,
  folderPathsValidator,
  contextMoveExportedValidator,
  contextMoveLandedValidator,
  contextMoveRemovedValidator,
  contextMoveFinishedValidator,
  visibilityResultValidator,
  activityRecordedValidator,
  folderCreatedValidator,
  storageMigrationResultValidator,
  storageLayoutReadValidator,
  imageWrittenValidator,
  imageValidator,
  emojiImageValidator,
  emojiStoredValidator,
  emojiRemovedValidator,
  pluginInventoryValidator,
  pluginManagedInstallsValidator,
  contextAppKeptValidator,
  contextPluginsValidator,
  pluginSettingsValidator,
  pluginManagedValidator,
  pluginBundleValidator,
  formNotifyReadValidator,
  vaultImportResultValidator,
  vaultClearResultValidator,
  searchResultsValidator,
  notePathsValidator,
  workspaceGraphValidator,
  visiblePathsValidator,
  indexMaintainedValidator,
  indexProjectedValidator,
  meaningProjectedValidator,
  googleSyncRunValidator,
  googleForwardSyncValidator,
  formResultValidator,
  activityValidator,
);

export const operationValidator = v.union(
  v.object({ kind: v.literal("list"), path: v.string() }),
  v.object({
    kind: v.literal("read"),
    path: v.string(),
    /**
     * Whether a path that has moved is followed to where it went.
     *
     * Absent is `never`, which is every caller that predates the forwarding
     * ledger. `onMiss` is for an address somebody is holding — a deep link, a
     * remembered path. A share needs the opposite order and resolves through
     * the forwarding ledger in Convex instead (`smallData.forward`); `readFile` carries the argument for why
     * those two orders cannot be one.
     */
    forward: v.optional(v.union(v.literal("never"), v.literal("onMiss"))),
  }),
  /** The offline mirror's manifest, one page of it. See `syncManifest`. */
  v.object({ kind: v.literal("manifest"), cursor: v.optional(v.string()), folder: v.optional(v.string()), source: v.optional(v.literal("tree")) }),
  /** Several `read`s against one load of `privacy.md`. See `readFiles`. */
  v.object({ kind: v.literal("readMany"), paths: v.array(v.string()), plain: v.optional(v.boolean()) }),
  v.object({
    kind: v.literal("writeWebsiteRelease"),
    releaseId: v.string(),
    pages: v.array(
      v.object({
        pageId: v.string(),
        path: v.string(),
        expectedEtag: v.string(),
      }),
    ),
  }),
  v.object({
    kind: v.literal("readWebsiteRelease"),
    pages: v.array(
      v.object({ releaseId: v.string(), pageId: v.string(), path: v.string() }),
    ),
  }),
  v.object({ kind: v.literal("writeWebsiteReleaseDesign"), releaseId: v.string(), text: v.string() }),
  v.object({ kind: v.literal("readWebsiteReleaseDesign"), releaseId: v.string() }),
  v.object({
    kind: v.literal("deleteWebsiteRelease"),
    releaseId: v.string(),
    pageIds: v.optional(v.array(v.string())),
  }),
  v.object({
    kind: v.literal("search"),
    query: v.string(),
    prefix: v.optional(v.string()),
    /**
     * How far down the ranked list this answer reads. Absent is ten, the
     * palette's depth; the search page's later pages ask for more. Clamped by
     * `pageDepth` below this, at `MAX_RESULTS` — the rank the ranker stops at.
     */
    limit: v.optional(v.number()),
    /**
     * Whether a miss may buy one bucket listing and ask again. Absent is true,
     * which is what a single-context search has always done. The fan-out sets
     * it false; `searchNotes` carries the arithmetic for why.
     */
    refreshOnMiss: v.optional(v.boolean()),
    /**
     * Half of a search, for a palette that draws the words before meaning
     * joins (the search tune-up, 2026-10-27). Absent is both, merged.
     */
    half: v.optional(v.union(v.literal("words"), v.literal("meaning"))),
  }),
  /**
   * Every note path this scope may see, for the editor's link resolution.
   * See `notePathIndex` in `lib/fileOps.ts` and "L1" in
   * `docs/decisions/app-and-console.md`.
   */
  v.object({ kind: v.literal("notePaths"), withSheets: v.optional(v.boolean()) }),
  /** The console map's notes and links. See `workspaceGraph` in `lib/fileOps/graph.ts`. */
  v.object({ kind: v.literal("workspaceGraph"), compact: v.optional(v.boolean()) }),
  /** The subset of these this scope may see now. See `lib/fileOps/visiblePaths.ts`. */
  v.object({ kind: v.literal("visiblePaths"), paths: v.array(v.string()) }),
  /**
   * Bring the search index a pass further. Scheduled, never called by a client
   * — there is no public action that reaches this variant.
   *
   * `passes` is how many *more* passes may be chained behind this one when it
   * makes progress and does not finish. A cold workspace needs several, and
   * requiring a person to search repeatedly to finish their own backfill is
   * the acceptance criterion this closes; the bound is what stops a bucket
   * that never converges from scheduling itself forever.
   */
  v.object({ kind: v.literal("maintainIndex"), passes: v.optional(v.number()) }),
  /**
   * Re-index the notes one operation just changed — see `indexChangeOf`.
   * Scheduled by the barrier behind that operation, never called by a client:
   * no public action reaches this variant.
   */
  v.object({
    kind: v.literal("indexNotes"),
    written: v.array(v.string()),
    gone: v.array(v.string()),
    moved: v.optional(v.array(v.array(v.string()))),
    queued: v.optional(v.boolean()),
    /** Notes or folders whose access changed (`lib/filesFns/visibility.ts`): fast search moves their tier. */
    retiered: v.optional(v.array(v.string())),
  }),
  /**
   * Copy a pass's worth of this context's notes into its search database.
   * Scheduled, never called by a client — there is no public action that
   * reaches this variant either.
   *
   * `passes` is the same bound `maintainIndex` carries and the same backstop:
   * what actually ends the chain is a pass that moved nothing, a row that
   * stopped being `backfilling`, or a projection that reached `ready`.
   */
  v.object({ kind: v.literal("projectIndex"), passes: v.optional(v.number()) }),
  /** Remove a `ready` database's rows for notes that are gone; scheduled only, like `projectIndex`. */
  v.object({ kind: v.literal("pruneIndex"), passes: v.optional(v.number()) }),
  /** A search-by-meaning catch-up pass; scheduled only, like `projectIndex`. */
  v.object({ kind: v.literal("projectMeaning"), passes: v.optional(v.number()) }),
  /** The Convex tree's facts fill (`lib/nodes/run.ts`); scheduled only. */
  v.object({ kind: v.literal("nodesFactFill"), passes: v.optional(v.number()) }),
  v.object({ kind: v.literal("nodesMoveStart"), from: v.string(), to: v.string(), expectedEtag: v.optional(v.string()), wholeFolder: v.optional(v.boolean()) }),
  v.object({
    kind: v.literal("nodesMoveBatch"),
    moves: v.array(v.object({ from: v.string(), to: v.string(), expectedEtag: v.optional(v.string()) })),
    wholeFolder: v.optional(v.boolean()),
  }),
  v.object({ kind: v.literal("nodesSmallData") }),
  /** A folder List's notes from the Convex tree's facts (`folderNotes.ts`). */
  v.object({ kind: v.literal("folderNotes"), folder: v.string(), subfolders: v.boolean(), cursor: v.optional(v.string()) }),
  /** The chaos score for this reader (`chaosOps.ts`). */
  v.object({ kind: v.literal("chaosScore"), folder: v.optional(v.string()) }),
  v.object({ kind: v.literal("googleGmailBackfill"), runId: v.id("googleSyncRuns") }),
  /**
   * Advance one connected Google account from its own cursor. Scheduled by
   * `googleSync.sweepDueGoogleSyncs` (unscheduled since 2026-10-21) and by
   * `mailCopy.startFlagged` with `only: "gmail"`, and by nothing else — there
   * is no public action that reaches this variant, and no argument on it a
   * caller could use to name a context: the workspace comes from the
   * connection row. `only` limits the pass to Gmail and makes it ask the
   * owner's `mail.in-notes` flag first (`lib/googleSync/mailCopy.ts`).
   */
  v.object({
    kind: v.literal("googleForwardSync"),
    connectionId: v.id("googleConnections"),
    only: v.optional(v.literal("gmail")),
  }),
  v.object({
    kind: v.literal("write"),
    onlyCurrent: v.optional(v.literal(true)),
    expectedNoteId: v.optional(v.string()),
    path: v.string(),
    text: v.string(),
    expectedEtag: v.optional(v.string()),
    pressedAt: v.optional(v.number()),
    sentPath: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("importVault"),
    files: v.array(v.object({
      path: v.string(),
      bytes: v.bytes(),
      contentType: v.string(),
      picture: v.optional(v.literal(true)),
    })),
  }),
  v.object({ kind: v.literal("clearVault"), countOnly: v.boolean() }),
  v.object({
    kind: v.literal("removeEncryption"),
    path: v.string(),
    text: v.string(),
    expectedEtag: v.optional(v.string()),
  }),
  v.object({ kind: v.literal("createFolder"), path: v.string() }),
  v.object({ kind: v.literal("removeNewFolder"), path: v.string() }),
  /**
   * Bytes into the opaque store, and back out again.
   *
   * Deliberately not `write`/`read` with a flag. Those carry a path and consult
   * `privacy.md`; these carry a *leaf* and must not, because an object under
   * `.context/assets/images/` has no visibility of its own — it borrows the visibility of
   * whatever note references it. Sharing the variant would mean sharing the
   * question, and the manifest has no answer for a key it does not describe.
   */
  v.object({
    kind: v.literal("writeImage"),
    leaf: v.string(),
    bytes: v.bytes(),
    contentType: v.string(),
  }),
  v.object({ kind: v.literal("readPublishedImages"), leaves: v.array(v.string()) }),
  v.object({ kind: v.literal("readImage"), leaf: v.string() }),
  v.object({ kind: v.literal("addBuiltInFolder"), role: v.string() }),
  v.object({ kind: v.literal("emojiRead"), name: v.string(), leaf: v.string() }),
  v.object({
    kind: v.literal("emojiStore"),
    name: v.string(),
    bytes: v.bytes(),
    previous: v.union(v.string(), v.null()),
  }),
  v.object({ kind: v.literal("emojiRemove"), name: v.string(), leaf: v.string() }),
  v.object({ kind: v.literal("emojiRename"), from: v.string(), to: v.string(), leaf: v.string() }),
  v.object({ kind: v.literal("pluginInventory") }),
  v.object({ kind: v.literal("pluginManagedList") }),
  v.object({ kind: v.literal("contextPlugins") }),
  v.object({
    kind: v.literal("contextPluginSet"),
    pluginId: v.string(),
    enabled: v.boolean(),
  }),
  // Records "on" for an app a workspace already uses (`apps/mcp/src/apps/keepOn.js`). Sent by `scripts/keep-app-on.mjs` only.
  v.object({ kind: v.literal("contextAppKeep"), appId: v.string(), dryRun: v.boolean() }),
  v.object({
    kind: v.literal("pluginManagedInstall"),
    pluginId: v.string(),
    version: v.string(),
    repository: v.string(),
    manifestJson: v.string(),
    mainJs: v.string(),
    stylesCss: v.union(v.string(), v.null()),
    lifecycleGeneration: v.number(),
  }),
  v.object({
    kind: v.literal("pluginManagedUninstall"),
    pluginId: v.string(),
    expectedVersion: v.string(),
    lifecycleGeneration: v.number(),
  }),
  v.object({
    kind: v.literal("pluginManagedFence"),
    pluginId: v.string(),
    lifecycleGeneration: v.number(),
  }),
  v.object({
    kind: v.literal("pluginBundleRead"),
    pluginId: v.string(),
    bundleFingerprint: v.string(),
  }),
  v.object({
    kind: v.literal("pluginRename"),
    from: v.string(),
    to: v.string(),
    expectedEtag: v.string(),
  }),
  v.object({ kind: v.literal("pluginDelete"), path: v.string(), expectedEtag: v.string() }),
  v.object({ kind: v.literal("pluginSettingsRead"), pluginId: v.string() }),
  v.object({
    kind: v.literal("pluginSettingsWrite"),
    pluginId: v.string(),
    json: v.string(),
    expectedEtag: v.union(v.string(), v.null()),
  }),
  /*
    `expectedEtag` on these three is the version a queued rename, move or
    delete was asked about — see `movePath`. Optional, and absent is the online
    press it always was.
  */
  v.object({
    kind: v.literal("move"),
    from: v.string(),
    to: v.string(),
    expectedEtag: v.optional(v.string()),
    /** Rewrite a single note's first heading to its new name, inside the move (`followHeading.ts`). */
    followHeading: v.optional(v.boolean()),
    /** A folder move carries hidden items too (`files.whole-folder-moves`). */
    wholeFolder: v.optional(v.boolean()),
  }),
  v.object({ kind: v.literal("copy"), from: v.string(), to: v.string(), intoShared: v.optional(v.boolean()), workspaceSlug: v.optional(v.string()) }),
  /*
    THE THREE HALVES OF A MOVE INTO ANOTHER CONTEXT.

    Three operations rather than one because they run against three different
    buckets' worth of credential — export and delete against the source, import
    against the destination — and `runFileOperation` opens exactly one. See the
    section header in `lib/fileOps.ts`: keeping them apart is what stops a
    cross-context move from needing a second credential barrier that holds two
    customers' plaintext secrets at once.
  */
  /**
   * Every folder this caller can see, for the "move into another context"
   * picker. Read-only, `member` and above, and its own operation rather than a
   * shape of `list` because it walks the whole bucket rather than one folder.
   */
  v.object({ kind: v.literal("folderPaths") }),
  v.object({
    kind: v.literal("contextMoveExport"),
    from: v.string(),
    to: v.string(),
    skip: v.array(v.string()),
  }),
  v.object({
    kind: v.literal("contextMoveImport"),
    /** Set on the first batch only — see `importContextMoveBatch`. */
    root: v.optional(v.string()),
    objects: v.array(v.object({
      source: v.string(),
      destination: v.string(),
      bytes: v.bytes(),
      etag: v.string(),
      sourceVisibility: v.union(v.literal("private"), v.literal("team")),
    })),
  }),
  v.object({
    kind: v.literal("contextMoveDelete"),
    sources: v.array(v.object({
      path: v.string(),
      etag: v.string(),
    })),
  }),
  v.object({
    kind: v.literal("contextMoveFinish"),
    from: v.string(),
    survivors: v.array(v.string()),
  }),
  v.object({ kind: v.literal("duplicate"), path: v.string(), intoShared: v.optional(v.boolean()), workspaceSlug: v.optional(v.string()) }),
  v.object({ kind: v.literal("archive"), path: v.string(), expectedEtag: v.optional(v.string()), wholeFolder: v.optional(v.boolean()) }),
  v.object({ kind: v.literal("archiveTidy") }),
  v.object({ kind: v.literal("trash"), path: v.string(), expectedEtag: v.optional(v.string()) }),
  v.object({ kind: v.literal("restoreTrash"), from: v.string(), to: v.string() }),
  /** Sent only by `trashedNotes.readTrashedNote`, with the key the audit trail named. */
  v.object({ kind: v.literal("readTrashed"), path: v.string(), trash: v.string(), key: v.optional(v.string()) }),
  /** Sent only by `oldCopies.hideWorkspace`. */
  v.object({ kind: v.literal("hideOldCopies"), cursor: v.optional(v.string()) }),
  /** Sent only by `oldCopies.readForExport`, for an owner. */
  v.object({ kind: v.literal("readOldCopies"), paths: v.array(v.string()) }),
  /** Sent only by `messagesExport.readLogForExport`, for an owner. */
  v.object({ kind: v.literal("readMessagesLog"), after: v.optional(v.string()) }),
  /** Sent only by `messagesExport.eraseBackupPage`, after an owner asked. */
  v.object({ kind: v.literal("eraseMessagesBackup"), after: v.optional(v.string()) }),
  /** Sent only by `messagesExport.recentReads`, for an owner. */
  v.object({ kind: v.literal("readMessagesReads") }),
  /** Sent only by `linkRepairs.repairWorkspace`. */
  v.object({
    kind: v.literal("repairLinks"),
    pairs: v.array(v.object({ from: v.string(), to: v.string() })),
    only: v.optional(v.array(v.string())),
    inbound: v.optional(v.literal(true)),
    queued: v.optional(v.array(v.string())),
    movedOn: v.optional(v.array(v.string())),
    queuedAt: v.optional(v.number()),
    expire: v.optional(v.literal(true)),
  }),
  v.object({
    kind: v.literal("delete"),
    path: v.string(),
    confirmation: v.string(),
  }),
  v.object({
    kind: v.literal("visibilityLine"),
    action: v.union(v.literal("visibility.note"), v.literal("visibility.folder")),
    path: v.string(),
    to: v.string(),
    teamVisible: v.boolean(),
  }),
  v.object({
    /**
     * One markdown form action. See `lib/formOps.ts` for why this is a file
     * operation rather than a second place that opens a bucket credential.
     */
    kind: v.literal("form"),
    path: v.string(),
    formId: v.optional(v.string()),
    actorName: v.string(),
    actorRole: v.union(v.literal("owner"), v.literal("editor"), v.literal("member")),
    action: v.union(
      v.object({ kind: v.literal("submit"), values: v.array(formAnswerValidator) }),
      v.object({
        kind: v.literal("update"),
        responseId: v.string(),
        values: v.array(formAnswerValidator),
      }),
      v.object({ kind: v.literal("retract"), responseId: v.string() }),
      v.object({
        kind: v.literal("vote"),
        responseId: v.string(),
        vote: v.union(v.literal("up"), v.literal("none")),
      }),
    ),
  }),
  /**
   * Read the one response a pending notification is about, as its recipient.
   *
   * Narrow on purpose, and named for its one caller. It re-enters this action
   * with the **recipient's** `scope` and `grantedNames` rather than the
   * submitter's, because the question is whether *they* may read the answers
   * that are about to be mailed to them — asked against the live manifest, at
   * delivery. See `readResponseForNotification`.
   *
   * It is not a general "read any note as any clearance" primitive and must
   * not become one. Every argument is an identifier that came out of the
   * submission this notification is for, and the clearance comes out of a
   * membership row; a caller that could compose the two freely would be a read
   * of any note as any member, with no session and no audit line.
   */
  v.object({
    kind: v.literal("formNotifyRead"),
    notePath: v.string(),
    formId: v.string(),
    responsesPath: v.string(),
    responseId: v.string(),
    to: v.string(),
  }),
  v.object({
    kind: v.literal("migrateStorage"),
    cleanup: v.boolean(),
  }),
  /**
   * Ask the bucket where the storage-layout migration got to, and run nothing.
   *
   * The counterpart to `migrateStorage`, and the reason it had to exist: until
   * it did, the only way to learn whether a bucket had been migrated was to
   * migrate it, so every context migrated before the control plane started
   * recording outcomes looked exactly like one that had never run it. See
   * `lib/storageLayout.ts`.
   */
  v.object({ kind: v.literal("readStorageLayout") }),
  /** `activity.md`, filtered to what this caller may see. See `activity.ts`. */
  v.object({ kind: v.literal("readActivity") }),
  /** A routine's recent runs, read by the routine note's path. See `fileOps/routineRuns.ts`. */
  v.object({ kind: v.literal("routineRuns"), path: v.string() }),
  /** Rows a sheet source adds to one sheet; append only. See `fileOps/sheetAppend.ts`. */
  v.object({ kind: v.literal("sheetAppend"), path: v.string(), rows: v.array(v.record(v.string(), v.string())) }),
);
