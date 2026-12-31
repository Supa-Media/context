/**
 * The app opening a note through the gateway's `POST /files/read` (`apps/mcp/src/live/noteReadRoute.js`): read in
 * the note's workspace object, by the one copy of the editing-history engine there is.
 *
 * Until 2026-11-11 every open went to the control plane's `files.readNote`, which ran a second copy of that engine
 * against the object over the network while the gateway saved the person's typing with the first. A read caught
 * between two saves gave up with "This note cannot be opened safely for collaborative editing right now", and the
 * app closed the note the person was typing in (Dev2, 2026-11-11: "duplicated sources of information").
 *
 * The gateway answers every read (SUPA-93, 2026-12-31): the control plane, which used to be asked for what it handed
 * back, reads no note for the app any more. A note that is not there, or that this reader may not open, is
 * `FILE_NOT_FOUND`; a read the engine cannot finish just now is a `STORAGE_UNSAFE` error the open does not close the
 * note for (`refusesOpen` in `browser/errors.ts`); a network failure is a network failure, which the open answers from
 * the device's copy as it always has; and a grant that cannot be minted fails with the minting's own error.
 *
 * Pure apart from `fetch`; fields are read by name, never spread.
 */

import { readNote, readNotes } from "@context/sdk/operations";
import { ConvexError } from "convex/values";
import { grantRetryAfterMs } from "../../agent/consoleGrantCache";
import type { Visibility } from "./types";

/** Long enough for a slow link; the open shows the device's copy meanwhile. */
export const GATEWAY_NOTE_READ_TIMEOUT_MS = 20_000;

export const NOTE_READ_UNAVAILABLE = "This note can't be loaded right now. What you see is kept; it will catch up.";

/** What one open answers. */
export interface GatewayNoteRead {
  kind: "file";
  path: string;
  text: string;
  etag: string;
  rawEtag?: string;
  noteId?: string;
  documentId?: string;
  visibility: Visibility;
  inherited: Visibility;
  exception: boolean;
  readOnly: boolean;
  encrypted: boolean;
}

/** `POST /files/read` on the gateway that serves `mcpEndpoint`, addressed to `slug` when known, or `null`. */
export function noteReadUrl(mcpEndpoint: string, slug: string | null): string | null {
  return readUrl(mcpEndpoint, slug, readNote.path);
}

function readUrl(mcpEndpoint: string, slug: string | null, route: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const named = typeof slug === "string" && /^[a-z0-9][a-z0-9-]*$/.test(slug) ? `/@${slug}` : "";
  return `${parsed.origin}${named}${route}`;
}

/** The gateway's answer, or `null` for a body this build cannot read. */
export function readNoteAnswer(body: unknown): GatewayNoteRead | null {
  if (!body || typeof body !== "object") return null;
  const { kind, path, text, etag, rawEtag, noteId, documentId, visibility, inherited, exception, readOnly, encrypted } = body as Record<string, unknown>;
  if (kind !== "file" || typeof path !== "string" || typeof text !== "string" || typeof etag !== "string" || etag === "") return null;
  if (typeof visibility !== "string" || typeof inherited !== "string") return null;
  if (typeof exception !== "boolean" || typeof readOnly !== "boolean" || typeof encrypted !== "boolean") return null;
  return {
    kind: "file",
    path,
    text,
    etag,
    ...(typeof noteId === "string" ? { noteId } : {}),
    ...(typeof rawEtag === "string" ? { rawEtag } : {}),
    ...(typeof documentId === "string" ? { documentId } : {}),
    visibility: visibility as Visibility,
    inherited: inherited as Visibility,
    exception,
    // Never less than the note says of itself: an encrypted note is read-only whatever came with it.
    readOnly: readOnly || encrypted,
    encrypted,
  };
}

