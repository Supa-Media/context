import { errorWords } from "../console/files/browser/errorWords";
import { INBOX_FOLDER, type MeetingDestination } from "./destination";
import type { MeetingCheckpoint } from "./checkpoint";
import type { MeetingContinuation } from "./record";
import { ERRORS, ROUTES } from "./protocol";
import type {
  IngestAck,
  MeetingSession,
  MeetingSessionSummary,
  SessionList,
  TranscriptSegment,
} from "./protocol";

/**
 * The gateway, as one object the meetings feature can hold.
 *
 * The shape `features/console/files/browser.ts` established: one interface, two
 * implementations — a real one over `fetch` and a deterministic fake — and
 * every screen and controller takes the interface and nothing else. That is
 * what lets the whole capture flow, including a meeting that fails halfway
 * through finalizing, be an ordinary test with no network and no worker.
 *
 * ## The routes are the protocol's, not this file's
 *
 * Every path comes from `ROUTES` in `packages/meetings/src/protocol.js`. There
 * are no string literals for paths here on purpose: three clients and one
 * gateway agree through that file, and a fourth spelling of `/meetings/sessions`
 * in the phone app is how a client and a gateway silently stop agreeing.
 *
 * ## Authentication is an argument, and there is no default
 *
 * `authorization` returns the header value for a request, or `null` when this
 * device has nothing to present: the gateway authenticates MCP clients through
 * per-client OAuth grants (non-negotiable #4), and this app is not one of those
 * clients — it signs in to the *control plane* with `@convex-dev/auth`.
 *
 * **This used to say it was "the one seam in the meetings feature that is not
 * settled", and calling it a seam is what let it stay a hole.** This app held
 * no grant, so `authorization()` always answered `null`, this gateway always
 * refused to send, and every meeting recorded, transcribed and stopped on the
 * device — reported honestly on every screen, which is exactly why it read as a
 * decision. An absent capability reported rather than faked is the right rule
 * and it is not a substitute for the capability.
 *
 * It is settled now, and not here: **this app writes a meeting the way it
 * writes a note**, through `files.writeNote` over its control-plane session.
 * See `convexGateway.ts`. This implementation stays and is not deprecated — it
 * is the right answer for a client that really does hold a grant, which is the
 * desktop app, where the gateway's enhancement pass, its session records under
 * `.meetings/` and `list_meetings` live. `useMeetingsSetup` is the one line in
 * the feature that knows there are two.
 *
 * So `authorization` answering `null` is still a first-class state rather than
 * an error — a desktop client whose grant was revoked mid-meeting is exactly
 * that — and it still refuses to send rather than sending a request that will
 * be refused.
 *
 * ## Why the base URL is not `MCP_ENDPOINT`
 *
 * `MCP_ENDPOINT` is `https://…/mcp` — one route on the gateway, and the one
 * clients connect to. `ROUTES` are siblings of it, so what this takes is the
 * gateway's **origin**, and `gatewayOriginFrom` derives it in one place so a
 * self-hoster who moved their gateway moves both.
 *
 * ## Every call about a meeting is addressed to the meeting's destination
 *
 * A `MeetingDestination` is two halves — a context and a folder — and for a
 * while only the folder did anything. The context was produced by the sheet,
 * drawn on the row, written to the device and re-validated on the way back, and
 * routed nothing: every request went to the bare route, which the gateway
 * resolves to whatever context the credential defaults to. Somebody standing in
 * `@acme/finance` was shown `@acme / finance`, *"Visible to the team"*, and the
 * note was headed for a bucket nobody had named on the screen.
 *
 * So the destination is the **address**, and it is the first argument to every
 * method rather than a trailing option on one of them. Three things follow, and
 * each is the reason it is shaped this way:
 *
 *  - **It is the gateway's own routing, not a new one.** `splitWorkspacePath`
 *    reads an optional `@name` off the front of the path, resolves it through
 *    the control plane, and clamps the session's scopes and visibility tier to
 *    the caller's role in *that* context. A `contextSlug` field in the finalize
 *    body would be a second routing mechanism that neither the tier gate nor
 *    the store factory ever sees — a note written into the connection's own
 *    bucket wearing somebody else's label, which is worse than the defect.
 *  - **It is on all four calls, not just finalize.** The session record lives
 *    in the destination context's own bucket under `.context/meetings/sessions/`, so a
 *    session upserted into one context and finalized against another finds
 *    nothing to finalize. Routing is per meeting, not per request kind.
 *  - **The folder cannot travel without its context.** Taking one value rather
 *    than two is what makes "the folder said one thing and the context another"
 *    unrepresentable rather than merely absent.
 *
 * `null` is a first-class answer and means **the recorder's own workspace** — the
 * list screen's one-tap record genuinely chose nothing, and the person's own
 * personal context is the answer `destination.ts` argues for every capture
 * nobody filed.
 *
 * Each implementation reaches that answer with what it has, and the two are not
 * the same mechanism, so it is written down here rather than left to each:
 *
 *  - **`createHttpGateway`** sends the bare route, and the gateway serves it
 *    from the connection's own default context. That is one context — the one
 *    the grant was minted for — so "the connection's default" and "this
 *    person's workspace" are the same bucket by construction.
 *  - **`createConvexGateway`** holds a control-plane session that reaches
 *    *every* context this person is a member of, so it has no such default and
 *    must state the rule: `meetingWorkspaceId(contexts, null)` is
 *    `ownPersonalContext`, and somebody who owns no workspace gets `null` and keeps
 *    the meeting on the device rather than a fallback into somebody else's.
 *
 * Reading `null` as "whatever context this client happens to be pointed at" is
 * the shape that files a transcript into a shared bucket, and it shipped once.
 *
 * `list()` takes none, deliberately. It answers "what has this connection
 * recorded", which is a question about the connection rather than about any one
 * meeting; a cross-context listing is `context: "@name"`'s job and is not built.
 */

