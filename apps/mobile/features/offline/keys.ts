import type { VisibilityTier } from "../console/visibility";

/**
 * What a cached thing is filed under.
 *
 * Every key this feature writes goes through here, for four reasons that are
 * each a bug that would otherwise be found in production.
 *
 * **The version segment.** `v2` is in every key. A change to the shape of what
 * is stored bumps it, and the old keys are then unreachable rather than being
 * fed to a parser that no longer understands them — the difference between "an
 * update quietly starts with a cold cache" and "an update crashes on launch
 * reading a record it wrote last month". `sweep()` deletes them.
 *
 * **The workspace segment.** A person belongs to many contexts and the console
 * switches between them; a cache keyed only by path would show one context's
 * note under another's name. Non-negotiable #4 makes that a tenancy question
 * rather than a caching one, so the workspace id is not optional anywhere here.
 *
 * **The scope segment.** A copy of what the bucket said is a copy *filtered by
 * the clearance the reader had at the time*: `scopeForRole` in
 * `functions/files.ts` reads an owner at `private` and narrows everybody else
 * to `team` before a single object is listed or fetched. Membership is a row in
 * the control plane and an owner can change it from another machine, so a copy
 * taken at `private` outlives the clearance that produced it — and nothing on
 * this device hears about the demotion. `forgetContextCopies` fires when a
 * context *leaves* your list, which a demotion does not do.
 *
 * An offline cache cannot re-check authorization: there is nobody to ask. So
 * the clearance is part of the key rather than a field beside the value. A
 * team-level session looks under a key that does not exist and takes a round
 * trip; a stored field would need a comparison at every read, and a comparison
 * is something a later call site can forget. It is the same reason this file
 * already refuses to make the workspace optional.
 *
 * Only `note` and `listing` carry one — see `ScopedKind` below.
 *
 * **The separator.** `U+001F` cannot appear in a bucket path —
 * `assertSafePrefix` in the gateway's adapter rejects control characters, and
 * every key the product writes goes through it. A `/`, a `:` and a space can
 * and do, so a key built from any of those is a key two different notes can
 * collide on. `parseKey` therefore splits on something no path can contain, and
 * round-trips rather than pattern-matching.
 *
 * It is spelled as an escape rather than typed as a raw byte: a control
 * character sitting in a source file makes the file binary to `grep` and is
 * invisible in every diff it ever appears in.
 *
 * ## What a version bump costs, which is not nothing
 *
 * The version segment is shared by all four kinds, so bumping it orphans the
 * two that are somebody's **typing** — a draft and a queued write — alongside
 * the two that are disposable copies. `sweep()` then deletes them, silently, on
 * the first mount after the upgrade.
 *
 * This particular bump is free, and the reason is a fact about the history
 * rather than a property of the design: `v1` was introduced by the commit that
 * is currently the tip of `main`, so no build carries it and no device holds a
 * `v1` key. **The next one will not be free.** This app pins one
 * `runtimeVersion` and delivers everything over the air (CLAUDE.md, "One
 * runtime version, pinned"), so an update lands on installs that have been
 * queueing writes for months. Anybody bumping this again should either land it
 * before a release or decide, deliberately, that a queue may be discarded —
 * rather than find out afterwards from somebody whose unsent edits went. The
 * shape of the alternative, if that decision ever goes the other way: only the
 * two *scoped* kinds changed layout here, and an old-shape key is detectable
 * by its segment count, so a migration could retire those and leave the typing
 * alone at the cost of a second "this version cannot read it" rule.
 */

const NAMESPACE = "context.lc.offline";
const VERSION = "v2";
/** ASCII unit separator. See the file comment — not a space, not a slash. */
const SEP = "\u001f";

/**
 * How much of a context a session could see when it took a copy.
 *
 * Derived from the console's own tier type rather than re-spelled, so there is
 * one vocabulary for this in the app: `visibilityTierForRole` is the single
 * place the console decides it, and `__tests__/consoleVisibility.test.ts`
 * already pins that against the control plane's `scopeForRole`.
 *
 * `unknown` is excluded because it is a *state*, not a clearance — the moment
 * before the context list has landed. There is no honest key for it: filing
 * under `private` would put a note behind a clearance nobody has established,
 * and filing under `team` would offer it to a team-level session. So a caller
 * that does not know yet writes nothing and reads nothing.
 */
