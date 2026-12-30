import { ownPersonalContext } from "../console/identity";
import { safeNotePath } from "../console/nav";

/** Keep the legacy name for queued personalInbox destinations. */
export const INBOX_FOLDER = "meetings";

export const ONLY_YOU = "Only you";

/**
 * Said under the folder field in settings, about a folder the gateway will not
 * file a meeting into.
 *
 * It was one of four refusals drawn on the destination sheet's rows. The sheet
 * is gone and so are the other three — a row nobody is offered cannot be
 * refused — and this one survives because the *setting* is still a place
 * somebody can type a folder the gateway would reject.
 *
 * It does not quote the folder, for the reason the ack does not: naming which
 * rule it broke would be quoting the customer's own folder name back at them
 * for no gain.
 */
export const UNFILEABLE_FOLDER =
  "Your context will not file a meeting into this folder. Choose another one, or use your inbox.";

export type MeetingDestination =
  | { kind: "personalInbox"; contextSlug: string; folder: string }
  | { kind: "currentPage"; contextSlug: string; folder: string; label: string };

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

/**
 * Is this typing a folder a meeting could be filed into, and if not, why?
 *
 * The settings panel's half of `inboxFolderOf`. Same gate, so a folder the
 * panel accepts is one the sheet will then offer and the gateway will then
 * honour — and the console refuses before the round trip rather than after it,
 * in a sentence rather than a `null`.
 *
 * **The control plane still decides.** `setMeetingsFolder` runs the real
 * `normalizeMeetingFolder`; this exists so the field can say something while
 * somebody is typing, and a client with the check removed is still refused.
 *
 * Returns `null` when there is nothing to say — which includes an empty field,
 * because somebody who has selected the whole value to retype it should not be
 * told off mid-word. Saving an empty value is refused by `canSaveMeetingFolder`
 * instead.
 */
export function meetingFolderProblem(value: string): string | null {
  const filed = collapseFolder(value);
  if (filed === "") return null;
  if (filed.length > MAX_FOLDER_LENGTH) return "That folder path is too long.";
  if (!fileableFolder(filed)) return UNFILEABLE_FOLDER;
  return null;
}

/** Whether Save should do anything: a real folder, and not the one stored. */
export function canSaveMeetingFolder(value: string, stored: string): boolean {
  const filed = collapseFolder(value);
  if (filed === "" || filed.length > MAX_FOLDER_LENGTH || !fileableFolder(filed)) return false;
  return filed !== collapseFolder(stored);
}

/**
 * The gateway's collapse: trim, drop empty segments, rejoin.
 *
 * One implementation, used by the offer and by the panel, so a value the panel
 * calls unchanged is the value the offer would have carried.
 */
