/**
 * The app saving a whole note through the gateway's `POST /files/write` (`apps/mcp/src/live/noteWriteRoute.js`),
 * written into the note's workspace object as an AI client's save is, with no control plane on the way (decided by
 * the owner, 2026-11-24; `docs/decisions/storage-and-credentials/app-saves-through-gateway.md`).
 *
 * For everyone since 2026-12-07 (the flag `files.app-saves-in-objects` launched and was deleted). The control
 * plane's `files.writeNote` is asked only when the gateway says the save is not its to make (409 `not_object`: a
 * workspace not on its object, a locked note's envelope, an encrypted note, a form, and the rest the route lists).
 * A refusal or failure is final (2026-12-31, SUPA-93): the control plane's tree and access rows for a workspace on its
 * object have been frozen since 2026-12-26, so a save must never fall back to them (a workspace member's edit-grant
 * save, which the gateway refuses with 403 because members hold no write scope, is refused here too until the gateway
 * has a door for it). Everything else is the answer:
 *
 *  - a conflict is the control plane's `CONFLICT`, with the same words and the note's current version, so the offline
 *    outbox parks it and Keep mine sends against that version exactly as before (`offline/sync.ts`);
 *  - a refusal is a refusal (its own code and words, or `PATH_INVALID` / `INVALID` / `CONTENT_TOO_LARGE`), parked by
 *    the outbox, never sent a second way; an unnamed 403 (`insufficient_scope`, a bare `forbidden`) first forces one
 *    fresh console grant and retries once, so a member promoted to editor saves without waiting out the hour, and if
 *    still refused it is retryable (`NOT_AUTHENTICATED`) rather than parked;
 *  - a grant that cannot be minted is a failure, never the control plane's save: the hour's grants spent or a timeout
 *    is a transient failure the outbox retries, and a definitive refusal keeps its own code;
 *  - a failure on the way is a failure, never a second try through the control plane: the save may have landed, and
 *    the outbox's own retry, or the person pressing Save again, is the one place that sends it again.
 *
 * Addressed by the workspace's slug and naming its id in the body, and sent only where both are known: the gateway
 * refuses a save named for any workspace but the one its session acts in, so a queue filed under one workspace can
 * never be written into another (`queuedWrite.ts`).
 *
 * Pure apart from `fetch`; fields are read by name, never spread.
 */

import { ConvexError } from "convex/values";
import { GrantTimeoutError, grantRetryAfterMs } from "../../agent/consoleGrantCache";
import type { ConflictCheck } from "./types";

/** Long enough for a large note on a slow link. */
export const GATEWAY_NOTE_WRITE_TIMEOUT_MS = 30_000;

/** What one save answers: the shape `files.writeNote` answers. */
export interface GatewayWritten {
  kind: "written";
  path: string;
  etag: string;
  bytes: number;
  conflictCheck: ConflictCheck;
  forms: { created: string[]; occupied: string[] };
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** `POST /@slug/files/write` on the gateway that serves `mcpEndpoint`, or `null` without a slug or a web address. */
export function noteWriteUrl(mcpEndpoint: string, slug: string | null | undefined): string | null {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return `${parsed.origin}/@${slug}/files/write`;
}

/** The gateway's answer, or `null` for a body this build cannot read. */
export function readWritten(body: unknown): GatewayWritten | null {
  if (!body || typeof body !== "object") return null;
  const { kind, path, etag, bytes, conflictCheck, forms } = body as Record<string, unknown>;
  if (kind !== "written" || typeof path !== "string" || typeof etag !== "string" || etag === "") return null;
  if (typeof bytes !== "number" || (conflictCheck !== "conditional" && conflictCheck !== "read-compare")) return null;
  const created = (forms as { created?: unknown } | null)?.created;
  const occupied = (forms as { occupied?: unknown } | null)?.occupied;
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);
  return { kind: "written", path, etag, bytes, conflictCheck, forms: { created: strings(created), occupied: strings(occupied) } };
}

/** A save that went out and did not come back answered: not refused, and not to be sent anywhere else. */
const lost = () => new TypeError("Network request failed");

const refusal = (code: string, message: string) => new ConvexError({ code, message });

/** A grant the gateway refused twice, or one the app could not mint at all. Transient: sent again later. */
const notAuthenticated = () => refusal("NOT_AUTHENTICATED", "Your sign-in could not be verified. Try again to save.");

