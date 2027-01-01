/**
 * The app saving a whole note through the gateway's `POST /files/write` (`apps/mcp/src/live/noteWriteRoute.js`),
 * written into the note's workspace object as an AI client's save is, with no control plane on the way (decided by
 * the owner, 2026-11-24; `docs/decisions/storage-and-credentials/app-saves-through-gateway.md`).
 *
 * The only way the app saves a note since 2027-01-01 (SUPA-93): the control plane is never asked instead. So every answer
 * is the answer:
 *
 *  - a conflict is `CONFLICT`, with the note's current version, so the offline outbox parks it and Keep mine sends
 *    against that version (`offline/sync.ts`);
 *  - a refusal keeps the gateway's own code and words, and the outbox parks it. One that turns on the person's access is
 *    asked once more with a fresh grant first: a grant lasts an hour, and they may have been made an editor since;
 *  - a grant that can't be had, and a workspace whose notes aren't in its object, are failures: nothing was written, and
 *    the outbox sends the save again;
 *  - a failure on the way may have landed. The outbox's own retry, or the person pressing Save again, is the one place
 *    that sends it again.
 *
 * Addressed by the workspace's slug and naming its id in the body, and sent only where both are known: the gateway
 * refuses a save named for any workspace but the one its session acts in, so a queue filed under one workspace can
 * never be written into another (`queuedWrite.ts`).
 *
 * Pure apart from `fetch`; fields are read by name, never spread.
 */

import { ConvexError } from "convex/values";
import { GrantTimeoutError, grantRetryAfterMs, isDefinitiveGrantRefusal } from "../../agent/consoleGrantCache";
import type { ConflictCheck } from "./types";

/** Long enough for a large note on a slow link. */
export const GATEWAY_NOTE_WRITE_TIMEOUT_MS = 30_000;

/** What one save answers. */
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

const refusal = (code: string, message: string, more: { currentEtag?: string } = {}) => new ConvexError({ code, message, ...more });
const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/** Words for a refusal the gateway named and sent without any, or that the app says in its own. */
const WORDS: Readonly<Record<string, string>> = {
  CONFLICT: "That file changed somewhere else while you were editing it.",
  LINKED_REPEAT: "That note was already made.",
  LINKED_RETRY: "That note is not saved yet. It will be sent again.",
  MAIL_READ_ONLY: "refused: this mail is read-only (a memo), and only its area's owner or delegate can post here.",
  POSITION_READ_ONLY: "refused: you may not change this position's records. Nothing was written.",
  SEAT_READ_ONLY: "refused: only a person may change their own delegate seat. Nothing was written.",
};
/** Said the app's way, whatever the gateway's words. */
const OWN_WORDS: Readonly<Record<string, string>> = {
  VIEW_ONLY: "You can view this note, but you can't change it. Ask its owner for edit access.",
  WRITE_BUDGET_EXCEEDED: "This workspace is busy. Refresh and try again in a minute.",
};

/** What a save that did not land is, from the gateway's status and body. */
function failureOf(status: number, body: unknown): Error {
  const fields = (body ?? {}) as Record<string, unknown>;
  const code = text(fields.code) ?? (status === 409 && fields.error === "conflict" ? "CONFLICT" : null);
  // Named, and refused before anything was written. A 5xx may have landed, whatever it is called, but for this one.
  if (code !== null && ((status >= 400 && status < 500) || code === "STORAGE_UNSAFE")) {
    const currentEtag = text(fields.currentEtag);
    return refusal(code, OWN_WORDS[code] ?? text(fields.message) ?? WORDS[code] ?? "That save was refused. Nothing was written.", currentEtag === null ? {} : { currentEtag });
  }
  if (status === 401) return refusal("NOT_AUTHENTICATED", "Your sign-in could not be checked. Your words are kept, and will be sent again.");
  if (status === 403) return refusal("INSUFFICIENT_ROLE", "You can't change this note. Ask an owner of this workspace for edit access.");
  if (status === 400) return fields.error === "invalid_path" ? refusal("PATH_INVALID", "That path is not allowed.") : refusal("INVALID", "That save could not be read.");
  if (status === 413) return refusal("CONTENT_TOO_LARGE", "That note is too large to save.");
  // The workspace's notes are not in its object, or it has just been renamed and its old address answers for another.
  if (status === 409) return refusal("STORAGE_FAILED", "This workspace can't take the save right now. Your words are kept, and will be sent again.");
  return lost();
}

/** One save through the gateway with the console grant: refused once, re-minted once, never a loop. */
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
  /** "Remove encryption", and nothing else: the one save that puts plain words over a locked note. */
  unlock?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<GatewayWritten> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") throw lost();
  const body = JSON.stringify({
    workspaceId: options.workspaceId,
    path: options.path,
    text: options.text,
    // Never dropped and never replaced: no version is a create, and the gateway refuses it over an existing note.
    ...(options.onlyCurrent ? { onlyCurrent: true, expectedNoteId: options.expectedNoteId } : {}),
    ...(options.expectedEtag === undefined ? {} : { expectedEtag: options.expectedEtag }),
    ...(options.pressedAt === undefined ? {} : { pressedAt: options.pressedAt }),
    ...(options.unlock ? { unlock: true } : {}),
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

  // Nothing has been sent yet, so a grant that can't be had wrote nothing. Out of time and out of this hour's grants are
  // both tried again later, and so is every refusal but the ones about who is in the workspace: a person's own object that
  // isn't ready or didn't answer says "try again".
  const mint = async (refresh: false | { rejected: string }): Promise<string> => {
    try {
      return await options.token(refresh);
    } catch (error) {
      if (error instanceof GrantTimeoutError) throw lost();
      if (grantRetryAfterMs(error) !== null) throw refusal("RATE_LIMITED", "Too many saves for now. Your words are kept, and will be sent again.");
      const signedOut = (error as { data?: { code?: unknown } } | null)?.data?.code === "NOT_AUTHENTICATED";
      if (error instanceof ConvexError && !signedOut && !isDefinitiveGrantRefusal(error)) {
        throw refusal("STORAGE_FAILED", text((error.data as { message?: unknown } | null)?.message) ?? "Could not connect right now. Try again.");
      }
      throw error;
    }
  };
  const token = await mint(false);
  let answer = await send(token);
  const code = text((answer.body as { code?: unknown } | null)?.code);
  // A note out of reach answers as a missing one, and an hour-old grant may be from before they were made an owner.
  if (answer.status === 401 || (answer.status === 403 && (code === null || code === "INSUFFICIENT_ROLE")) || (answer.status === 404 && code === "FILE_NOT_FOUND")) {
    answer = await send(await mint({ rejected: token }));
  }
  if (answer.status !== 200) throw failureOf(answer.status, answer.body);
  const written = readWritten(answer.body);
  // It landed, but this build cannot read what came back: a failure the outbox retries, never a second save.
  if (written === null) throw lost();
  return written;
}