/** Anything the gateway refused or could not do, as data rather than a throw. */
export class MeetingGatewayError extends Error {
  readonly code: string;
  /** The HTTP status, when there was a response at all. */
  readonly status: number | null;

  constructor(code: string, message: string, status: number | null = null) {
    super(message);
    this.name = "MeetingGatewayError";
    this.code = code;
    this.status = status;
  }
}

/**
 * Not written yet, and not failed either: something durable on this device has
 * the write and will send it on its own. The desktop shell's outbox is the one
 * such thing. `sync.ts` keeps the record without counting an attempt against
 * it, so a meeting the machine is still sending is never parked as unsaved.
 */
export class MeetingHeldByDevice extends MeetingGatewayError {
  constructor(message: string) {
    super(ERRORS.unavailable, message);
    this.name = "MeetingHeldByDevice";
  }
}

/**
 * Where the person said this meeting goes, or `null` when nobody was asked.
 *
 * The first argument to every call about a meeting; see the file comment for
 * why it is the address rather than a trailing option on the finalize.
 */
export type MeetingAddress = MeetingDestination | null;

/**
 * How a finalize says that it finished the note without some of the words. They are named on the device before the note
 * is written, so an app that stops in between still knows the finished note is short.
 */
export interface LeavingWords {
  /** What an earlier finalize of this meeting named. */
  before: readonly string[] | undefined;
  /** What this device has named since, by another tab. Asked when the note turns out to be finished already. */
  stored?(): Promise<readonly string[] | undefined>;
  /** Finish the note there is, and never make one. */
  existing: boolean;
  /** `false` when the meeting is gone from this device, and nothing may be written for it. */
  keep(segmentIds: readonly string[]): Promise<boolean>;
  /** Set when the note was finished without these. */
  left?: readonly string[];
  /** Set when the note was already finished. */
  finished?: true;
}