/**
 * How many `POST /files/read` calls one app instance has in flight at once (SUPA-203). Bug Basher's reads of the
 * 2026-12-20..22 logs show 140 to 200 of these arriving within 1 to 4 s on one workspace object, 89% of its
 * "Durable Object is overloaded" errors. The rest wait their turn here, in the order asked, so the object sees a
 * steady few instead of one wave.
 */
export const MAX_CONCURRENT_NOTE_READS = 6;

let reading = 0;
const waiting: Array<() => void> = [];
/** Peeks for the same address and path already on the way share that one call. */
const peeksInFlight = new Map<string, Promise<GatewayNoteRead>>();

async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (reading >= MAX_CONCURRENT_NOTE_READS) await new Promise<void>((resolve) => waiting.push(resolve));
  else reading += 1;
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next(); // the slot passes straight to the next read
    else reading -= 1;
  }
}

const refused = (code: string, message: string) => new ConvexError({ code, message });
const unavailable = () => refused("STORAGE_UNSAFE", NOTE_READ_UNAVAILABLE);

/** What a status other than 200 says to the reader. 404 is one answer for a missing note and one held back. */
function refusalOf(status: number): ConvexError<{ code: string; message: string }> {
  if (status === 404) return refused("FILE_NOT_FOUND", "That file does not exist.");
  if (status === 403) return refused("FORBIDDEN", "You can't open this.");
  if (status === 400) return refused("PATH_INVALID", "That is not a file that can be opened.");
  if (status === 413) return refused("FILE_TOO_LARGE", "That file is too large to open here.");
  return unavailable();
}

type ReadTransport = {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
};
type SingleRead = ReadTransport & {
  path: string;
  peek?: boolean;
  background?: boolean;
};

/**
 * One open through the gateway with the console grant: refused once, re-minted once, never a loop. The answer, or
 * the error to act on.
 */
export function readNoteThroughGateway(options: SingleRead): Promise<GatewayNoteRead> {
  // Only a peek is shared: it starts nothing and counts nothing, so two of them are the same read. An open is never merged.
  if (options.peek && options.background) return Promise.reject(new TypeError("Choose one read mode."));
  if (options.peek !== true) return inTurn(() => readOnce(options));
  // A signal-bearing peek is its caller's alone: one caller's abort must never cancel another's shared peek.
  if (options.signal !== undefined) return inTurn(() => readOnce(options));
  const key = `${options.url}\n${options.path}`;
  const shared = peeksInFlight.get(key);
  if (shared) return shared;
  const started = inTurn(() => readOnce(options)).finally(() => peeksInFlight.delete(key));
  peeksInFlight.set(key, started);
  return started;
}

type GatewayAnswer = { status: number; body: unknown };
type SignedRead = (path: string, request: object) => Promise<GatewayAnswer>;

// Keep the host's workspace address, grant refresh and timeout outside the SDK. An input the SDK refuses before it is
// sent is the refusal an HTTP 400 is. A transport rejection must propagate, so catch synchronous validation only.
function withReadTransport(
  options: ReadTransport,
  invoke: (send: SignedRead) => Promise<GatewayAnswer>,
): Promise<GatewayAnswer> {
  try {
    return invoke((_path, request) => sendRead(options, request));
  } catch (error) {
    if (error instanceof TypeError) return Promise.resolve({ status: 400, body: null });
    throw error;
  }
}

