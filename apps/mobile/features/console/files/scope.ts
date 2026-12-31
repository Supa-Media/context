/**
 * Who can read this note, as one control with three positions.
 *
 * The lock beside Share used to have two: `private` and `team`, straight off
 * the privacy manifest. There is a third audience now — an unlisted link, which
 * whoever holds can open without signing in — and it is deliberately NOT a
 * third value in `privacy.md`. That file is the stable on-bucket format
 * (non-negotiable #3) and it is parsed by a gateway that fails *closed* on a
 * rule it does not understand, so a third word in it would make every note in
 * the bucket private for anybody on an older deployment. It is a share row
 * instead — `recipientKind: "anyone"` — which is why this module has to compose
 * two sources rather than read one field.
 *
 * Pure, and that is the rule rather than a preference: `shareViewer.test.ts`
 * records that across a sabotage sweep of this codebase every guard expressed
 * as a pure module was held and every guard expressed inside a component was
 * not. The console's copy of "what is this note's audience" is exactly the kind
 * of thing that rots inside a `useMemo`.
 */

import type { SettableVisibility, Visibility } from "./types";
import {
  ALL_USERS_NAME,
  allUsersDetail,
  audienceDetail,
  audienceName,
  membersDetail,
  membersName,
  type AudienceContext,
} from "../privacy/audience";

/**
 * The positions, widest last (`docs/decisions/privacy-and-sharing/all-context-users.md`). In the pinned workspace
 * (`offersAllUsers`) `members` is Members of @slug, base `team` (or, written before 2026-10-19, base `private` plus
 * the built-in members grantee), and `team` is All Context users, base `team` plus the built-in `accounts` grant.
 * Elsewhere `team` is Everyone in @slug, and `members` (base `private` plus the members grantee) reaches the same
 * people and is offered only to show a note already set that way (`audiencePositions`).
 */
export type NoteScope = "private" | "members" | "team" | "anyone";

/**
 * The step a visibility move writes: a tier, the Members position, or All Context users (`accounts`, the pinned
 * workspace only: base `team` plus the accounts grant). The server writes Members in the pinned workspace as the
 * pin readers read it then (`apps/mcp/src/workspaceStore/accessWrite.js`), and as base `private` plus every member elsewhere.
 */
export type ScopeVisibility = SettableVisibility | "members" | "accounts";

/**
 * What the control shows, from the manifest's answer and whether a live
 * unlisted link exists.
 *
 * **A private note is `private` however many links point at it**, and that
 * asymmetry is the whole reason this is a function rather than a field. The
 * server re-derives visibility from the live `privacy.md` on every read, so a
 * link over a note that has since been made private grants nothing — and a
 * globe drawn over a note nobody can actually open would be the control lying
 * in the one direction that matters, telling somebody they have published
 * something they have not. The stale row is harmless and invisible; taking it
 * back is what pressing through to `private` already does.
 */
export function scopeOf(
  visibility: Visibility,
  hasOpenLink: boolean,
  membersGranted = false,
  /** In the pinned workspace: whether the row carries the accounts grant, `undefined` while its list loads. */
  accountsGranted?: boolean,
): NoteScope {
  // A group rule lands here as "private", which is the right POSITION for this
  // three-way control — it is not team, and the step out of it is a deliberate
  // widening the owner presses. It is not the right WORD, and this function
  // does not produce one: `visibilityWord` names the group, and the two must
  // not be confused. A control position is not a label.
  //
  // A members grant on a private row is the Members position, read before anything that would call it
  // Restricted: drawing a note every member can open as "owners only" understates who has it.
  if (visibility !== "team") return membersGranted ? "members" : "private";
  if (hasOpenLink) return "anyone";
  // The pinned workspace: `team` without the accounts grant is Members. While the list loads it reads as All
  // Context users, the wider of the two, so a note is never drawn as reaching fewer people than it does.
  return accountsGranted === false ? "members" : "team";
}

/**
 * Which positions the audience menu offers, widest last. Members in the pinned workspace, where the list can be
 * written (`setGrantees` and the rows: the share dialog's `grants`); anywhere a note is already there, so its
 * position is never drawn as one it is not.
 */
export function audiencePositions(options: {
  offersAllUsers: boolean;
  membersWritable: boolean;
  scope: NoteScope;
  linkable?: boolean;
}): NoteScope[] {
  const members = options.scope === "members" || (options.offersAllUsers && options.membersWritable);
  const positions: NoteScope[] = members ? ["private", "members", "team", "anyone"] : ["private", "team", "anyone"];
  return options.linkable === false ? positions.filter((position) => position !== "anyone") : positions;
}

