/**
 * How many request-body bytes one file operation sends out of this deployment.
 *
 * Convex bills `files.runFileOperation` for its outbound fetch bodies (Data
 * Egress), and its Usage page gives one total for the whole function. Which
 * operation sends them (a Gmail day save, a projection pass, a search index
 * sweep) is invisible there. The barrier wraps the store's `fetchImpl` in one
 * of these, and the action logs one line per operation with the kind, the
 * request count and the bytes, so a log read can name the biggest sender
 * before anyone cuts it (`docs/decisions/app-and-console/convex-cost.md`).
 *
 * Counts only: no URL, key, path, header or body is kept or logged.
 */

import { isNotePath } from "@context/shared/src/fileKinds.cjs";

export interface EgressMeter {
  /** `fetchImpl` with every request counted. */
  wrap: (fetchImpl: typeof fetch) => typeof fetch;
  /** Requests sent, bytes in bodies whose size is known, and bodies whose size is not (a stream). */
  readonly totals: { requests: number; bytes: number; unsized: number };
  /** Store writes by what they wrote (`putCategory`): count and value bytes. */
  readonly puts: Record<string, { n: number; bytes: number }>;
}

/**
 * What a store key is, as one of a few fixed words, so a log line can say which writes carry the bytes without
 * naming a note, a folder or a mailbox.
 */
export function putCategory(key: string): string {
  if (key.startsWith(".context/communications/gmail/messages/")) return "gmail_cache";
  if (key.startsWith(".context/communications/")) return "communications";
  if (key.startsWith(".context/collaboration/")) return "collaboration";
  if (key.startsWith(".context/search/")) return "search";
  if (key.startsWith(".context/")) return "context_other";
  if (/\/attachments\/\.manifest(-\d{4}-\d{2}(-\d{2})?)?\.json$/.test(key)) return "mail_attachment_manifest";
  if (key.includes("/attachments/")) return "mail_attachment";
  if (isNotePath(key)) return "note";
  return "file";
}

/** Count every `put` on `store`, in place, so the store keeps its identity and the seams attached to it. */
export function meterPuts<S extends { put: (key: string, value: never, options?: never) => unknown }>(store: S, meter: EgressMeter): S {
  const put = store.put.bind(store) as (key: string, value: unknown, options?: unknown) => unknown;
  (store as { put: unknown }).put = (key: string, value: unknown, options?: unknown) => {
    const row = (meter.puts[putCategory(String(key))] ??= { n: 0, bytes: 0 });
    row.n += 1;
    row.bytes += bodyBytes(value) ?? 0;
    return put(key, value, options);
  };
  return store;
}

/** The byte length of a request body, or null for a body read as a stream. */
export function bodyBytes(body: unknown): number | null {
  if (body === undefined || body === null) return 0;
  if (typeof body === "string") return new TextEncoder().encode(body).byteLength;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (typeof Blob !== "undefined" && body instanceof Blob) return body.size;
  if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString()).byteLength;
  return null;
}

export function createEgressMeter(): EgressMeter {
  const totals = { requests: 0, bytes: 0, unsized: 0 };
  return {
    totals,
    puts: {},
    wrap: (fetchImpl) =>
      ((input: URL | RequestInfo, init?: RequestInit) => {
        totals.requests += 1;
        const size = bodyBytes(init?.body);
        if (size === null) totals.unsized += 1;
        else totals.bytes += size;
        return fetchImpl(input, init);
      }) as typeof fetch,
  };
}

/** The one log line for an operation that sent anything. Kind is a closed set from `operationValidator`. */
export function logOperationEgress(kind: string, meter: EgressMeter): void {
  const { requests, bytes, unsized } = meter.totals;
  if (requests === 0) return;
  const puts = Object.keys(meter.puts).length > 0 ? { puts: meter.puts } : {};
  console.log(JSON.stringify({ event: "file_op_egress", kind, requests, bytes, unsized, ...puts }));
}

/** Run one operation with a fresh meter, and log what it sent whether it succeeded or threw. */
export async function meteredOperation<T>(kind: string, run: (meter: EgressMeter) => Promise<T>): Promise<T> {
  const meter = createEgressMeter();
  try {
    return await run(meter);
  } finally {
    logOperationEgress(kind, meter);
  }
}