export interface MeetingsGateway {
  typedWriter?: MeetingsGateway;
  /** Upsert the session's metadata. Idempotent on the session id. */
  putSession(to: MeetingAddress, session: MeetingSession): Promise<IngestAck>;
  /** Append transcript segments. Idempotent on each segment id. */
  putSegments(
    to: MeetingAddress,
    sessionId: string,
    segments: readonly TranscriptSegment[],
  ): Promise<IngestAck>;
  /** Replace the human's Markdown. Wholesale, so it is idempotent by construction. */
  putNotes(to: MeetingAddress, sessionId: string, markdown: string): Promise<IngestAck>;
  /**
   * End, enhance, write to the bucket. Returns the note path it wrote, or
   * already wrote.
   *
   * The folder half of `to` rides on *this* call and only this one: it is the
   * request that turns a session into a note, so the request whose answer is a
   * path is the request that carries where the path goes.
   *
   * **It takes the session, not its id**, and that is not symmetry with
   * `putSession`. `createConvexGateway` composes the note here — it is the
   * writer, not a client of one — and it cannot hold the session from an
   * earlier step: `pendingSteps` skips `session` when the metadata is already
   * acknowledged, so a retry after a restart reaches this call with nothing
   * behind it. `createHttpGateway` uses `session.id` and ignores the rest,
   * which is exactly what it did before.
   */
  finalize(
    to: MeetingAddress,
    session: MeetingSession,
    continues?: MeetingContinuation | null,
    /** Where the note was saved while recording: finalize completes it there. */
    checkpoint?: MeetingCheckpoint | null,
    leaving?: LeavingWords,
  ): Promise<IngestAck>;
  /** Add words a finished note was left without, because the person asked. Twice is once. `false`: not that note. */
  addLeftOver?(to: MeetingAddress, session: MeetingSession, segmentIds: readonly string[], current?: () => boolean): Promise<boolean>;
  /**
   * Save a meeting that is still recording into its note, and answer where.
   * Absent on a writer that cannot read a note back to add to it. A failure
   * here costs a checkpoint, never the recording: the drain catches it.
   */
  checkpoint?(
    to: MeetingAddress,
    session: MeetingSession,
    previous: MeetingCheckpoint | null,
    current?: () => boolean,
    /** Write the save down before it is sent, and put it back when it was refused. See `MeetingCheckpoint.trying`. */
    keep?: (checkpoint: MeetingCheckpoint | null) => Promise<void>,
  ): Promise<MeetingCheckpoint | null>;
  /**
   * Check a finished meeting against its note once, adding whatever the note
   * lacks. Absent on a writer that cannot read a note back.
   */
  heal?(to: MeetingAddress, session: MeetingSession): Promise<void | boolean>;
  /**
   * Whether this writer can add a resumed part to a note that already exists.
   *
   * `continues` on `finalize` is how it is asked; this is whether asking does
   * anything. A writer that answers no still files the part — as a note of its
   * own, beside the first — because that is what ignoring `continues` does, and
   * a part is never lost for want of a splice. But nothing may *offer* Resume
   * over a writer that cannot keep the promise the offer makes, which is one
   * file: so every surface that draws the offer reads this first.
   *
   * Only the control-plane writer can, today. It reads the note and writes it
   * back conditionally through the same two actions the editor uses. The MCP
   * gateway, and the desktop shell that writes through it, short-circuit a
   * finalize for a meeting they already wrote — the guard that keeps a
   * crash-retry from forking somebody's bucket — and teaching them the
   * difference is a gateway change of its own.
   */
  readonly canContinue?: boolean;
  /**
   * Recent sessions this workspace holds, newest first.
   *
   * Summaries, not sessions: the listing route carries no transcript, and the
   * contract says so — `SessionList` of `MeetingSessionSummary`. Typing this as
   * `MeetingSession[]` claimed a `transcript` field that never arrives.
   */
  list(): Promise<MeetingSessionSummary[]>;
}

export interface HttpGatewayOptions {
  /** The gateway's origin, e.g. `https://mcp.example.org`. */
  origin: string;
  /**
   * The `Authorization` header value for the next request, or `null` when this
   * device has nothing to present. See the file comment: `null` refuses the
   * request rather than sending it bare.
   */
  authorization: () => Promise<string | null>;
  /** Injected so a test drives the wire without a network. Defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Injected for the same reason. Bounds every request; see below. */
  timeoutMs?: number;
}