/**
 * One save through the gateway with the console grant: on a 401 or an unnamed 403 (`insufficient_scope` / `forbidden`),
 * re-minted once and sent once more, never a loop. `null` means "ask the control plane" — the gateway's 409
 * `not_object` hand-back alone; anything else is the answer or the error to act on.
 */
export async function writeNoteThroughGateway(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  workspaceId: string;
  path: string;
  text: string;
  expectedEtag?: string;
  /** A link's new note: when it was pressed (`offline/linkedCreate.ts`). */
  pressedAt?: number;
  onlyCurrent?: boolean;
  expectedNoteId?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<GatewayWritten | null> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") return null;
  const body = JSON.stringify({
    workspaceId: options.workspaceId,
    path: options.path,
    text: options.text,
    // Never dropped and never replaced: no version is a create, and the gateway refuses it over an existing note.
    ...(options.onlyCurrent ? { onlyCurrent: true, expectedNoteId: options.expectedNoteId } : {}),
    ...(options.expectedEtag === undefined ? {} : { expectedEtag: options.expectedEtag }),
    ...(options.pressedAt === undefined ? {} : { pressedAt: options.pressedAt }),
  });
  const send = async (token: string): Promise<{ status: number; body: unknown }> => {
    const abort = typeof AbortController === "function" ? new AbortController() : null;
    const deadline = setTimeout(() => abort?.abort(), options.timeoutMs ?? GATEWAY_NOTE_WRITE_TIMEOUT_MS);
    try {
      const response = await doFetch(options.url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body,
        ...(abort === null ? {} : { signal: abort.signal }),
      });
      const answer = await response.json().catch(() => null);
      if (abort?.signal.aborted) throw lost();
      return { status: response.status, body: answer };
    } catch {
      // The reason is dropped: an error here can carry the address.
      throw lost();
    } finally {
      clearTimeout(deadline);
    }
  };

  // A grant that cannot be minted is a failed save, never the control plane's: a timeout and the hour's grants
  // spent are transient failures retried later (the limit keeps its own code), and any other mint error keeps its
  // own words. Nothing was sent, so nothing landed.
  const mint = async (refresh: false | { rejected: string }) => {
    try {
      return await options.token(refresh);
    } catch (error) {
      if (error instanceof GrantTimeoutError) throw lost();
      if (grantRetryAfterMs(error) !== null) {
        throw refusal("RATE_LIMITED", "Too many saves for now. Try again in a little while.");
      }
      throw error;
    }
  };
  let token: string = await mint(false);
  if (typeof token !== "string" || token === "") throw notAuthenticated();
  // A named refusal is final on its code alone: the gateway may omit the message, and a message-less named 403
  // (MAIL_READ_ONLY, POSITION_READ_ONLY, SEAT_READ_ONLY, a member's grant) must never be re-minted or handed on.
  const namedRefusal = (body: Record<string, unknown>) => typeof body.code === "string" && body.code !== "";
  const scopeRefusal = (answer: { status: number; body: unknown }) => {
    if (answer.status !== 403) return false;
    const body = (answer.body ?? {}) as Record<string, unknown>;
    // `insufficient_scope` and a bare `forbidden` carry no named code: the grant may have been minted while this
    // person was only a `member` and then they were promoted (or their access changed). Named refusals are final.
    return !namedRefusal(body);
  };
  let answer = await send(token);
  if (answer.status === 401 || scopeRefusal(answer)) {
    // The held grant was refused before the save was read: force one fresh mint and send once more. Never a loop.
    token = await mint({ rejected: token });
    if (typeof token !== "string" || token === "") throw notAuthenticated();
    answer = await send(token);
    if (answer.status === 401) throw notAuthenticated();
    if (scopeRefusal(answer)) {
      throw refusal("NOT_AUTHENTICATED", "Your access could not be confirmed. Try again to save.");
    }
  }
  const fields = (answer.body ?? {}) as Record<string, unknown>;
  if (answer.status === 200) {
    const written = readWritten(answer.body);
    // It landed, but this build cannot read what came back: a failure the outbox retries, never a second save.
    if (written === null) throw lost();
    return written;
  }
  // This refusal precedes the transaction. A generic 429 still has an
  // unknown outcome and must follow the ordinary transport error path.
  if (answer.status === 429 && fields.code === "WRITE_BUDGET_EXCEEDED") {
    throw new ConvexError({ code: "WRITE_BUDGET_EXCEEDED", message: "This workspace is busy. Refresh and try again in a minute." });
  }
  if (answer.status === 409 && fields.error === "conflict") {
    throw new ConvexError({
      code: "CONFLICT",
      message: typeof fields.message === "string" ? fields.message : "That file changed somewhere else while you were editing it.",
      ...(typeof fields.currentEtag === "string" ? { currentEtag: fields.currentEtag } : {}),
    });
  }
  // A link's press that an earlier send already saved: its own answer, never an ordinary save.
  if (answer.status === 409 && fields.code === "LINKED_REPEAT") {
    throw new ConvexError({ code: "LINKED_REPEAT", message: "That note was already made." });
  }
  // A read-only memo the person may not post in (`mail/memo.js`): the control plane would refuse it the same way.
  // Refused on the code alone: a message-less refusal still must never be handed to the control plane.
  if (answer.status === 403 && fields.code === "MAIL_READ_ONLY") {
    throw new ConvexError({
      code: "MAIL_READ_ONLY",
      message: typeof fields.message === "string" && fields.message !== ""
        ? fields.message
        : "refused: this mail is read-only (a memo), and only its area's owner or delegate can post here.",
    });
  }
  // A position's record this person may not write (`positionMemorySave.js`, SUPA-235): refused, never handed to the
  // control plane, whose save does not read the org chart.
  if (answer.status === 403 && fields.code === "POSITION_READ_ONLY") {
    throw new ConvexError({
      code: "POSITION_READ_ONLY",
      message: typeof fields.message === "string" && fields.message !== ""
        ? fields.message
        : "refused: you may not change this position's records. Nothing was written.",
    });
  }
  // Another person's delegate seat (`personSeat.js`, SUPA-194): refused here too, so the save is not sent on. The
  // control plane's own save guards the seat as well (`lib/fileOps/personSeat.ts`); keeping the refusal here carries
  // the gateway's exact sentence and code.
  if (answer.status === 403 && fields.code === "SEAT_READ_ONLY") {
    throw new ConvexError({
      code: "SEAT_READ_ONLY",
      message: typeof fields.message === "string" && fields.message !== ""
        ? fields.message
        : "refused: only a person may change their own delegate seat. Nothing was written.",
    });
  }
  if (answer.status === 503 && fields.code === "STORAGE_UNSAFE" && typeof fields.message === "string") {
    throw new ConvexError({ code: "STORAGE_UNSAFE", message: fields.message });
  }
  // A note over the inline-mock limit (`noteWriteRoute.js`): a refusal the same words every time, so the outbox does not resend it.
  if (answer.status === 422 && fields.code === "MOCK_TOO_LARGE" && typeof fields.message === "string") {
    throw new ConvexError({ code: "MOCK_TOO_LARGE", message: fields.message });
  }
  // A value an app's own CSV file can't hold (`sheetWrite.js`): the reason is the person's to read, and sending it again
  // changes nothing.
  if (answer.status === 422 && fields.code === "SHEET_VALUE" && typeof fields.message === "string") {
    throw new ConvexError({ code: "SHEET_VALUE", message: fields.message });
  }
  // The gateway's one hand-back: the save is not this route's to make (a workspace not on its object, a locked
  // note's envelope, a form, a note that is not collaborative Markdown). The control plane decides, as it always
  // has. No other answer reaches it: its rows for a workspace on its object are frozen since 2026-12-26.
  if (answer.status === 409 && fields.error === "not_object") return null;
  if (answer.status === 401) throw notAuthenticated();
  if (answer.status === 403) {
    // A refusal the gateway names (`OWNER_ONLY`, a read-only memo, position, seat, a member's grant) keeps its own
    // code and words; everything else was refreshed once above and is never a second save through the control plane.
    if (typeof fields.code === "string" && fields.code !== "") {
      throw refusal(fields.code, typeof fields.message === "string" && fields.message !== "" ? fields.message : "You can't save this note here.");
    }
    throw refusal("FORBIDDEN", "You can't save this note here.");
  }
  if (answer.status === 400) {
    if (fields.error === "invalid_path") throw refusal("PATH_INVALID", "That path is not allowed.");
    throw refusal("INVALID", "That save could not be sent.");
  }
  if (answer.status === 409) throw refusal("FORBIDDEN", "That save was addressed to a different workspace.");
  if (answer.status === 413) throw refusal("CONTENT_TOO_LARGE", "That note is too large to save.");
  // A missing route or wrong method is a gateway mid-deploy: nothing was read, so the outbox retries, or the person
  // presses Save again. Anything else may have landed: same retry, never a second way.
  throw lost();
}
