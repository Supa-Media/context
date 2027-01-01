import { ownPersonalContext } from "../console/identity";
import type { MeetingDestination } from "./protocol";

export { parseDestination } from "./protocol";
export type { MeetingDestination };

/** Keep the legacy name for queued personalInbox destinations. */
export const INBOX_FOLDER = "meetings";

export const ONLY_YOU = "Only you";

/**
 * One context the viewer can reach, as this module needs it.
 *
 * Structurally typed rather than importing `ConsoleContext`, for the reason
 * `identity.ts` types its own `IdentityContext` that way: the caller is a
 * console screen today and a bottom-row key tomorrow, and neither should have
 * to build a console row to ask this question.
 */
export interface DestinationContext {
  slug: string;
  /** `personal` | `shared`. A value this build does not know is not personal. */
  kind: string;
  /** `owner` | `editor` | `member`. Anything else may not write. */
  role: string;
  /** Older workspace summaries may include a preference. New captures ignore it. */
  meetingsFolder?: string;
}

/** A new recording always belongs to the signed-in owner’s personal Meetings folder. */
export type AutomaticDestination =
  | { kind: "destination"; destination: MeetingDestination; audience: string }
  | { kind: "claimName" };

export function automaticDestination(input: {
  contexts: readonly DestinationContext[];
}): AutomaticDestination {
  const own = ownPersonalContext(input.contexts);
  if (own === null) return { kind: "claimName" };
  return {
    kind: "destination",
    destination: {
      kind: "personalInbox",
      contextSlug: own.slug,
      folder: INBOX_FOLDER,
    },
    audience: ONLY_YOU,
  };
}

/* -------------------------------- routing -------------------------------- */

/** A context as the writer needs it: what the sheet needs, plus the id. */
export interface RoutableContext extends DestinationContext {
  aliases?: readonly string[];
  workspaceId: string;
  hosting?: "local";
}

/**
 * The workspace a meeting's destination names, or `null` for "not this
 * account's to write".
 *
 * The only translation between a `MeetingDestination`'s `@slug` and the
 * `workspaceId` a save takes, and it lives here rather than inside
 * `useMeetingsSetup` for the reason at the top of this file: **a rule about
 * where somebody's meeting lands must be reachable from a test without a
 * renderer.** It was not, and the case below is what that cost.
 *
 * ## `null` in means the recorder's own workspace, and it has to
 *
 * A meeting with no destination is the one-tap Record on `/meetings`, which
 * asks nobody anything. That is not "wherever this device happens to point":
 * this resolver used to answer `defaultContext`, which filters on
 * `role === "owner"` **and nothing else**, over a list sorted oldest-first. So
 * somebody who owns a shared workspace older than their own had a transcript
 * written into a bucket their colleagues watch, at whatever visibility that
 * folder carries, with no sheet ever shown to name the audience — and somebody
 * who owns no context at all but is an `editor` somewhere fell through to
 * `contexts[0]`, which is a write into another person's context.
 *
 * The rule is `ownPersonalContext` — `kind === "personal"` **and**
 * `role === "owner"` — because that is the rule this module already argues for
 * the sheet's first offer, and it is the same question: *where does a capture
 * nobody filed go?* The answer is the person's own workspace, always, whatever
 * context they are standing in. `defaultContext` stays exactly what `nav.ts`
 * says it is — which screen somebody lands on — and decides nothing about a
 * bucket.
 *
 * Owning no workspace answers `null` rather than falling back to anything. The
 * writer reads that as `unavailable`, so the meeting is kept on the device and
 * retried; claiming an @name is what makes the next drain land it. There is no
 * third option: every fallback available here is somebody else's context.
 *
 * ## A named context that is not on the list is `null` too
 *
 * Not their own workspace. A meeting addressed to `@acme` that quietly landed in the
 * recorder's own bucket would be the destination control appearing to work and
 * doing something else, which is the defect this whole module exists to close.
 */
export function meetingWorkspaceId(
  contexts: readonly RoutableContext[],
  contextSlug: string | null,
): string | null {
  if (contextSlug === null) return ownPersonalContext(contexts)?.workspaceId ?? null;
  const wanted = contextSlug.startsWith("@") ? contextSlug.slice(1) : contextSlug;
  const exact = contexts.find((context) => context.slug === wanted);
  if (exact) return exact.workspaceId;
  // Former usernames remain reserved to their original personal workspace.
  const own = ownPersonalContext(contexts);
  return own?.aliases?.includes(wanted) ? own.workspaceId : null;
}

/** Whether the workspace a slug names is hosted on a computer, whose notes the meeting writer can't save (`useWriteNote`). */
export function hostedOnAComputer(contexts: readonly RoutableContext[], contextSlug: string): boolean {
  const id = meetingWorkspaceId(contexts, contextSlug);
  return contexts.some((context) => context.workspaceId === id && context.hosting === "local");
}

/* ----------------------------- on this device ---------------------------- */