/**
 * How long a request may take before it is treated as a transient failure.
 *
 * Bounded for `features/offline`'s reason, one layer out: a request that
 * neither resolves nor rejects leaves a meeting sitting in "syncing" forever
 * with no path to the queue that exists to hold it. Thirty seconds is long
 * enough for a slow uplink to finish a batch of segments and short enough that
 * somebody watching a recording end is not left with a spinner.
 */
export const GATEWAY_TIMEOUT_MS = 30_000;

/**
 * The gateway's origin, from the MCP endpoint the console already shows.
 *
 * `null` when the endpoint is not a URL — a misconfigured self-host — because a
 * guessed origin is a request sent somewhere nobody chose.
 */
export function gatewayOriginFrom(mcpEndpoint: string): string | null {
  try {
    return new URL(mcpEndpoint).origin;
  } catch {
    return null;
  }
}

export function createHttpGateway(options: HttpGatewayOptions): MeetingsGateway {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? GATEWAY_TIMEOUT_MS;

  async function send<T>(
    to: MeetingAddress,
    route: string,
    method: "GET" | "POST",
    body?: unknown,
  ): Promise<T> {
    const address = contextRoute(to, route);
    if (address === null) {
      /*
        A destination the gateway's own selector would not read as a context.
        The slug would fall off the front of the path and the request would be
        served by whatever context the credential defaults to — which is a
        meeting written into the wrong tenant, in silence. Refusing is the one
        answer that is not that: `invalid` parks the meeting on the device with
        a sentence beside it, which is what an absent capability looks like
        everywhere else in this feature.

        The value is not in the message. A refusal that echoes what it was sent
        is a reflection, which is `normalizeMeetingFolder`'s rule one field over.
      */
      throw new MeetingGatewayError(
        ERRORS.invalid,
        "This meeting is addressed to a workspace this app cannot reach, so it is being kept here.",
      );
    }

    const authorization = await options.authorization();
    if (authorization === null) {
      throw new MeetingGatewayError(
        ERRORS.forbidden,
        "This device is not connected to your workspace yet, so the meeting is being kept here.",
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await doFetch(`${options.origin}${address}`, {
        method,
        headers: {
          Authorization: authorization,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      // A dropped socket, a captive portal, an abort. All transient, all worth
      // trying again when something says the connection is back.
      throw new MeetingGatewayError(ERRORS.unavailable, messageOf(error));
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) throw await refusal(response);
    return (await response.json()) as T;
  }

  return {
    putSession: (to, session) => send(to, ROUTES.sessions, "POST", session),
    putSegments: (to, sessionId, segments) =>
      send(to, ROUTES.segments(sessionId), "POST", { segments }),
    putNotes: (to, sessionId, markdown) =>
      send(to, ROUTES.notes(sessionId), "POST", { markdown }),
    finalize: (to, session) => send(to, ROUTES.finalize(session.id), "POST", finalizeBody(to, session)),
    list: async () => {
      const answer = await send<Partial<SessionList>>(null, ROUTES.sessions, "GET");
      return answer.sessions ?? [];
    },
  };
}

/**
 * A slug the gateway's workspace selector will read as one.
 *
 * `splitWorkspacePath` in `apps/mcp/src/session.js` accepts `[a-z0-9-]{2,32}`
 * and treats anything else as "no slug at all" — the path is then served by the
 * connection's default context. Restated here rather than imported, because the
 * phone does not depend on the worker's source; the point of mirroring it is
 * that a value this pattern refuses is exactly a value that would be *ignored*
 * on the far end, which is the one outcome worth refusing to send.
 */
const ROUTABLE_SLUG = /^[a-z0-9-]{2,32}$/;

/**
 * The path a call about this meeting is sent to, or `null` for "not addressable".
 *
 * `null` in, no prefix out: the connection's own default context, which is what
 * "nobody chose" has always meant. A slug the selector would not read is `null`
 * out, and the caller refuses to send rather than letting the request be served
 * by a context nobody named.
 *
 * The `@` is written even though the selector treats it as cosmetic. It is what
 * a person sees in their MCP client settings, and a name in a URL that reads as
 * a name is the difference between a path segment and a directory.
 */
function contextRoute(to: MeetingAddress, route: string): string | null {
  if (to === null) return route;
  if (!ROUTABLE_SLUG.test(to.contextSlug)) return null;
  return `/@${to.contextSlug}${route}`;
}

/**
 * What a finalize says, which is nothing at all when nobody chose a folder.
 *
 * `{}` is the contract's own "no fields", and it is what a meeting with no
 * destination sends — the gateway's default then stands, which is exactly what
 * has always happened, and what the meetings list's one-tap record wants.
 *
 * `folder` is `FinalizeBody`'s own field: `normalizeMeetingFolder` decides what
 * a legal one is, `meetingNotePath` files into it, and a folder the gateway
 * will not file into falls back to the default with `folderRejected` on the ack
 * rather than losing the meeting. This client reads that flag — see
 * `sync.ts` — because a fallback nobody is told about is the same silent wrong
 * destination one layer down.
 *
 * `notePath` on a session is still only ever the gateway's own `written`
 * answer, never the folder this device asked for, so the screens print where
 * the note *is* rather than where it was sent.
 *
 * **When it ended is this device's to say.** The gateway puts its own clock in
 * for a body that does not, so a meeting ended offline read as ending when the
 * connection came back. It goes as the `end` event, not as `endedAt`: a desktop
 * shell up to 0.2.14 reads `endedAt` on a queued finalize as its own meeting
 * and gives up on it after a few minutes.
 */
export function finalizeBody(to: MeetingAddress, session: MeetingSession): Record<string, unknown> {
  return {
    ...(to === null ? {} : { folder: to.kind === "personalInbox" ? INBOX_FOLDER : to.folder }),
    ...(typeof session.endedAt !== "string" ? {} : { events: [{ type: "end", at: session.endedAt }] }),
    ...(session.recordedMs > 0 ? { recordedMs: session.recordedMs } : {}),
  };
}

/**
 * Turn a refusal into one of the protocol's four codes.
 *
 * The body is trusted for its `error` field only when it is one of the codes
 * `ERRORS` names. Anything else — an HTML error page from a proxy, a code from
 * a newer gateway — falls back to the status, and an unrecognised status falls
 * back to `invalid`, which is the code that does *not* retry. That direction is
 * deliberate and is `classifySyncFailure`'s argument seen from the other end:
 * a refusal nobody understands, retried forever against a customer's gateway,
 * is worse than one parked with a sentence beside it.
 */
async function refusal(response: Response): Promise<MeetingGatewayError> {
  const known: ReadonlySet<string> = new Set(Object.values(ERRORS));
  let code: string | null = null;
  let message = "";
  try {
    const body = (await response.json()) as { error?: unknown; message?: unknown };
    if (typeof body.error === "string" && known.has(body.error)) code = body.error;
    if (typeof body.message === "string") message = body.message;
  } catch {
    // No body, or not JSON. The status is all there is.
  }

  if (code === null) code = codeForStatus(response.status);
  if (message === "") message = defaultMessageFor(code);
  return new MeetingGatewayError(code, message, response.status);
}

function codeForStatus(status: number): string {
  if (status === 401 || status === 403) return ERRORS.forbidden;
  if (status === 409 || status === 412) return ERRORS.conflict;
  if (status === 429 || status >= 500) return ERRORS.unavailable;
  return ERRORS.invalid;
}

function defaultMessageFor(code: string): string {
  if (code === ERRORS.forbidden) {
    return "Your workspace would not take this meeting from this device.";
  }
  if (code === ERRORS.conflict) return "Something else wrote to that note first.";
  if (code === ERRORS.unavailable) return "Your workspace could not be reached.";
  return "Your workspace could not read that meeting.";
}

function messageOf(error: unknown): string {
  return errorWords(error, "The gateway could not be reached.");
}