function collapseFolder(value: string): string {
  return value
    .trim()
    .split("/")
    .filter((segment) => segment !== "")
    .join("/");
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

/**
 * `MAX_FOLDER_LENGTH` in `packages/meetings/src/paths.js`, restated.
 *
 * The bound is the gateway's and the reason for it is the gateway's — the whole
 * key has to stay inside its 512-character path limit once the date folders and
 * the filename are on the end. Restated rather than imported because the phone
 * does not bundle that package; the test that holds the two together is named
 * at the head of this file.
 */
const MAX_FOLDER_LENGTH = 128;

/**
 * Whether `normalizeMeetingFolder` would file a meeting into this folder.
 *
 * Not a re-implementation of it — this is the same question asked as a
 * predicate, on a string that has already been through `safeNotePath`, so the
 * traversal and control-character arms are not repeated here. What is left is
 * SIX shapes that gate lets through and the gateway does not.
 *
 * **This list said "exactly the four shapes" while the gateway had six of
 * them**, and stayed four through two gateway rules being added beside it. The
 * count is a checklist against `normalizeMeetingFolder`, not a description —
 * the test named at the head of this file is what actually holds the two
 * together, and it only holds the shapes somebody put in its table.
 *
 *  - **`..` anywhere in a segment**, not only a segment that *is* `..`. The
 *    gateway's `normalizePath` refuses `..` anywhere in a key, and a folder
 *    named `a..b` cost a real meeting: the claim wrote `a..b/….md` into
 *    the session record and the note write then answered 400 `meeting_invalid`
 *    — the code no client retries — for the life of that meeting.
 *  - **A segment that percent-DECODES to `.` or `..`.** A different rule
 *    answering to a different layer: the storage adapter decodes before it
 *    compares, so `%2e%2e` is a `".."` segment there and at neither of the
 *    checks above. Equality rather than "anywhere", because the adapter
 *    compares whole segments and `a%2e%2eb` is a key it accepts — the
 *    asymmetry with the raw rule is deliberate on the gateway and copied here
 *    deliberately too.
 *  - **A dot-prefixed segment.** `isPlumbing` hides those from every tool at
 *    every tier, the owner's included, so the meeting would be invisible to the
 *    person paying for the storage. The console's own tree never lists one, so
 *    this arm is belt and braces about a listing rather than about a person.
 *  - **A segment that is a note, or the legacy manifest.** A key inside a file
 *    is a shape a filesystem-backed store cannot represent.
 *  - **The length bound.** A folder nested deeply enough is a legal path to the
 *    console and not one to the gateway.
 *  - **Whitespace at either end of what the gateway would JOIN.** Not a rule
 *    about folders but about the gateway's own function: `normalizeRoot` trims
 *    the whole string, so a folder whose normalized form the next pass would
 *    trim again is one it refuses. Only the two ends are unstable, which is why
 *    this is on the joined result and not on each segment — `2-areas/ team` is
 *    a folder somebody may legitimately have and both sides accept it.
 *    `safeNotePath` refuses a LEADING slash and says nothing about a trailing
 *    one, so `"ok/a /"` really does arrive here.
 */
function fileableFolder(folder: string): boolean {
  if (folder.length > MAX_FOLDER_LENGTH) return false;
  /*
    The gateway's shape, restated: trim the whole string, drop empty segments
    (repeated separators collapse), then judge the join. Restated rather than
    imported for the reason `MAX_FOLDER_LENGTH` is — the phone does not bundle
    that package — and the agreement test is what keeps the restatement true.
  */
  const segments = folder.trim().split("/").filter((segment) => segment !== "");
  const filed = segments.join("/");
  if (filed !== filed.trim()) return false;
  return segments.every((segment) => {
    if (segment.includes("..")) return false;
    const decoded = decodeSegment(segment);
    if (decoded === "." || decoded === "..") return false;
    if (segment.startsWith(".")) return false;
    if (segment.toLowerCase().endsWith(".md")) return false;
    return segment.toLowerCase() !== "scopes.yml";
  });
}

/**
 * `decodeSegment` in `packages/meetings/src/paths.js`, restated.
 *
 * A malformed escape is left alone rather than thrown on: `%zz` is a perfectly
 * legal folder name and the gateway treats it as one, so a `catch` that
 * returned `false` here would refuse a folder the gateway files into — the
 * mirror wrong in the other direction, which this module has already been
 * once.
 */
function decodeSegment(segment: string): string {
  if (!segment.includes("%")) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * `@testagent1 / 0-inbox`, and just `@field-notes` for a context's root.
 *
 * The root has no folder to print, and `"@field-notes / "` reads as a value
 * somebody failed to fill in rather than as the top of a context.
 */
export function describeDestination(destination: MeetingDestination): string {
  const at = destination.contextSlug.startsWith("@")
    ? destination.contextSlug
    : `@${destination.contextSlug}`;
  return destination.folder === "" ? at : `${at} / ${destination.folder}`;
}

/* -------------------------------- routing -------------------------------- */

/** A context as the writer needs it: what the sheet needs, plus the id. */
export interface RoutableContext extends DestinationContext {
  aliases?: readonly string[];
  workspaceId: string;
}

/**
 * The workspace a meeting's destination names, or `null` for "not this
 * account's to write".
 *
 * The only translation between a `MeetingDestination`'s `@slug` and the
 * `workspaceId` `files.writeNote` takes, and it lives here rather than inside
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

/* ----------------------------- on this device ---------------------------- */

/**
 * A destination read back off a device, or `null` for anything that is not one.
 *
 * **Every destination that has been to storage comes back through here** — the
 * remembered choice below, and the one on a restored `MeetingRecord`. That is
 * `recallPlace`'s rule verbatim, and for its reason: this process wrote it, but
 * it is a file on a *device* — a restored backup, a rooted browser, another app
 * sharing the store — and both fields end up in a request against the
 * customer's own bucket.
 *
 * The slug shape is the narrow one `recallPlace` accepts, and the folder goes
 * through `safeNotePath`, the gate every externally-supplied path in this app
 * already passes. Being narrower than the control plane's naming rule costs at
 * most one preselection, which is the cheapest thing in this feature to lose —
 * and on a record it costs a meeting its folder, never the meeting.
 */
export function parseDestination(value: unknown): MeetingDestination | null {
  if (typeof value !== "object" || value === null) return null;

  const { kind, contextSlug, folder, label } = value as Record<string, unknown>;
  if (kind !== "personalInbox" && kind !== "currentPage") return null;
  if (typeof contextSlug !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(contextSlug)) return null;
  if (typeof folder !== "string") return null;
  if (folder !== "" && safeNotePath(folder) !== folder) return null;

  if (kind === "personalInbox") return { kind, contextSlug, folder };
  if (typeof label !== "string") return null;
  return { kind, contextSlug, folder, label };
}