export type CacheScope = Exclude<VisibilityTier, "unknown">;

/** A copy of what the bucket answered, and therefore filtered by a clearance. */
export type ScopedKind =
  /** A note's body and etag as last read from the bucket. */
  | "note"
  /** One folder's listing. */
  | "listing"
  /** Durable CRDT state and pending updates for a collaboration-owned note. */
  | "collaboration";

/**
 * The person's own typing, which no clearance produced.
 *
 * Deliberately *not* scoped. A draft and a queued write are the only copy of
 * something somebody wrote — the two things `sweep` is forbidden to touch — and
 * keying them by clearance would orphan them on a role change: `waitingOnDevice`
 * would still count them, so the console would warn about unsent work it could
 * then neither show nor drain. They are also not a disclosure route: a draft is
 * only ever restored *after* a note has been read (`openNote` calls `restoreFor`
 * with the note already in hand), so a body this session may not read takes its
 * draft with it, and a queued write is refused by the server like any other.
 */
export type UnscopedKind =
  /** An unsaved draft, which is not the same thing as a queued write. */
  | "draft"
  /** The write queue. One record for the whole context, not one per note. */
  | "outbox"
  /** Pending property changes, one queue per workspace. */
  | "change"
  /** One message written on Agent Mail while offline, waiting to go (`mailOutbox.ts`). */
  | "mail"
  /**
   * One row of the context list, so a cold start with no network knows which
   * contexts exist and what this person's role in each one is.
   *
   * Unscoped because it is not a copy of a bucket answer — it holds a slug, a
   * display name and a role, and no note content of any kind. It is also not
   * somebody's typing, which is the distinction `isOwnTyping` below exists to
   * make: it is disposable, it is swept by age, and a purge may take it.
   *
   * **A remembered role is the role as it was at the last load.** `private` is
   * `role === "owner"` and nothing else (`visibilityTierForRole`, mirroring
   * `scopeForRole`). The owner role of a personal workspace cannot be taken
   * away: `setMemberRole` refuses with `CANNOT_CHANGE_OWNER_ROLE`,
   * `removeMember` with `CANNOT_REMOVE_OWNER`, `leaveWorkspace` with
   * `OWNER_CANNOT_LEAVE`. A co-owner of a shared workspace can be stepped down,
   * and until their device reconnects an offline start still opens the private
   * notes it already holds. The owner accepted that on 2026-12-24
   * (`docs/decisions/identity-and-access/co-owners.md`), because remembering
   * them at `team` left every shared workspace's owner with an empty workspace
   * offline: their copies are filed at `private`.
   *
   * `__tests__/ownerRoleIsPermanent.test.ts` in `apps/convex` pins which owner
   * roles can narrow.
   */
  | "context"
  /**
   * Whether this device downloads a workspace's notes (`downloadChoice.ts`).
   * A setting, not a copy and not anybody's typing: purged with the
   * workspace, never aged out.
   */
  | "download"
  /** Which of Context's apps is off in a workspace (`../meetings/switchedOff.ts`). A setting, as `download` is. */
  | "appsOff";

/** What a key can be about. */
export type Kind = ScopedKind | UnscopedKind;

/*
  Spelled as records rather than as arrays so that adding a member to `Kind` or
  to `CacheScope` without deciding which half it belongs to is a compile error
  rather than a key that silently parses the wrong way. The sets `parseKey`
  checks are derived from them, so the two representations cannot disagree.
*/
const SCOPED: Record<ScopedKind, true> = { note: true, listing: true, collaboration: true };
const UNSCOPED: Record<UnscopedKind, true> = { draft: true, outbox: true, change: true, mail: true, context: true, download: true, appsOff: true };

/**
 * The kinds that are the only copy of something a person typed.
 *
 * `sweep` may not evict these and `keysForDepartedContexts` may not purge
 * them; everything else under this namespace is a derivative that a server can
 * produce again. Until a context row existed those two rules could both be
 * spelled "has no clearance", because unscoped and untyped were the same set.
 * They are not the same idea, and conflating them is how a later kind that is
 * neither a bucket copy nor somebody's typing ends up immortal by accident.
 *
 * Spelled as a record over `Kind` so that adding a kind without deciding which
 * side of this line it falls on is a compile error.
 */
