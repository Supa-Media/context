/**
 * The app opening a note through the gateway's `POST /files/read` (`apps/mcp/src/live/noteReadRoute.js`): read in
 * the note's workspace object, by the one copy of the editing-history engine there is.
 *
 * Until 2026-11-11 every open went to the control plane's `files.readNote`, which ran a second copy of that engine
 * against the object over the network while the gateway saved the person's typing with the first. A read caught
 * between two saves gave up with "This note cannot be opened safely for collaborative editing right now", and the
 * app closed the note the person was typing in (Dev2, 2026-11-11: "duplicated sources of information").
 *
 * The control plane is asked only when the gateway says the note is not its to answer (409 `not_object`: a workspace
 * whose notes are not in its object yet, a picture, a Tex note, a renamed note's old address to follow, a name with
 * no note this reader may open), or when there is no gateway address to ask. Anything else is the answer: a read the
 * engine cannot finish just now is a `STORAGE_UNSAFE` error the open does not close the note for
 * (`refusesOpen` in `browser/errors.ts`), and a network failure is a network failure, which the open answers from
 * the device's copy as it always has.
 *
 * Pure apart from `fetch`; fields are read by name, never spread.
 */

import { readNote, readNotes } from "@context/sdk/operations";
import { ConvexError } from "convex/values";
import type { Visibility } from "./types";

/** Long enough for a slow link; the open shows the device's copy meanwhile. */
export const GATEWAY_NOTE_READ_TIMEOUT_MS = 20_000;

export const NOTE_READ_UNAVAILABLE = "This note can't be loaded right now. What you see is kept; it will catch up.";

/** What one open answers: the shape `files.readNote` answers. */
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
const peeksInFlight = new Map<string, Promise<GatewayNoteRead | null>>();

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

const unavailable = () => new ConvexError({ code: "STORAGE_UNSAFE", message: NOTE_READ_UNAVAILABLE });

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
 * One open through the gateway with the console grant: refused once, re-minted once, never a loop. `null` means "ask
 * the control plane"; anything else is the answer or the error to act on.
 */
export function readNoteThroughGateway(options: SingleRead): Promise<GatewayNoteRead | null> {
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
type SignedRead = (path: string, request: object) => Promise<GatewayAnswer | null>;

// Keep the host's workspace address, grant refresh and timeout outside the SDK.
// Invalid gateway inputs follow the same handoff as an HTTP 400. A transport
// rejection must propagate, so catch synchronous validation only.
function withReadTransport(
  options: ReadTransport,
  invoke: (send: SignedRead) => Promise<GatewayAnswer | null>,
): Promise<GatewayAnswer | null> {
  try {
    return invoke((_path, request) => sendRead(options, request));
  } catch (error) {
    if (error instanceof TypeError) return Promise.resolve(null);
    throw error;
  }
}

async function sendRead(
  options: ReadTransport,
  request: object,
): Promise<GatewayAnswer | null> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") return null;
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

  let token: string;
  try {
    token = await options.token(false);
  } catch {
    return null; // No grant to send: the control plane, which signs in its own way.
  }
  if (typeof token !== "string" || token === "") return null;
  let answer = await send(token);
  if (answer.status === 401) {
    try {
      token = await options.token({ rejected: token });
    } catch {
      return null;
    }
    answer = await send(token);
  }
  return answer;
}

async function readOnce(options: SingleRead): Promise<GatewayNoteRead | null> {
  const answer = await withReadTransport(options, send => readNote.call(send, {
    path: options.path, peek: options.peek, background: options.background,
  }));
  if (!answer) return null;
  if (answer.status === 200) {
    const note = readNoteAnswer(answer.body);
    if (note === null) throw unavailable();
    return note;
  }
  // The gateway's own word that this is not its to answer, and an answer about access the control plane words better.
  if (answer.status === 409 || answer.status === 401 || answer.status === 403 || answer.status === 400 || answer.status === 404 || answer.status === 405) return null;
  throw unavailable();
}

/** `POST /files/read-many` on the gateway that serves `mcpEndpoint`, addressed to `slug` when known, or `null`. */
export function noteReadManyUrl(mcpEndpoint: string, slug: string | null): string | null {
  return readUrl(mcpEndpoint, slug, readNotes.path);
}

/** One path of a batch, in the shape `files.readNotes` answers (`BatchRead` in `lib/fileOps.ts`). */
export type GatewayBatchRead =
  | { path: string; outcome: "read"; note: GatewayNoteRead }
  | { path: string; outcome: "error"; code: string; message: string }
  | { path: string; outcome: "deferred" };

/**
 * A batch through the gateway with the console grant: refused once, re-minted once, never a loop. `null` means "ask
 * the control plane for the whole batch"; otherwise `read` holds what the gateway answered and `notServed` the paths
 * the control plane is still asked for (a picture, a Tex note, a note this reader may not open: the gateway answers
 * those alike). A network failure throws, as a Convex call that never came back does.
 */
export async function readNotesThroughGateway(options: ReadTransport & {
  paths: string[];
  /** The Markdown as stored, without the editing history: what a folder List and the offline copy's retry read. */
  plain?: boolean;
}): Promise<{ read: GatewayBatchRead[]; notServed: string[] } | null> {
  const answer = await withReadTransport(options, send => readNotes.call(send, { paths: options.paths, plain: options.plain }));
  if (!answer) return null;
  // Too many batches this minute: a failure like a dropped connection, so the caller stops and comes back later rather
  // than sending the same reads through the control plane.
  if (answer.status === 429) throw new TypeError("Network request failed");
  // Anything but a whole answer is the control plane's batch, as before: it words refusals and outages its own way.
  if (answer.status !== 200) return null;
  const results = (answer.body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return null;
  const asked = new Set(options.paths);
  const read: GatewayBatchRead[] = [];
  const notServed: string[] = [];
  const answered = new Set<string>();
  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    const { path, outcome, note, code, message } = item as Record<string, unknown>;
    if (typeof path !== "string" || !asked.has(path) || answered.has(path)) continue;
    answered.add(path);
    if (outcome === "read") {
      const parsed = readNoteAnswer(note);
      // A note this build cannot read is asked of the control plane rather than dropped.
      if (parsed !== null && parsed.path === path) read.push({ path, outcome: "read", note: parsed });
      else notServed.push(path);
    } else if (outcome === "deferred") {
      // Past the answer's byte budget: asked again by the caller, as the control plane's `deferred` is.
      read.push({ path, outcome: "deferred" });
    } else if (outcome === "error" && typeof code === "string") {
      read.push({ path, outcome: "error", code, message: typeof message === "string" ? message : NOTE_READ_UNAVAILABLE });
    } else {
      notServed.push(path);
    }
  }
  // A path the answer left out is the control plane's too.
  for (const path of options.paths) if (!answered.has(path)) notServed.push(path);
  return { read, notServed };
}
