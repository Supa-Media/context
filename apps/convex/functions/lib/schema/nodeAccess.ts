import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Who may see a tree row beyond its folder's default, as rows (phase 1 of
 * `docs/decisions/app-and-console/convex-tree.md`). Inert until phase 2: nothing
 * reads these to answer a person; `lib/nodes/accessBackfill.ts` derives them
 * from the workspace's privacy rules, and a share adds rows of its own.
 *
 * A row's base is `nodes.access` (`private` or `team`); its grants are the
 * rows here. Grantees are flattened (`granteeKind` plus one id field) because
 * a nested object cannot be indexed safely.
 */
export const nodeAccessTables = {
  /**
   * One grant on one tree row: a group, a person, or an email awaiting an
   * account, at `view` or `edit`.
   *
   * `source` says who wrote it. `privacy.md` rows are derived from the rules
   * and replaced whole on every derivation; `share` rows are an owner's
   * explicit grant and are never touched by one.
   */
  nodeAccess: defineTable({
    workspaceId: v.id("workspaces"),
    nodeId: v.id("nodes"),
    // `members`: every real member of the workspace (`lib/nodes/rowAccess.ts`), no id field.
    // `accounts`: every signed-in Context account, in the pinned workspace only (`rowAccess.ts`), no id field.
    granteeKind: v.union(v.literal("user"), v.literal("group"), v.literal("email"), v.literal("members"), v.literal("accounts")),
    granteeUserId: v.optional(v.id("users")),
    granteeGroupId: v.optional(v.id("workspaceGroups")),
    granteeEmail: v.optional(v.string()),
    role: v.union(v.literal("view"), v.literal("edit")),
    grantedBy: v.optional(v.id("users")),
    at: v.number(),
    // retired 2026-10-22: "privacy.md" is kept only so rows written before the file mode was removed still validate; no code writes it.
    source: v.union(v.literal("privacy.md"), v.literal("share"), v.literal("owner")),
  })
    .index("by_node", ["nodeId"])
    .index("by_workspace", ["workspaceId"])
    .index("by_workspace_user", ["workspaceId", "granteeUserId"])
    .index("by_workspace_group", ["workspaceId", "granteeGroupId"])
    .index("by_workspace_email", ["workspaceId", "granteeEmail"])
    // Across every workspace, for the outsider path (`lib/grants/outsider.ts`): the grants one account holds
    // anywhere. Candidates only; each is re-derived from its workspace's live rows before anything is shown.
    .index("by_grantee_user", ["granteeUserId"])
    .index("by_grantee_email", ["granteeEmail"]),

  /**
   * One workspace's access derivation: the version of its rows (bumped by
   * every finished derivation), the `privacy.md` version they came from, and
   * what the rules name that nothing could resolve. Paths and handles only,
   * never note text.
   */
  nodeAccessState: defineTable({
    workspaceId: v.id("workspaces"),
    version: v.number(),
    migratedFromEtag: v.optional(v.string()),
    /** retired 2026-10-22: what file-mode rules said (rulesDigest.ts was deleted). Unused; kept, no migration. */
    migratedFromDigest: v.optional(v.union(v.string(), v.null())),
    migratedAt: v.optional(v.number()),
    orphans: v.array(
      v.object({
        kind: v.union(v.literal("override"), v.literal("unresolved"), v.literal("folder")),
        path: v.string(),
        handle: v.optional(v.string()),
        visibility: v.optional(v.string()),
      }),
    ),
    /**
     * Every row that carries a setting or a grant, as `accessRowsOf` reads
     * them, rebuilt by each finished derivation. Absent while a derivation is
     * walking (the readers scan the rows then) and whenever the set is too
     * large for one document (`accessBackfill.ts`, `SNAPSHOT_MAX_ROWS`).
     */
    /**
     * Access asked for on a path that has no row yet (rows mode, `setAccess`): a note's tier
     * written before the note's row is born. Applied to the row when it is inserted at this path
     * (`convexNodeTable.insert`), and dropped unapplied after an hour. Until then readers judge a
     * private one as a private override, so the path is closed while it waits; a team one is not
     * rendered, and the path inherits. A folder's kind says which row it is for.
     */
    pending: v.optional(
      v.array(
        v.object({
          path: v.string(),
          kind: v.union(v.literal("file"), v.literal("folder")),
          base: v.union(v.literal("private"), v.literal("team")),
          at: v.number(),
        }),
      ),
    ),
    /**
     * Whether the new-context scaffold's folder defaults were derived (`nodesPrivacy.deriveNewWorkspaceRows`).
     * Its own fact, not the existence of this document: an access write can create the state before the
     * scaffold's derivation runs, and that derivation must still happen.
     */
    scaffoldDerived: v.optional(v.boolean()),
    snapshot: v.optional(
      v.array(
        v.object({
          path: v.string(),
          noteId: v.string(),
          kind: v.union(v.literal("file"), v.literal("folder")),
          base: v.optional(v.union(v.literal("private"), v.literal("team"))),
          grantees: v.array(
            v.object({
              kind: v.union(v.literal("user"), v.literal("group"), v.literal("email"), v.literal("members"), v.literal("accounts")),
              id: v.string(),
              role: v.union(v.literal("view"), v.literal("edit")),
              // Who wrote the grant, on a `user` or `email` grantee (`rowAccess.ts` `Grantee.grantedBy`).
              grantedBy: v.optional(v.string()),
              // When it was given, on the same grantees (`Grantee.grantedAt`).
              grantedAt: v.optional(v.number()),
            }),
          ),
        }),
      ),
    ),
    /**
     * Whether `snapshot` was built carrying each grant's `grantedBy` (`accessBackfill.ts` `refreshSnapshot`). A snapshot
     * from before cannot tell a grant with no granter from one whose granter was not copied, so the access set sent to
     * the workspace object says it carries no granters (`accessSet.ts` `granters`) until the next rebuild.
     */
    snapshotGranters: v.optional(v.boolean()),
    /** The same for each grant's date (`grantedAt`): a snapshot from before carries none (`accessSet.ts` `dated`). */
    snapshotDates: v.optional(v.boolean()),
  }).index("by_workspace", ["workspaceId"]),

  /**
   * Staff's last parity check of one workspace's access rows against its rules
   * (`lib/nodes/accessParity.ts`), run by `privacyRows.checkPage`. Counts and
   * the first few differences as path and clearance only, never note text.
   * `version` is the derivation version the check ran against; a check is
   * current only while `nodeAccessState.version` still equals it.
   */
  privacyRowChecks: defineTable({
    workspaceId: v.id("workspaces"),
    runId: v.number(),
    status: v.union(v.literal("running"), v.literal("done")),
    version: v.number(),
    startedAt: v.number(),
    checkedAt: v.optional(v.number()),
    checked: v.number(),
    differences: v.number(),
    sample: v.array(v.object({ path: v.string(), clearance: v.string() })),
    // retired 2026-10-22: file-mode orphan count, unused.
    orphans: v.optional(v.number()),
    /**
     * retired 2026-10-22: what the file-mode rules said when the check began (rulesDigest.ts was deleted), and
     * what the rules the rows had then been derived from said. A check stands across later derivations from
     * rules that still say the same (`checkStatus`).
     */
    rulesDigest: v.optional(v.union(v.string(), v.null())),
    derivedDigest: v.optional(v.union(v.string(), v.null())),
    /** Written by earlier checks, which compared versions rather than what the rules say. No longer read. */
    rulesEtag: v.optional(v.union(v.string(), v.null())),
    derivedEtag: v.optional(v.union(v.string(), v.null())),
  }).index("by_workspace", ["workspaceId"]),

  /**
   * The access version alone, so a reader that only needs to know whether the
   * snapshot changed does not load `nodeAccessState` (the snapshot is the
   * heavy document). Written in the same transaction as every change to
   * `nodeAccessState.version`.
   */
  nodeAccessVersions: defineTable({
    workspaceId: v.id("workspaces"),
    version: v.number(),
  }).index("by_workspace", ["workspaceId"]),

  /**
   * The workspace list `contextsForGrant` last built for one access token,
   * reused while the grant, its memberships, its group and handle names, and
   * each workspace's access version are unchanged. The snapshot is not read
   * on a hit. A revoked grant, a removed membership, or a moved version never
   * hits.
   *
   * `grantId`, `userId` and `expiresAt` are optional so a row written before
   * they existed still validates. A hit requires `expiresAt`: a row without
   * one is rebuilt, and the prune deletes one that nobody reads again. The
   * list is removed when the grant is revoked, the token is rotated, the
   * token expires, the account is deleted, or a workspace it names is deleted
   * (`lib/controlPlane/grantCacheRows.ts`).
   */
  grantResolveCache: defineTable({
    hashedAccessToken: v.string(),
    fingerprint: v.string(),
    grantId: v.optional(v.id("oauthGrants")),
    userId: v.optional(v.id("users")),
    /** When this access token stops resolving. The prune deletes a row past it. */
    expiresAt: v.optional(v.number()),
    workspaces: v.array(
      v.object({
        workspaceId: v.id("workspaces"),
        slug: v.string(),
        aliases: v.optional(v.array(v.string())),
        role: v.string(),
        kind: v.union(v.literal("personal"), v.literal("shared")),
        hosting: v.optional(v.literal("local")),
        grantedNames: v.optional(v.array(v.string())),
        setupOnly: v.optional(v.literal(true)),
        chatHome: v.optional(v.string()),
        homeOnly: v.optional(v.literal(true)),
        askerOwn: v.optional(v.literal(true)),
      }),
    ),
  })
    .index("by_token", ["hashedAccessToken"])
    .index("by_grant", ["grantId"])
    .index("by_user", ["userId"])
    .index("by_expires", ["expiresAt"]),

  /**
   * One row per workspace a saved list names, so deleting a workspace can find
   * the lists that still carry its slug and granted note names. The list
   * itself stays on `grantResolveCache`; this is only the index, rewritten
   * with the list.
   */
  grantResolveCacheWorkspaces: defineTable({
    hashedAccessToken: v.string(),
    workspaceId: v.id("workspaces"),
  })
    .index("by_token", ["hashedAccessToken"])
    .index("by_workspace", ["workspaceId"]),

  /**
   * Set once the walk that deletes cache rows from before `expiresAt` existed
   * has finished. After that the hourly prune only reads `by_expires`.
   */
  grantResolveCacheDrain: defineTable({
    done: v.boolean(),
  }),
};