const OWN_TYPING: Record<Kind, boolean> = {
  note: false,
  listing: false,
  collaboration: true,
  draft: true,
  outbox: true,
  change: true,
  mail: true,
  context: false,
  download: false,
  appsOff: false,
};

/** Whether this kind is somebody's own typing, and therefore never disposable. */
export function isOwnTyping(kind: Kind): boolean {
  return OWN_TYPING[kind];
}
const SCOPES: Record<CacheScope, true> = { private: true, team: true };

/**
 * Every clearance a copy can be filed under.
 *
 * Derived from `SCOPES` rather than written out again, for the reason the
 * records above exist at all: a caller that has to visit *all* of them — the
 * one that clears a note's plaintext copies when it becomes ciphertext — must
 * not be able to miss one that a later `CacheScope` adds.
 */
export const CACHE_SCOPES: readonly CacheScope[] = Object.keys(SCOPES) as CacheScope[];

const SCOPED_KINDS: ReadonlySet<string> = new Set(Object.keys(SCOPED));
const UNSCOPED_KINDS: ReadonlySet<string> = new Set(Object.keys(UNSCOPED));
const KNOWN_SCOPES: ReadonlySet<string> = new Set(Object.keys(SCOPES));

export interface ParsedKey {
  kind: Kind;
  /** The clearance the copy was taken at; `null` for a kind that carries none. */
  scope: CacheScope | null;
  workspaceId: string;
  /** The bucket path, or `""` for a kind that has none (`outbox`). */
  path: string;
}

const PREFIX = `${NAMESPACE}${SEP}${VERSION}${SEP}`;

/**
 * A key for something that is not a copy of a bucket answer.
 *
 * Typed to `UnscopedKind` on purpose: `keyFor("note", …)` is a **compile
 * error**, so a call site cannot file a cached body under no clearance at all
 * by forgetting an argument. That is the whole reason the scope is in the key
 * rather than beside the value — a rule the compiler enforces beats a rule the
 * reviewer enforces.
 */
export function keyFor(kind: UnscopedKind, workspaceId: string, path = ""): string {
  return `${PREFIX}${kind}${SEP}${workspaceId}${SEP}${path}`;
}

/** A key for a copy of what the bucket said, filed under the clearance that read it. */
export function scopedKeyFor(
  kind: ScopedKind,
  scope: CacheScope,
  workspaceId: string,
  path: string,
): string {
  return `${PREFIX}${kind}${SEP}${scope}${SEP}${workspaceId}${SEP}${path}`;
}

/**
 * The clearances a session at `scope` may be served a copy from, best first.
 *
 * **This function is the direction, and the direction is the security
 * property.** `private` is a superset of `team` — everything a team-level
 * session may read, an owner may read too — so a copy taken at `team` may be
 * served to an owner, and a copy taken at `private` may never be served to a
 * team-level session. Adding `"private"` to the `team` answer is the one-line
 * way to put the leak back.
 *
 * Losing the widening fails the other way: an owner misses the copies they took
 * while they were a member, and pays a round trip. That is why this is a
 * widening applied at the read rather than a comparison applied to a record —
 * what forgetting it costs is a cache miss, not a disclosure.
 *
 * The order is by clearance and not by age, so an owner holding both copies of
 * one note gets the one their own reads keep refreshing. Either way the caller
 * is handed `cachedAt` and the console prints it, which is the rule that makes
 * "which copy" a question about staleness rather than about correctness. It
 * also means a session at `private` spends a second `get` only on a *miss*: a
 * hit answers on the first key.
 */
export function readableAt(scope: CacheScope): readonly CacheScope[] {
  return scope === "private" ? ["private", "team"] : ["team"];
}

/** `null` for anything this version did not write — another app's key, or v1's. */
export function parseKey(key: string): ParsedKey | null {
  if (!key.startsWith(PREFIX)) return null;
  const parts = key.slice(PREFIX.length).split(SEP);

  /*
    The arity is decided by the kind and checked against it, rather than read as
    "however many segments turned up". A `note` key with three segments is a key
    from a shape that has no clearance in it — impossible under this version's
    prefix today, and exactly what a half-finished migration would leave — and
    it is refused rather than parsed as though the clearance had been checked.
  */
  if (parts.length === 3) {
    const [kind, workspaceId, path] = parts as [string, string, string];
    if (!UNSCOPED_KINDS.has(kind)) return null;
    if (workspaceId === "") return null;
    return { kind: kind as UnscopedKind, scope: null, workspaceId, path };
  }
  if (parts.length === 4) {
    const [kind, scope, workspaceId, path] = parts as [string, string, string, string];
    if (!SCOPED_KINDS.has(kind)) return null;
    if (!KNOWN_SCOPES.has(scope)) return null;
    if (workspaceId === "") return null;
    return { kind: kind as ScopedKind, scope: scope as CacheScope, workspaceId, path };
  }
  return null;
}

