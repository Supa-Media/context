/**
 * COUNTING WHAT A FILE OPERATION SENDS — `functions/lib/filesFns/egressMeter.ts`.
 *
 * Convex bills `files.runFileOperation` for outbound request bodies and shows
 * one total for the function. The meter counts requests and body bytes per
 * operation so a log read can name the sender. It must count every body shape
 * the stores send, pass every request through unchanged, and log counts only.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted; counts are across this file.
 *
 *   string bodies counted by `.length` (UTF-16) instead of UTF-8 bytes 1
 *   `wrap` drops `init` on the way through                             1
 *   the log line carries the request URL                               1
 *   `meterPuts` counts no write (`n += 0`)                              1
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import {
  bodyBytes,
  createEgressMeter,
  logOperationEgress,
  meteredOperation,
  meterPuts,
  putCategory,
} from "../functions/lib/filesFns/egressMeter";

afterEach(() => vi.restoreAllMocks());

describe("egress meter", () => {
  test("body sizes are bytes on the wire", () => {
    expect(bodyBytes(undefined)).toBe(0);
    expect(bodyBytes(null)).toBe(0);
    expect(bodyBytes("é")).toBe(2);
    expect(bodyBytes(new Uint8Array(5))).toBe(5);
    expect(bodyBytes(new ArrayBuffer(7))).toBe(7);
    expect(bodyBytes(new Blob(["abc"]))).toBe(3);
    expect(bodyBytes(new URLSearchParams({ a: "b" }))).toBe(3);
    expect(bodyBytes(new ReadableStream())).toBeNull();
  });

  test("a wrapped fetch counts each request and passes it through unchanged", async () => {
    const meter = createEgressMeter();
    const seen: [unknown, RequestInit | undefined][] = [];
    const inner = (async (input: URL | RequestInfo, init?: RequestInit) => {
      seen.push([input, init]);
      return new Response("ok");
    }) as typeof fetch;
    const wrapped = meter.wrap(inner);
    const put = { method: "PUT", body: "hello", headers: { "if-match": "x" } };
    await wrapped("https://bucket.example/notes/a.md", put);
    await wrapped("https://bucket.example/notes/a.md");
    await wrapped("https://bucket.example/big", { method: "PUT", body: new ReadableStream() });

    expect(seen[0]).toEqual(["https://bucket.example/notes/a.md", put]);
    expect(meter.totals).toEqual({ requests: 3, bytes: 5, unsized: 1 });
  });

  test("one counts-only line per operation that sent anything", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const idle = createEgressMeter();
    logOperationEgress("read", idle);
    expect(log).not.toHaveBeenCalled();

    const meter = createEgressMeter();
    await meter.wrap((async () => new Response("")) as typeof fetch)("https://bucket.example/secret-path", { body: "abcd" });
    logOperationEgress("write", meter);
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0][0]);
    expect(JSON.parse(line)).toEqual({ event: "file_op_egress", kind: "write", requests: 1, bytes: 4, unsized: 0 });
    expect(line).not.toContain("bucket.example");
  });

  test("an operation that throws still logs what it sent", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(
      meteredOperation("write", async (meter) => {
        await meter.wrap((async () => new Response("")) as typeof fetch)("https://bucket.example/a", { body: "ab" });
        throw new Error("bucket said no");
      }),
    ).rejects.toThrow("bucket said no");
    expect(JSON.parse(String(log.mock.calls[0][0]))).toMatchObject({ kind: "write", requests: 1, bytes: 2 });
  });

  test("store writes are counted by category, never by key", async () => {
    expect(putCategory(".context/communications/gmail/messages/ab/2026-12-05.json")).toBe("gmail_cache");
    expect(putCategory(".context/communications/contacts.json")).toBe("communications");
    expect(putCategory(".context/collaboration/n1.yjs")).toBe("collaboration");
    expect(putCategory(".context/search/index.json")).toBe("search");
    expect(putCategory(".context/other")).toBe("context_other");
    expect(putCategory("notes/inbox/2026-12-05.md")).toBe("note");
    expect(putCategory("files/n1.pdf")).toBe("file");
    expect(putCategory("inbox/email/me/attachments/.manifest.json")).toBe("mail_attachment_manifest");
    expect(putCategory("inbox/email/me/attachments/.manifest-2026-12.json")).toBe("mail_attachment_manifest");
    expect(putCategory("inbox/email/me/attachments/.manifest-2026-12-30.json")).toBe("mail_attachment_manifest");
    expect(putCategory("inbox/email/me/attachments/2026/12/05/abc-photo.jpg")).toBe("mail_attachment");

    const meter = createEgressMeter();
    const written: string[] = [];
    const store = { put: async (key: string, _value: unknown) => void written.push(key) };
    const same = meterPuts(store, meter);
    expect(same).toBe(store);
    await store.put("notes/private-name.md", "abc");
    await store.put(".context/communications/gmail/messages/h/d.json", new Uint8Array(10));
    await store.put(".context/communications/gmail/messages/h/e.json", "12345");
    expect(written).toHaveLength(3);
    expect(meter.puts).toEqual({ note: { n: 1, bytes: 3 }, gmail_cache: { n: 2, bytes: 15 } });

    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    meter.totals.requests = 3;
    logOperationEgress("write", meter);
    const line = String(log.mock.calls[0][0]);
    expect(JSON.parse(line).puts).toEqual(meter.puts);
    expect(line).not.toContain("private-name");
  });
});
