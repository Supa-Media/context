import { telemetryRoute } from "./privacy";

/**
 * A Sentry timing record (`type: "transaction"`), rebuilt from the few fields a timing needs.
 *
 * Rebuilt, not cleaned: the SDK fills a record's name, tags, contexts and spans from whatever it saw, and a rule
 * that removes what it recognises misses what the next SDK version adds. A field not named here is not sent.
 * Sentry never passes a timing record to `beforeSend`, so `client.ts` hands this to `beforeSendTransaction`.
 */

type Fields = Record<string, unknown>;

/** The SDK's own fixed vocabulary (`ui.load`, `http.client`, `auto.http.browser`), never a sentence or an address. */
const CODE = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/i;
const HEX_ID = /^[0-9a-f]{16,32}$/i;
const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s+/;
const OWN_SITE = /^(?:[a-z0-9-]+\.)*(?:context\.lc|tex\.lc)$/i;

const fields = (value: unknown): Fields => (value !== null && typeof value === "object" ? (value as Fields) : {});
const text = (value: unknown, shape: RegExp): string | undefined =>
  typeof value === "string" && value.length <= 100 && shape.test(value) ? value : undefined;
const number = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

function present(value: Fields): Fields {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}

/** An address as its site and, on our own sites, the route's name. No query, fragment or typed segment. */
export function addressRoute(address: unknown): string | undefined {
  if (typeof address !== "string" || address === "") return undefined;
  if (address.startsWith("/") && !address.startsWith("//")) return telemetryRoute(address.split(/[?#]/, 1)[0]!);
  try {
    const url = new URL(address);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    const own = OWN_SITE.test(url.hostname) || (typeof location !== "undefined" && url.origin === location.origin);
    return own ? `${url.origin}${telemetryRoute(url.pathname)}` : url.origin;
  } catch {
    return undefined;
  }
}

/** A name the SDK gives a page or a request: `GET https://site/path` and `/path` keep their route; any other wording becomes the record's kind. */
export function timingName(name: unknown, op: unknown): string {
  const raw = typeof name === "string" ? name : "";
  const method = METHOD.exec(raw)?.[1];
  const route = addressRoute(method ? raw.replace(METHOD, "") : raw);
  if (route !== undefined) return method ? `${method} ${route}` : route;
  return text(op, CODE) ?? "timing";
}

function timingSpan(value: unknown): Fields {
  const span = fields(value);
  return present({
    trace_id: text(span.trace_id, HEX_ID),
    span_id: text(span.span_id, HEX_ID),
    parent_span_id: text(span.parent_span_id, HEX_ID),
    start_timestamp: number(span.start_timestamp),
    timestamp: number(span.timestamp),
    op: text(span.op, CODE),
    origin: text(span.origin, CODE),
    status: text(span.status, CODE),
    description: timingName(span.description, span.op),
    data: {},
  });
}

function timingMeasurements(value: unknown): Fields {
  const kept: Fields = {};
  for (const [name, item] of Object.entries(fields(value))) {
    const amount = number(fields(item).value);
    if (CODE.test(name) && amount !== undefined) {
      kept[name] = { value: amount, unit: text(fields(item).unit, CODE) ?? "" };
    }
  }
  return kept;
}

/** Where a record sits in its trace, without the attributes the SDK hangs on it. */
export function traceContext(value: unknown): Fields {
  const trace = fields(value);
  return present({
    trace_id: text(trace.trace_id, HEX_ID),
    span_id: text(trace.span_id, HEX_ID),
    parent_span_id: text(trace.parent_span_id, HEX_ID),
    op: text(trace.op, CODE),
    origin: text(trace.origin, CODE),
    status: text(trace.status, CODE),
  });
}

/** The SDK copies the timing's name from here into the envelope's header. */
export function processingWithName(value: unknown, name: string): Fields {
  const processing = fields(value);
  if (processing.dynamicSamplingContext === undefined) return processing;
  const sampling = fields(processing.dynamicSamplingContext);
  return {
    ...processing,
    dynamicSamplingContext: present({ ...sampling, transaction: sampling.transaction === undefined ? undefined : name }),
  };
}

export function timingRecord<T extends object>(event: T): T {
  const source = event as Fields;
  const contexts = fields(source.contexts);
  const trace = fields(contexts.trace);
  const os = fields(contexts.os);
  const userId = fields(source.user).id;
  const name = timingName(source.transaction, trace.op);
  const url = addressRoute(fields(source.request).url);

  return present({
    type: source.type,
    event_id: source.event_id,
    start_timestamp: source.start_timestamp,
    timestamp: source.timestamp,
    platform: source.platform,
    environment: source.environment,
    release: source.release,
    dist: source.dist,
    sdk: source.sdk,
    transaction: name,
    transaction_info: { source: "route" },
    contexts: {
      trace: traceContext(trace),
      ...(contexts.os === undefined ? {} : { os: present({ name: os.name, version: os.version }) }),
    },
    request: url === undefined ? undefined : { url },
    user: typeof userId === "string" ? { id: userId } : undefined,
    measurements: timingMeasurements(source.measurements),
    spans: Array.isArray(source.spans) ? source.spans.map(timingSpan) : [],
    sdkProcessingMetadata: processingWithName(source.sdkProcessingMetadata, name),
  }) as T;
}