/**
 * Keys this feature owns but this version cannot read.
 *
 * Anything under the namespace whose version segment is not the current one.
 * Deliberately *not* "everything that fails `parseKey`" — that set includes
 * every key belonging to some other part of the app, and a cache sweep that
 * deletes other people's data is a much worse bug than a stale record.
 */
export function isStaleVersion(key: string): boolean {
  return key.startsWith(`${NAMESPACE}${SEP}`) && !key.startsWith(PREFIX);
}

/** Every key this feature owns, current version or not. For sign-out. */
export function ownedKeys(keys: readonly string[]): string[] {
  return keys.filter((key) => key.startsWith(`${NAMESPACE}${SEP}`));
}

/**
 * Everything a "forget this context" has to take.
 *
 * This version's keys for that workspace, **and every stale-version key**. The
 * second half is not sloppiness: a stale key cannot be attributed to a
 * workspace at all — its layout belongs to a shape this version does not parse
 * — so the choice is between taking them all and leaving a left context's note
 * bodies on the device until the age bound catches them thirty days later.
 * `sweep()` already deletes exactly that set unconditionally on the first mount
 * after an upgrade, so nothing goes here that was not already going; what
 * changes is that leaving a context stops depending on a sweep having run
 * first.
 *
 * It is a function because `forgetWorkspace` clears and `forget.ts` verifies,
 * and two copies of "which keys is this about" is how a clear ends up
 * reporting `cleared` over records it never looked at.
 */
export function keysForWorkspace(keys: readonly string[], workspaceId: string): string[] {
  return keys.filter((key) => isStaleVersion(key) || parseKey(key)?.workspaceId === workspaceId);
}

/**
 * The copies whose membership ended somewhere this device never saw.
 *
 * `keysForWorkspace` answers "which keys are this context's" for the one
 * transition the console witnesses — somebody pressing Leave. This answers the
 * complement: given the set of contexts the server still lists for this person,
 * which cached *bucket answers* belong to a context that is no longer in it.
 * Being removed by an owner, a shared context being deleted, a grant revoked —
 * none of those produce an event on this machine, and the context list is the
 * only place their consequence shows up.
 *
 * Two deliberate narrowings, and neither is caution for its own sake:
 *
 *  - **Never somebody's typing.** A `note`, a `listing` and a `context` row
 *    are all derivatives the server can produce again; a `draft` or an
 *    `outbox` record exists nowhere else. `sweep` is forbidden to touch those
 *    two for the same reason, and a purge driven by a list that can arrive
 *    late or short must be more careful than `sweep`, not less.
 *  - **Stale-version keys are left.** `keysForWorkspace` takes them precisely
 *    because they cannot be attributed to a workspace; here that same fact
 *    makes "is this one of the contexts in the list" unanswerable, and a purge
 *    that guesses would delete an unreadable *draft*. `sweep` removes the whole
 *    stale set unconditionally on the first mount after an upgrade, so nothing
 *    survives here that anything else was taking.
 *
 * An empty `known` returns nothing. A caller that does not yet know the list
 * and a person who genuinely has no contexts are indistinguishable at this
 * boundary, so the distinction is made by the caller and the safe answer is the
 * one this function gives when it is not made.
 *
 * Spelled as `isOwnTyping` rather than as a list of kinds, so a kind added
 * later is taken by default and only a deliberate "this is the only copy"
 * keeps it. It used to read "has a clearance", which was the same set while
 * every unscoped kind was typing — and would have quietly exempted the
 * `context` row, leaving a removed context named on the device until the age
 * bound reached it.
 */
export function keysForDepartedContexts(
  keys: readonly string[],
  known: readonly string[],
): string[] {
  if (known.length === 0) return [];
  const live = new Set(known);
  return keys.filter((key) => {
    const parsed = parseKey(key);
    if (parsed === null || isOwnTyping(parsed.kind)) return false;
    return !live.has(parsed.workspaceId);
  });
}