async function sendRead(
  options: ReadTransport,
  request: object,
): Promise<GatewayAnswer> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") throw new TypeError("Network request failed");
  const stopped = () => options.signal?.aborted === true;
  const send = async (token: string): Promise<GatewayAnswer> => {
    const abort = typeof AbortController === "function" ? new AbortController() : null;
    const external = options.signal;
    const onExternalAbort = () => abort?.abort();
    if (abort !== null && external !== undefined) {
      if (external.aborted) abort.abort();
      else external.addEventListener("abort", onExternalAbort, { once: true });
    }
    const deadline = setTimeout(() => abort?.abort(), options.timeoutMs ?? GATEWAY_NOTE_READ_TIMEOUT_MS);
    try {
      if (stopped()) throw new TypeError("Network request failed");
      const response = await doFetch(options.url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(request),
        ...(abort === null ? {} : { signal: abort.signal }),
      });
      const body = await response.json().catch(() => null);
      if (abort?.signal.aborted || stopped()) throw new TypeError("Network request failed");
      return { status: response.status, body };
    } catch {
      // The reason is dropped: an error here can carry the address.
      throw new TypeError("Network request failed");
    } finally {
      clearTimeout(deadline);
      if (abort !== null && external !== undefined) external.removeEventListener("abort", onExternalAbort);
    }
  };

  // A grant that cannot be minted is the minting's own error: signed out, not a member, or no network.
  const mint = async (refresh: false | { rejected: string }) => {
    try {
      return await options.token(refresh);
    } catch (error) {
      // The hour's grants are spent: nothing was said about the note, so the device's copy stands in.
      if (grantRetryAfterMs(error) !== null) throw new TypeError("Network request failed");
      throw error;
    }
  };
  let token = await mint(false);
  if (typeof token !== "string" || token === "") throw unavailable();
  let answer = await send(token);
  if (answer.status === 401) {
    token = await mint({ rejected: token });
    answer = await send(token);
  }
  return answer;
}

async function readOnce(options: SingleRead): Promise<GatewayNoteRead> {
  const answer = await withReadTransport(options, send => readNote.call(send, {
    path: options.path, peek: options.peek, background: options.background,
  }));
  if (answer.status !== 200) throw refusalOf(answer.status);
  const note = readNoteAnswer(answer.body);
  if (note === null) throw unavailable();
  return note;
}

/** `POST /files/read-many` on the gateway that serves `mcpEndpoint`, addressed to `slug` when known, or `null`. */
export function noteReadManyUrl(mcpEndpoint: string, slug: string | null): string | null {
  return readUrl(mcpEndpoint, slug, readNotes.path);
}

/** One path of a batch. */
export type GatewayBatchRead =
  | { path: string; outcome: "read"; note: GatewayNoteRead }
  | { path: string; outcome: "error"; code: string; message: string }
  | { path: string; outcome: "deferred" };

/**
 * A batch through the gateway with the console grant: refused once, re-minted once, never a loop. A path the answer
 * leaves out, or whose note this build cannot read, is left out here too, which every caller counts as not done. A
 * network failure throws.
 */
export async function readNotesThroughGateway(options: ReadTransport & {
  paths: string[];
  /** The Markdown as stored, without the editing history: what a folder List and the offline copy's retry read. */
  plain?: boolean;
}): Promise<GatewayBatchRead[]> {
  const answer = await withReadTransport(options, send => readNotes.call(send, { paths: options.paths, plain: options.plain }));
  // Too many batches this minute: a failure like a dropped connection, so the caller stops and comes back later.
  // So is a gateway that cannot answer: it said nothing about any note.
  if (answer.status === 429 || answer.status >= 500) throw new TypeError("Network request failed");
  if (answer.status !== 200) throw refusalOf(answer.status);
  const results = (answer.body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw unavailable();
  const asked = new Set(options.paths);
  const read: GatewayBatchRead[] = [];
  const answered = new Set<string>();
  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    const { path, outcome, note, code, message } = item as Record<string, unknown>;
    if (typeof path !== "string" || !asked.has(path) || answered.has(path)) continue;
    answered.add(path);
    if (outcome === "read") {
      const parsed = readNoteAnswer(note);
      if (parsed !== null && parsed.path === path) read.push({ path, outcome: "read", note: parsed });
    } else if (outcome === "deferred") {
      // Past the answer's byte budget: asked again by the caller.
      read.push({ path, outcome: "deferred" });
    } else if (outcome === "error" && typeof code === "string") {
      read.push({ path, outcome: "error", code, message: typeof message === "string" ? message : NOTE_READ_UNAVAILABLE });
    }
  }
  return read;
}
