import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * The workspace's file tree, in the control plane (decided by the owner,
 * 2026-10-12: "a move to Convex to have a better overall experience").
 *
 * One row per file or folder — names, versions and sizes, **never note
 * text** — plus each workspace's privacy rules, parsed. The product's seam
 * writes the rows (writes, moves, trash and the keyed copy report what they
 * did, `lib/nodes/table.ts`); nothing lists the bucket to decide which names
 * exist. A workspace's rows answer reads once its `nodeTrees` row is `ready`
 * (`lib/nodes/treeGate.ts`). See `docs/decisions/app-and-console/convex-tree.md`.
 *
 * Who may see a row is never stored on it. It is decided when served, by the
 * same `canSee` over the workspace's rules that every listing applies.
 *
 * One slice of the control-plane schema, spread into `defineSchema` by
 * `apps/convex/schema.ts`.
 */
export const nodeTables = {
  /**
   * One file or folder.
   *
   * `path` is the bucket key as the bucket spells it (`1-projects/a.md`; a
   * folder has no trailing slash). `parentId`/`name` are the same fact as a
   * tree, so a folder's children are one indexed read. Top-level dot folders
   * (`.context/`, `.obsidian/`) are never rows, as in the tree table.
   * A folder marker key (`a/`, what an S3 console writes for an empty folder)
   * is its own `file` row named `""` under the folder it marks (`nodeKey`).
   *
   * **Last observation wins.** `observedAt` is when the bucket was seen to
   * hold this row as it is; an observation older than it never overwrites it.
   * `goneAt` marks a key seen gone: a tombstone a slower listing that saw it
   * a moment before it left cannot undo. Tombstones are removed by the next
   * finished sweep that started after them.
   */
  nodes: defineTable({
    workspaceId: v.id("workspaces"),
    path: v.string(),
    parentId: v.optional(v.id("nodes")),
    name: v.string(),
    kind: v.union(v.literal("file"), v.literal("folder")),
    etag: v.optional(v.string()),
    size: v.optional(v.number()),
    uploaded: v.optional(v.number()),
    observedAt: v.number(),
    goneAt: v.optional(v.number()),
    /**
     * The workspace object's clock (`at`) of the last change the object itself made to this row and that Convex
     * has taken behind it (`functions/objectRowsMirror.ts`). Not part of the object's digest: it orders the object's
     * own writes against a push Convex still sends (`functions/lib/workspaceObjects/rows.ts`).
     */
    objectAt: v.optional(v.number()),
    /**
     * What a note's text says about it, read by the facts fill
     * (`lib/nodes/facts.ts`, decided by the owner, 2026-10-13): `props` is its
     * front matter, first heading, first paragraph, inline tags and length as
     * JSON (`propsOf` in `apps/mcp/src/tree/props.js`), what Lists, Boards and
     * the chaos score read. `parsed` is the version it was read at: a row
     * whose `etag` has moved on since is stale, and a reader reads that note
     * again rather than trust it.
     */
    parsed: v.optional(v.string()),
    props: v.optional(v.string()),
    /** The note is sealed (`indexableText` cannot read it): it keeps no props and no links. */
    sealed: v.optional(v.boolean()),
    /**
     * Set on the few notes the chaos score needs more than a key for (a note
     * past the long-note line, or a contact page waiting on review), so the
     * score reads them by index instead of every row's props.
     */
    chaosNote: v.optional(v.boolean()),
    /**
     * The note's stable id (`lib/nodes/noteIds.ts`): assigned when the row is
     * inserted, carried by a move to where the note lands, and
     * backfilled for rows that predate it. Never a path, and never reused.
     */
    noteId: v.optional(v.string()),
    /**
     * The id-keyed copy of this file's bytes (phase "copy"): `key` is where
     * the copy lives, and `etag` is the SOURCE row's etag it was made from.
     * Fresh only while that equals `etag` above (`copyIsFresh`). Absent when
     * no copy has been made, or one was cleared to be made again.
     */
    /** Passes in a row in which the bucket had moved past this row's etag under a copy (`copyRecord.ts`); cleared by a copy. */
    idHeals: v.optional(v.number()),
    idCopy: v.optional(
      v.object({
        key: v.string(),
        etag: v.string(),
        copiedAt: v.number(),
        /** The id key's own etag when it was written: a later write landing out of order is told apart by it. */
        keyEtag: v.optional(v.string()),
      }),
    ),
    /**
     * Set on a keyed row (`lib/nodes/table.ts`, `keyed`): the note's bytes live
     * ONLY at this key, and `etag`/`size` are that key's. The path object the
     * bucket still holds is a frozen old copy, never read or written again.
     * Absent on every row of a workspace that is not keyed.
     */
    storageKey: v.optional(v.string()),
    /**
     * For a row keyed by the flip: the path etag and
     * the key etag it had at that moment, so a client still holding the old
     * path etag can save once. Absent on rows keyed by a write.
     */
    keyedFrom: v.optional(v.object({ pathEtag: v.string(), keyEtag: v.string() })),
    /**
     * This row's own access, when a privacy rule names it: a folder rule on
     * a folder row, or a note override on a note row. Absent means inherit.
     * Grants are `nodeAccess` rows. Derived from the rules by
     * `lib/nodes/accessBackfill.ts`; a row carrying it is never pruned
     * (`lib/nodes/observe.ts`).
     */
    access: v.optional(v.object({ base: v.union(v.literal("private"), v.literal("team")) })),
    /**
     * A built-in folder's job, under its original name (`inbox`, `projects`,
     * `website`, `meetings`, `tex`, `data`; `ROW_ROLES` in `folderRoles.cjs`). Set when the
     * folder is made at the root under a job's name, or before its first move,
     * and then carried by every rename and move, so the folder is found by its
     * job whatever it is called (`lib/nodes/folderJobs.ts`, owner 2026-10-18).
     */
    role: v.optional(v.string()),
    /**
     * Where this row is drawn among its siblings, once somebody has set it: a folder's (else its job's rank, then its
     * name), or a note's in a folder set to custom order (`functions/folderOrder.ts`).
     */
    order: v.optional(v.number()),
    /**
     * A folder's Sort setting (`LISTING_SORTS` in `listingSort.cjs`): how its rows are drawn, for everybody, and for
     * every folder beneath it without one of its own (`functions/folderSort.ts`, owner 2026-11-04).
     */
    sort: v.optional(v.string()),
    /**
     * On a folder inside Archive: the built-in folder it is the archive copy of, by the job's original name
     * (`projects`), so Archive keeps the workspace's shape (`archiveMirror.cjs`, owner 2026-10-18). Written
     * when something is archived into it (`lib/nodes/archiveTwins.ts`), kept by the row through every move.
     */
    archiveOf: v.optional(v.string()),
    /**
     * On a `.page.md` note: the leaf, in `.context/assets/images/`, of its
     * cover, the first screen Tex last drew of it (`draw_visual` template
     * `page`, reported through `/gateway/page-cover`). A linked page's card
     * shows it (`lib/shares/pageCover.ts`, owner 2026-10-27). A pointer to the
     * customer's own bytes, never the note's text.
     */
    pageCover: v.optional(v.string()),
    /**
     * The id the workspace object gave this row, for a row the object made (`o_` and 32 hex characters,
     * `apps/mcp/src/workspaceStore/treeOps.js` `objectRowId`) and Convex took behind it. The object knows the row by
     * this id, so every push names it by it (`lib/workspaceObjects/rows.ts` `objectRowOf`) and every mirrored change
     * finds it by it (`lib/nodes/objectIds.ts`). Rows Convex made keep their `_id` as the object's id and have none.
     */
    objectId: v.optional(v.string()),
  })
    .index("by_workspace_path", ["workspaceId", "path"])
    .index("by_workspace_objectId", ["workspaceId", "objectId"])
    .index("by_workspace_role", ["workspaceId", "role"])
    .index("by_workspace_noteId", ["workspaceId", "noteId"])
    /** A key a row keys its bytes at: the old-copy cleanup's re-check and count look a key up here (`lib/cleanup/`). */
    .index("by_workspace_storageKey", ["workspaceId", "storageKey"])
    .index("by_workspace_chaos", ["workspaceId", "chaosNote"])
    /** The folders with a Sort setting of their own: "Apply to folders inside" clears these (`functions/folderSort.ts`). */
    .index("by_workspace_sort", ["workspaceId", "sort"])
    .index("by_parent_name", ["workspaceId", "parentId", "name"])
    .index("by_workspace_observed", ["workspaceId", "observedAt"])
    /** The rows that carry an access setting of their own: the access scan reads these, never the whole tree (`accessRows.ts`). */
    .index("by_workspace_access", ["workspaceId", "access.base"]),

  /**
   * One workspace's tree bookkeeping: how far a sweep has got, and whether the
   * rows can be trusted. Counts and times, never a path — except `cursor`,
   * the last key a running sweep listed, which is read only by the sweep.
   */
  nodeTrees: defineTable({
    workspaceId: v.id("workspaces"),
    status: v.union(
      v.literal("empty"),
      v.literal("filling"),
      v.literal("ready"),
      v.literal("unsupported"),
    ),
    /** Set while a sweep runs: the last key it listed, `""` before the first. */
    cursor: v.optional(v.string()),
    /** When the running sweep began; rows observed before it and not since are gone. */
    startedAt: v.optional(v.number()),
    /** A pass that ran this recently holds the sweep. */
    leaseAt: v.optional(v.number()),
    sweptAt: v.optional(v.number()),
    /** A change too big to re-check asked for a sweep. */
    dirty: v.boolean(),
    /** Live file rows after the last finished sweep. */
    files: v.number(),
    /** A fixed, path-free label for a failing pass (never a raw storage error). */
    error: v.optional(v.string()),
    /** Retired: the gathered edits live on `nodeTreeEdits` now. Read once by `flushEdits`, never written. */
    edits: v.optional(v.array(v.string())),
    editsDueAt: v.optional(v.number()),
    /**
     * Where this workspace's readers take a row's path from (`lib/nodes/paths.ts`): `built` from its parents and
     * names, so a move patches the moved row alone; absent, the stored `path`. Flipped with no row move in flight.
     */
    paths: v.optional(v.literal("built")),
    /**
     * Folder moves made on built paths. A device's feed token carries it (`nodesFeed.ts`): such a move renames
     * everything beneath the folder with no change-log row, so a device walks after one.
     */
    folderMoves: v.optional(v.number()),
    /** The last parity check: how many paths disagreed with the bucket, over every clearance checked. */
    parity: v.optional(
      v.object({
        checkedAt: v.number(),
        clearances: v.number(),
        mismatches: v.number(),
        privacyMatches: v.boolean(),
      }),
    ),
  }).index("by_workspace", ["workspaceId"]),

  /**
   * Notes whose text alone changed (a save in the editor), gathered for a few
   * seconds and then re-checked together (`nodes.queueEdits`), so a typing
   * pause is not a bucket listing each. Its own row, not a field of
   * `nodeTrees`: every folder listing and feed head reads the tree's row, and
   * a write to it on every save re-ran each of them for every open app.
   */
  nodeTreeEdits: defineTable({
    workspaceId: v.id("workspaces"),
    edits: v.array(v.string()),
    /** When the gathered `edits` are due to be re-checked; set while a flush is scheduled. */
    editsDueAt: v.optional(v.number()),
  }).index("by_workspace", ["workspaceId"]),

  /**
   * retired 2026-10-22: the file-mode privacy mirror. Access is decided by the
   * tree rows (`nodes.access`, `nodeAccess`) alone. Rows are kept, with no
   * data migration; nothing writes or reads them any more.
   */
  nodePrivacy: defineTable({
    workspaceId: v.id("workspaces"),
    /** The `privacy.md` version these rules were read from; absent when there is none. */
    etag: v.optional(v.string()),
    /** Set when the file exists but its managed block does not parse. */
    invalid: v.boolean(),
    folders: v.array(v.object({ prefix: v.string(), visibility: v.string() })),
    notes: v.array(v.object({ path: v.string(), visibility: v.string() })),
    observedAt: v.number(),
    // retired 2026-10-22: file-mode export bookkeeping, unused.
    exportedEtag: v.optional(v.string()),
    // retired 2026-10-22: file-mode export bookkeeping, unused.
    exportOwed: v.optional(v.boolean()),
    // retired 2026-10-22: file-mode authority bookkeeping, unused.
    fileAhead: v.optional(v.boolean()),
  }).index("by_workspace", ["workspaceId"]),

  /**
   * The tree's change log (phase 6): one row per change to a file row, in
   * commit order, so the desktop and phone apps catch up on what changed
   * since their last sync instead of walking the whole tree
   * (`lib/nodes/log.ts`, `functions/nodesFeed.ts`).
   *
   * `seq` orders the rows: each append reads the workspace's last row, so two
   * appends conflict and commit one after the other, and a later commit
   * always has the larger `seq`. It starts from the clock (`nextSeq`), so it
   * keeps rising after a purge and names nothing but a time a reader could
   * already see.
   *
   * A row names a path and whether it left. Who may hear of a path that is
   * there is decided when served, by `canSee` over the rules; a path that
   * left cannot be judged by today's rules (a delete forgets the exception
   * that held it back), so `audiences` records who could see it before it
   * left, from the rules as they stood, as `tree_log` does. Never stored on a
   * row of `nodes`. Rows older than `NODE_LOG_RETAIN_MS` are pruned, and they
   * leave with the workspace.
   */
  nodeLog: defineTable({
    workspaceId: v.id("workspaces"),
    seq: v.number(),
    path: v.string(),
    gone: v.boolean(),
    audiences: v.optional(v.array(v.string())),
  }).index("by_workspace_seq", ["workspaceId", "seq"]),

  /**
   * RETIRED 2026-10-23: nothing reads or writes it since moves became row
   * changes only. Kept so production's leftover rows still validate; remove
   * the table once those rows are deleted.
   *
   * Moves the tree shows already and the bucket has not finished (phase 4).
   *
   * One row per move, oldest first. `from` and `to` are paths as they were
   * named when the move was made, so a move of a whole folder is this one row
   * however many notes it carries: every listing folds the rows' paths
   * through these (`apps/mcp/src/moves/queued.js`), and a scheduled pass
   * copies the objects behind it (`lib/nodes/moveWork.ts`), oldest move first.
   *
   * `preparing` holds the names while `privacy.md` is rewritten for the
   * destination, and nothing draws it yet; `moving` is drawn everywhere. A row
   * is deleted when its last object has moved. `added` is what the move wrote
   * into `privacy.md`, so Undo takes back exactly that.
   */
  moveQueue: defineTable({
    workspaceId: v.id("workspaces"),
    from: v.string(),
    to: v.string(),
    kind: v.union(v.literal("file"), v.literal("folder")),
    state: v.union(v.literal("preparing"), v.literal("moving")),
    /** Who moved it, at what clearance: link rewriting at the end reaches only what they could see. */
    actorUserId: v.optional(v.id("users")),
    scope: v.union(v.literal("private"), v.literal("team")),
    grantedNames: v.array(v.string()),
    /** Objects under `from` when the move was made, and how many have moved since. Counts only. */
    total: v.number(),
    moved: v.number(),
    added: v.object({
      folders: v.array(v.object({ prefix: v.string(), visibility: v.string(), was: v.optional(v.string()) })),
      notes: v.array(v.object({ path: v.string(), visibility: v.string(), was: v.optional(v.string()) })),
    }),
    /** Set by Undo: the move now carries everything back. */
    undone: v.optional(v.boolean()),
    /**
     * A move into the hidden trash (`lib/nodes/trashStart.ts`): `to` is under
     * `.context/trash/`, so every listing drops the note at once. It carries no
     * rules and rewrites no links, as a trash made in one go never did, and a
     * Restore while it is pending turns it around (`undone`).
     */
    trash: v.optional(v.boolean()),
    /** A pass holding this move; another one waits. */
    leaseAt: v.optional(v.number()),
    /** Failed passes in a row, and a fixed, path-free label for the last one. */
    attempts: v.number(),
    lastError: v.optional(v.string()),
    /** The next pass is due at this time (a back-off after a failure). */
    nextAt: v.number(),
    /** Objects a second, smoothed over passes (`moveLag.ts`): what an estimate of the time left divides by. */
    rate: v.optional(v.number()),
    /** When staff were told this move fell behind; a recovery mail follows its finish. */
    lateAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_next", ["nextAt"]),

  /**
   * A keyed folder move too big for one transaction (`lib/nodes/rowMoveChunks.ts`):
   * its root has moved, and the rows beneath follow a page at a time. While
   * it is `moving`, listings, the id layer's lookups and the access rows read
   * through it, so a note is found once, at either name, and judged by the
   * same rules at both. `moved` once the last row has; the starting request
   * deletes it after the bucket-side steps. Paths and counts, never content.
   */
  rowMoves: defineTable({
    workspaceId: v.id("workspaces"),
    from: v.string(),
    to: v.string(),
    /** Into or out of `.context/trash` (`rowTrash.ts`): no rules are checked, no links or pins follow. */
    trash: v.boolean(),
    /** A folder move carries its hidden rows too (`files.whole-folder-moves`); absent on older records. */
    wholeFolder: v.optional(v.boolean()),
    state: v.union(v.literal("moving"), v.literal("moved")),
    /** The mover's clearance: a row it could not see is left behind, never moved unjudged. */
    scope: v.union(v.literal("private"), v.literal("team")),
    grantedNames: v.array(v.string()),
    /** The rules' version the move was judged under, in file mode; a page waits for a re-carry when it moves. */
    privacyEtag: v.union(v.string(), v.null()),
    /** The last path under `from` a page reached, and which walk this is: a second walk from the start ends it. */
    cursor: v.optional(v.string()),
    pass: v.number(),
    /** The moved folder's parent before the move: retired at the end if the move emptied it. */
    oldParentId: v.optional(v.id("nodes")),
    /** Rows moved, and rows left at the old name (taken, unkeyed or not the mover's to see). */
    moved: v.number(),
    left: v.number(),
    now: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    /**
     * A whole-folder archive batch's durable plan (`rowMoveBatch.ts`): the planned moves, the committed prefix and
     * their narrowing undo, so a stopped request's watchdog can roll it back whole. Absent on ordinary moves.
     */
    batch: v.optional(
      v.object({
        state: v.union(v.literal("applying"), v.literal("rolling_back")),
        moves: v.array(
          v.object({
            from: v.string(),
            to: v.string(),
            kind: v.union(v.literal("file"), v.literal("folder")),
            internal: v.boolean(),
            rootSeen: v.boolean(),
            rows: v.number(),
            tooLarge: v.boolean(),
          }),
        ),
        committed: v.number(),
        undoByMove: v.array(
          v.array(
            v.object({
              rowId: v.id("nodes"),
              kind: v.union(v.literal("narrow"), v.literal("pin")),
              previousAccess: v.union(v.null(), v.object({ base: v.union(v.literal("private"), v.literal("team")) })),
            }),
          ),
        ),
        reverseId: v.optional(v.id("rowMoves")),
        reverseIndex: v.optional(v.number()),
      }),
    ),
  }).index("by_workspace", ["workspaceId"]),

  /**
   * Which note links to which (decided by the owner, 2026-10-13: the tree's
   * link table moves from the workspace's search database into Convex). A
   * note's links were read at its row's `parsed` version.
   *
   * One row per link a note's text holds, parsed by the same `linkRowsOf` a
   * move's link rewrite runs (`apps/mcp/src/tree/links.js`): `source` is the
   * note's bucket key, `kind` is `path` for a link that names a path (relative
   * links resolved against the note's folder) or `name` for a bare
   * `[[name]]`, resolved only when read. Names of notes, as the `nodes` rows
   * are; **never note text**, and never who may see either end: the map and a
   * move judge that with `canSee` when they read.
   */
  nodeLinks: defineTable({
    workspaceId: v.id("workspaces"),
    source: v.string(),
    kind: v.union(v.literal("path"), v.literal("name")),
    target: v.string(),
  })
    .index("by_workspace_source", ["workspaceId", "source"])
    .index("by_workspace_target", ["workspaceId", "target", "kind"]),

  /**
   * How far the facts fill (links and front matter) has followed the tree. A
   * first fill walks every note (`after` is the last key it reached,
   * `startSeq` the change log's position when it began); after that, `seq` is
   * the last change-log row whose note has been read. Positions, never text.
   */
  nodeFactState: defineTable({
    workspaceId: v.id("workspaces"),
    ready: v.boolean(),
    seq: v.number(),
    after: v.optional(v.string()),
    startSeq: v.optional(v.number()),
    /** A pass that ran this recently holds the fill. */
    leaseAt: v.optional(v.number()),
    /** Notes whose read failed, tried again by the next pass and counted as unparsed until then. */
    retry: v.optional(v.array(v.string())),
    /** Why most of them failed, a `readFailure.js` word: what admin says. */
    retryKind: v.optional(v.string()),
    /** Passes in a row that read and still failed some, so a hiccup is told from a note that never reads. */
    retryPasses: v.optional(v.number()),
    /** The props version (`PROPS_VERSION`) every row has been read at: an older one re-reads the rows predating it. */
    propsVersion: v.optional(v.number()),
    /** How far that re-read has walked, by path (`""` before the first). */
    upgradeAfter: v.optional(v.string()),
  }).index("by_workspace", ["workspaceId"]),

  /**
   * The chaos score's closing number each day, for both audiences, so the
   * app and `orient` can say what it was a week ago (moved from the search
   * database's `chaos_daily` with the facts, 2026-10-13). Numbers only.
   */
  nodeChaosDays: defineTable({
    workspaceId: v.id("workspaces"),
    /** `YYYY-MM-DD`, UTC. */
    day: v.string(),
    all: v.number(),
    team: v.number(),
  }).index("by_workspace_day", ["workspaceId", "day"]),

  /**
   * One workspace's id-copy pass (phase "copy" of the move from path keys to
   * id keys): how far it has got, what it found, and whether it is done.
   * Counts, times and fixed labels only, never a path; `cursor` is the last
   * path paged, read only by the pass. `runId` names one pass, so a page that
   * was handed out before a restart records nothing.
   */
  noteIdCopies: defineTable({
    workspaceId: v.id("workspaces"),
    status: v.union(v.literal("idle"), v.literal("copying"), v.literal("done"), v.literal("failed")),
    runId: v.number(),
    cursor: v.optional(v.string()),
    /** Live files the pass has scanned, and how many have a copy that is still true at the end. */
    files: v.number(),
    copied: v.number(),
    failed: v.number(),
    /** At most `FAILURES_MAX` path-free entries: the note's id and a fixed reason. */
    failures: v.array(v.object({ noteId: v.string(), reason: v.string() })),
    error: v.optional(v.string()),
    /** The last check against the bucket: how many id copies were checked, and how many were missing or differed. */
    diagnosis: v.optional(
      v.object({ checkedAt: v.number(), checked: v.number(), missing: v.number(), differs: v.number() }),
    ),
    /** A page in flight holds the pass; another one waits. */
    leaseAt: v.optional(v.number()),
    /**
     * The change log's newest `seq` when this pass began (`beginCopyPass`). The
     * cron starts a finished pass again only once the log has moved past it, so
     * an unchanged tree is not read again every fifteen minutes.
     */
    passSeq: v.optional(v.number()),
    /**
     * The workspace's flip to keyed rows started at this time (`keys` mode).
     * Every workspace is keyed now (2026-10-22) and nothing reads this to
     * decide it; kept on the row as history.
     */
    keyedAt: v.optional(v.number()),
    /** The one recheck of this keyed workspace's rows against their keys was started then (`lib/noteIds/keyedRecheck.ts`). */
    keyedRecheckAt: v.optional(v.number()),
    /** The flip found no live file row left unkeyed: every row a copy covers is keyed. */
    keyedDoneAt: v.optional(v.number()),
    /** Rows the flip has keyed so far: a counter, so the admin report never reads a whole tree. */
    flipped: v.optional(v.number()),
    /**
     * The old-copy cleanup (`lib/cleanup/`, `functions/noteIdsCleanup.ts`): a Count
     * of the path copies a Delete would remove, and a Delete's progress. Counts,
     * times and fixed labels only; `cursor` is the bucket listing's position.
     * `runId` names the run, so a page of an earlier run records nothing.
     */
    cleanup: v.optional(
      v.object({
        runId: v.number(),
        running: v.optional(v.union(v.literal("count"), v.literal("delete"))),
        /** What the staff asked for, and when: written by the public function, read by the gate's record. */
        mode: v.optional(v.union(v.literal("count"), v.literal("delete"))),
        requestedAt: v.optional(v.number()),
        countedAt: v.optional(v.number()),
        /** Keys a Delete would remove, and how many of them no tree row's path or key ever named. */
        toDelete: v.number(),
        unclaimed: v.number(),
        /** Live notes still read from a path rather than their id key. A Delete needs zero. */
        readingPaths: v.number(),
        startedAt: v.optional(v.number()),
        finishedAt: v.optional(v.number()),
        deleted: v.number(),
        /** Keys a page could not delete, by fixed reason, with a count per reason. */
        failed: v.array(v.object({ reason: v.string(), count: v.number() })),
        cursor: v.optional(v.string()),
        /** A fixed label when the run stopped on a failure it could not retry. */
        error: v.optional(v.string()),
      }),
    ),
    updatedAt: v.number(),
  }).index("by_workspace", ["workspaceId"]),

  /**
   * RETIRED 2026-10-22 (`docs/decisions/storage-and-credentials/notes-by-id.md`).
   * The switch and its pause are gone: every workspace is keyed. The row stays
   * only because prod holds it at `keys` and the id-layout query still reads
   * `mode`. Nothing writes it now. Remove the table, and the
   * rows, with those readers.
   */
  noteIdLayout: defineTable({
    paused: v.boolean(),
    mode: v.union(v.literal("paths"), v.literal("ids"), v.literal("keys")),
    updatedAt: v.number(),
    updatedBy: v.optional(v.string()),
  }),

  /**
   * The migration's one switch, a single row (absent means running). Staff
   * pause it from admin › Search › Indexes; while paused nothing new starts,
   * changes only mark trees dirty, and a running sweep stops at its next pass.
   */
  nodeMigration: defineTable({
    paused: v.boolean(),
    // retired 2026-10-22: the rows are the only authority; no flag is read.
    privacyAuthority: v.optional(v.boolean()),
    // retired 2026-10-22: reads always answer from `nodeAccess`; no source switch.
    accessSource: v.optional(v.union(v.literal("file"), v.literal("shadow"), v.literal("rows"))),
    /**
     * When the pinned workspace's `team` rows were given the `accounts` grant (`functions/pinnedAccounts.ts`).
     * From then on a pin reader reads as a guest (`lib/pinnedReaders.ts`); until then, at `team` as before.
     */
    pinnedAccountsAt: v.optional(v.number()),
    /** When a page of that migration last ran: a pass is in flight while this is recent (`PINNED_ACCOUNTS_IN_FLIGHT_MS`). */
    pinnedAccountsPageAt: v.optional(v.number()),
    /** When its second pass finished: from then on the cron that starts it reads this one row and stops. */
    pinnedAccountsDoneAt: v.optional(v.number()),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("users")),
  }),
};