/**
 * One step of moving a note between positions.
 *
 * Data rather than a callback, so the *order* is testable without a server.
 * Two different subsystems are involved — the privacy manifest and a share row
 * — and which one moves first is a decision rather than an implementation
 * detail; see below.
 */
export type ScopeStep =
  | { kind: "visibility"; to: ScopeVisibility }
  | { kind: "openLink"; on: boolean };

/**
 * How to get from here to there.
 *
 * **Closing takes the link back before it narrows the manifest**, and the order
 * is chosen for what a half-completed move leaves behind. Either order is safe
 * once both steps land, and either single failure is safe too — but a failed
 * revoke after a successful narrowing leaves an owner who pressed "make this
 * private" looking at a private note with a live link row beside it, which is
 * the state this control exists to never show. Revoking first fails the other
 * way: the link is gone, the note is still team-visible, and the icon says so.
 *
 * Widening never needs two steps, because `anyone` is only ever reached from
 * `team` — the cycle passes through it — so the note is already published to
 * the team when the link is minted. Reaching `anyone` from `private` would
 * need both, and is deliberately not a move this control offers: publishing
 * straight from private to the internet in one press is the accident worth
 * making impossible.
 */
export function stepsTo(from: NoteScope, to: NoteScope, offersAllUsers = false): ScopeStep[] {
  if (from === to) return [];
  const closeLink: ScopeStep[] = from === "anyone" ? [{ kind: "openLink", on: false }] : [];
  // Below `team` (Restricted, Members) the row is private, or in the pinned workspace has no accounts grant:
  // reaching `team` or a link writes the tier first.
  const narrow = from === "private" || from === "members";
  // In the pinned workspace `team` is All Context users, which is a grant as well as a tier.
  const wide: ScopeStep = { kind: "visibility", to: offersAllUsers ? "accounts" : "team" };
  if (to === "private" || to === "members") {
    return [...closeLink, { kind: "visibility", to }];
  }
  if (to === "team") {
    // From a link in the pinned workspace the row may be Members with a link, so the grant is written either way.
    return [...closeLink, ...(narrow || (offersAllUsers && from === "anyone") ? [wide] : [])];
  }
  // `anyone`. Reached from `team` by the cycle; from below it also has to
  // publish, which the cycle never asks for but a caller could.
  return [...(narrow ? [wide] : []), { kind: "openLink", on: true }];
}

/**
 * What each position is called, and what it costs, in the words the control
 * prints.
 *
 * **A function of the context rather than a constant, because the honest name
 * of the middle position is the workspace's own.** It said "Workspace" — a
 * word that names a set the reader cannot check — and now says "Everyone in
 * @supa", which they can check against the People list. That is the whole
 * change asked for by an owner who could not answer "what's team? what's
 * private?" from the screen in front of them.
 *
 * The sentences live in `privacy/audience.ts` so this module and the tree, the
 * breadcrumb and the privacy panel cannot drift into three vocabularies for one
 * question. `detail` is deliberately about who ends up able to read it, never
 * about the mechanism: "creates an unlisted share row" is true and answers a
 * question nobody asked.
 */
export function scopeLabels(
  context: AudienceContext,
): Record<NoteScope, { label: string; detail: string }> {
  return {
    private: {
      label: audienceName("private", context),
      detail: audienceDetail("private", context),
    },
    members: {
      label: membersName(context),
      detail: membersDetail(context),
    },
    team:
      context.offersAllUsers === true
        ? { label: ALL_USERS_NAME, detail: allUsersDetail(context) }
        : { label: audienceName("team", context), detail: audienceDetail("team", context) },
    anyone: {
      label: "Anyone with the link",
      detail: "No account needed. Anybody holding the link can read it.",
    },
  };
}

/**
 * The sentence somebody has to agree to before a note gets a public link.
 *
 * Its own export so the wording is testable and cannot drift from what
 * `createLinkShare` does — the same reason `describeOpenLink` lives in
 * `shares.ts`. This is the step the padlock used to take on one unlabelled tap.
 */
export function describeGoingPublic(name: string): string {
  return (
    `${name} will be readable by anybody who has the link, without signing in. ` +
    "The notes it links to are not included. You can take the link back at any time."
  );
}
