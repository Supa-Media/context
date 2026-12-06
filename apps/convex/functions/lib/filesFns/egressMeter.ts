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

export interface EgressMeter {
  /** `fetchImpl` with every request counted. */
  wrap: (fetchImpl: typeof fetch) => typeof fetch;
  /** Requests sent, bytes in bodies whose size is known, and bodies whose size is not (a stream). */
  readonly totals: { requests: number; bytes: number; unsized: number };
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
  console.log(JSON.stringify({ event: "file_op_egress", kind, requests, bytes, unsized }));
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
