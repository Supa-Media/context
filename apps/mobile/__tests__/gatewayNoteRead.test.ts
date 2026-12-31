import { describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { noteReadUrl, readNoteAnswer, readNoteThroughGateway } from "../features/console/files/gatewayNoteRead";
import { refusesOpen } from "../features/console/files/browser/errors";

/**
 * The app opening a note through the gateway (`gatewayNoteRead.ts`, Dev2 2026-11-11), the one place it is read
 * (SUPA-93, 2026-12-31). A read that could not finish is never a refusal that closes the note.
 */

const URL_ = "https://gateway.test/@alice/files/read";
const NOTE = {
  kind: "file",
  path: "1-projects/plan.md",
  text: "# Plan\n",
  etag: "c2.doc.rev",
  rawEtag: "raw-1",
  documentId: "doc",
  visibility: "team",
  inherited: "private",
  exception: true,
  readOnly: false,
  encrypted: false,
};

function fakeFetch(answers: { status: number; body: unknown }[], sent: { url: string; init: RequestInit }[] = []) {
  return (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    const next = answers.shift();
    if (next === undefined) throw new TypeError("offline");
    return { status: next.status, json: async () => next.body } as Response;
  }) as unknown as typeof fetch;
}

const token = async (refresh: false | { rejected: string }) => (refresh === false ? "t1" : "t2");

describe("the address", () => {
  test("names the workspace when it is known, and is null for an endpoint that is not a web address", () => {
    expect(noteReadUrl("https://gateway.test/mcp", "alice")).toBe(URL_);
    expect(noteReadUrl("https://gateway.test/mcp", null)).toBe("https://gateway.test/files/read");
    expect(noteReadUrl("https://gateway.test/mcp", "../evil")).toBe("https://gateway.test/files/read");
    expect(noteReadUrl("not a url", "alice")).toBeNull();
  });
});

describe("one open", () => {
  test("is the note, sent with the grant and only the path", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const note = await readNoteThroughGateway({ url: URL_, token, path: NOTE.path, fetchImpl: fakeFetch([{ status: 200, body: NOTE }], sent) });
    expect(note).toEqual(NOTE);
    expect(sent).toHaveLength(1);
    expect((sent[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer t1");
    expect(JSON.parse(String(sent[0]!.init.body))).toEqual({ path: NOTE.path });
  });

  test("each refusal says what it is, and only a missing or forbidden note closes the open", async () => {
    for (const [status, code, closes] of [[404, "FILE_NOT_FOUND", true], [403, "FORBIDDEN", true], [413, "FILE_TOO_LARGE", true], [409, "STORAGE_UNSAFE", false]] as const) {
      const caught = await readNoteThroughGateway({ url: URL_, token, path: NOTE.path, fetchImpl: fakeFetch([{ status, body: { error: "x" } }]) }).catch((error: unknown) => error);
      expect((caught as ConvexError<{ code: string }>).data.code).toBe(code);
      expect(refusesOpen(caught)).toBe(closes);
    }
  });

  test("a grant that cannot be minted fails with the minting's own error, and nothing is sent", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const offline = new TypeError("offline");
    await expect(readNoteThroughGateway({ url: URL_, token: async () => { throw offline; }, path: NOTE.path, fetchImpl: fakeFetch([], sent) })).rejects.toBe(offline);
    expect(sent).toEqual([]);
  });

  test("a refused grant is re-minted once, never in a loop", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const read = readNoteThroughGateway({
      url: URL_,
      token,
      path: NOTE.path,
      fetchImpl: fakeFetch([{ status: 401, body: {} }, { status: 401, body: {} }], sent),
    });
    await expect(read).rejects.toMatchObject({ data: { code: "STORAGE_UNSAFE" } });
    expect(sent.map((one) => (one.init.headers as Record<string, string>).authorization)).toEqual(["Bearer t1", "Bearer t2"]);
  });

  test("a read the gateway could not finish is STORAGE_UNSAFE, which keeps the note open", async () => {
    let caught: unknown = null;
    try {
      await readNoteThroughGateway({ url: URL_, token, path: NOTE.path, fetchImpl: fakeFetch([{ status: 503, body: { error: "unavailable" } }]) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConvexError);
    expect((caught as ConvexError<{ code: string }>).data.code).toBe("STORAGE_UNSAFE");
    expect(refusesOpen(caught)).toBe(false);
  });

  test("no answer at all is a network failure, not a refusal", async () => {
    await expect(readNoteThroughGateway({ url: URL_, token, path: NOTE.path, fetchImpl: fakeFetch([]) })).rejects.toBeInstanceOf(TypeError);
  });

  test("an answer this build cannot read is never shown as the note", () => {
    expect(readNoteAnswer({ ...NOTE, text: 3 })).toBeNull();
    expect(readNoteAnswer({ ...NOTE, kind: "folder" })).toBeNull();
    expect(readNoteAnswer({ ...NOTE, encrypted: true, readOnly: false })?.readOnly).toBe(true);
  });
});

describe("what closes an open", () => {
  test("access and existence still close it; a read that could not finish does not", () => {
    expect(refusesOpen(new ConvexError({ code: "FORBIDDEN", message: "no" }))).toBe(true);
    expect(refusesOpen(new ConvexError({ code: "FILE_NOT_FOUND", message: "no" }))).toBe(true);
    expect(refusesOpen(new ConvexError({ code: "SOMETHING_NEW", message: "no" }))).toBe(true);
    expect(refusesOpen(new ConvexError({ code: "STORAGE_UNSAFE", message: "later" }))).toBe(false);
    expect(refusesOpen(new TypeError("offline"))).toBe(false);
  });
});

describe("a wave of reads (SUPA-203)", () => {
  function gated() {
    let inFlight = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    const fetchImpl = (async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise<void>((resolve) => releases.push(resolve));
      inFlight -= 1;
      return { status: 200, json: async () => NOTE } as Response;
    }) as unknown as typeof fetch;
    return { fetchImpl, peak: () => peak, releases };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("never more than the cap is in flight; the rest wait and all finish", async () => {
    const g = gated();
    const reads = Array.from({ length: 40 }, (_, i) => readNoteThroughGateway({ url: URL_, token, path: `n/${i}.md`, fetchImpl: g.fetchImpl }));
    for (let i = 0; i < 40; i++) {
      await tick();
      g.releases.splice(0).forEach((r) => r());
    }
    const done = await Promise.all(reads);
    expect(done).toHaveLength(40);
    expect(g.peak()).toBeLessThanOrEqual(6);
  });

  test("identical peeks in flight share one call; opens are never merged", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const answers = () => Array.from({ length: 5 }, () => ({ status: 200, body: NOTE }));
    const f = fakeFetch(answers(), sent);
    const peeks = await Promise.all(Array.from({ length: 5 }, () => readNoteThroughGateway({ url: URL_, token, path: NOTE.path, peek: true, fetchImpl: f })));
    expect(sent).toHaveLength(1);
    expect(peeks.every((p) => p?.path === NOTE.path)).toBe(true);
    sent.length = 0;
    await Promise.all([1, 2, 3].map(() => readNoteThroughGateway({ url: URL_, token, path: NOTE.path, fetchImpl: fakeFetch(answers(), sent) })));
    expect(sent).toHaveLength(3);
    sent.length = 0;
    await Promise.all([1, 2].map(() => readNoteThroughGateway({ url: URL_, token, path: NOTE.path, background: true, fetchImpl: f })));
    expect(sent.map(({ init }) => JSON.parse(String(init.body)))).toEqual(Array(2).fill({ path: NOTE.path, background: true }));
  });
});
