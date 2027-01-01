import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { ConvexError } from "convex/values";

import {
  objectNoteVisibility,
  objectShareList,
  type ObjectVisibility,
  type ObjectVisibilityBody,
} from "../features/console/files/objectNoteVisibility";
import type { ObjectMoveTarget } from "../features/console/files/objectFileOps";

/**
 * Who can see a note or folder, sent to the gateway (`features/console/files/objectNoteVisibility.ts`), which is the
 * only place that can change it.
 *
 *  - 200 with the visibility shape is the result; a list that lands is `null`;
 *  - a refusal keeps its own code and words;
 *  - anything else (no origin, a mint that failed, no network, a timeout, a 5xx) is a change that did not go through.
 *
 * Sabotage: answer a failed request as if it had landed, and the "did not go through" cases fail.
 */

const WS = "w1";
const ORIGIN = "https://gateway.example";
const VISIBILITY_URL = `${ORIGIN}/files/visibility`;

type Reply = { status: number; body?: unknown } | "network" | "hang";

const realFetch = globalThis.fetch;
let replies: Reply[] = [];
type FetchInit = { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal };
let sent: { url: string; init: FetchInit }[] = [];

function fakeResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  replies = [];
  sent = [];
  globalThis.fetch = jest.fn(async (url: string | URL, init?: FetchInit) => {
    sent.push({ url: String(url), init: init ?? {} });
    const next = replies.shift();
    if (next === undefined) throw new Error("no reply scripted");
    if (next === "network") throw new TypeError("Failed to fetch");
    if (next === "hang") {
      return await new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }
    return fakeResponse(next.status, next.body);
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function target(over: Partial<ObjectMoveTarget> = {}): ObjectMoveTarget & { mint: jest.Mock<(rejected?: string) => Promise<string>> } {
  return {
    workspaceId: WS,
    origin: ORIGIN,
    mint: jest.fn(async (_rejected?: string) => "tok-1"),
    ...over,
  } as ObjectMoveTarget & { mint: jest.Mock<(rejected?: string) => Promise<string>> };
}

async function refusalOf(promise: Promise<unknown>): Promise<ConvexError<{ code: string; message: string }>> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    return error as ConvexError<{ code: string; message: string }>;
  }
  throw new Error("expected a refusal");
}

const ANSWER: ObjectVisibility = { kind: "visibility", path: "1-projects/a.md", visibility: "private", inherited: "team", exception: true };
const BODY: ObjectVisibilityBody = { path: "1-projects/a.md", visibility: "private" };

describe("a note's visibility through the gateway", () => {
  test("a 200 returns the visibility result, posted to /files/visibility with the console grant", async () => {
    replies = [{ status: 200, body: ANSWER }];
    const t = target();
    await expect(objectNoteVisibility(t, BODY)).resolves.toEqual(ANSWER);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(VISIBILITY_URL);
    expect(sent[0]!.init.method).toBe("POST");
    expect(sent[0]!.init.headers).toEqual({ authorization: "Bearer tok-1", "content-type": "application/json" });
    expect(t.mint).toHaveBeenCalledTimes(1);
  });

  test("each of private, team, members, accounts and a folder sends the matching body", async () => {
    const cases: { body: ObjectVisibilityBody; sentBody: object }[] = [
      { body: { path: "a.md", visibility: "private" }, sentBody: { path: "a.md", visibility: "private" } },
      { body: { path: "a.md", visibility: "team" }, sentBody: { path: "a.md", visibility: "team" } },
      { body: { path: "a.md", visibility: "private", members: true }, sentBody: { path: "a.md", visibility: "private", members: true } },
      { body: { path: "a.md", visibility: "team", accounts: true }, sentBody: { path: "a.md", visibility: "team", accounts: true } },
      { body: { path: "plans", kind: "folder", visibility: "team" }, sentBody: { path: "plans", kind: "folder", visibility: "team" } },
    ];
    for (const { body, sentBody } of cases) {
      replies = [{ status: 200, body: { ...ANSWER, path: "a.md" } }];
      await objectNoteVisibility(target(), body);
      expect(JSON.parse(sent[sent.length - 1]!.init.body!)).toEqual(sentBody);
    }
    expect(sent).toHaveLength(5);
  });

  test("a change nobody took did not go through: no network, a timeout, a 5xx, or a 200 that says nothing", async () => {
    const failures: { reply: Reply; over?: Partial<ObjectMoveTarget> }[] = [
      { reply: "network" },
      { reply: "hang", over: { timeoutMs: 10 } },
      { reply: { status: 503, body: { error: "unavailable" } } },
      { reply: { status: 500, body: {} } },
      { reply: { status: 200, body: { kind: "moved" } } },
    ];
    for (const { reply, over } of failures) {
      replies = [reply];
      expect((await refusalOf(objectNoteVisibility(target(over), BODY))).data.code).toBe("UNKNOWN");
    }
  });

  test("403 forbidden is a refusal", async () => {
    replies = [{ status: 403, body: { error: "forbidden" } }];
    const error = await refusalOf(objectNoteVisibility(target(), BODY));
    expect(error.data.code).toBe("FORBIDDEN");
    expect(error.data.message).toBe("You cannot change that here.");
    expect(sent).toHaveLength(1);
  });

  test("400 path_invalid is a refusal with the action's own message", async () => {
    replies = [{ status: 400, body: { error: "path_invalid" } }];
    const error = await refusalOf(objectNoteVisibility(target(), { path: "1-projects/a", visibility: "team" }));
    expect(error.data.code).toBe("PATH_INVALID");
    expect(error.data.message).toBe("Only markdown notes can have their own visibility. Set the folder's default instead.");
  });

  test("400 invalid is a refusal: that visibility cannot be set here", async () => {
    replies = [{ status: 400, body: { error: "invalid" } }];
    const error = await refusalOf(objectNoteVisibility(target(), { path: "1-projects/a.md", visibility: "private", members: true }));
    expect(error.data.code).toBe("INVALID");
    expect(error.data.message).toBe("That visibility cannot be set here.");
  });

  test("404 not_found says the file is gone", async () => {
    replies = [{ status: 404, body: { error: "not_found" } }];
    expect((await refusalOf(objectNoteVisibility(target(), BODY))).data).toEqual({ code: "NOT_FOUND", message: "That file does not exist." });
  });

  test("a 401 re-mints with the rejected token and retries once", async () => {
    replies = [{ status: 401, body: { error: "invalid_token" } }, { status: 200, body: ANSWER }];
    const t = target({ mint: jest.fn(async (rejected?: string) => (rejected === undefined ? "tok-1" : "tok-2")) });
    await expect(objectNoteVisibility(t, BODY)).resolves.toEqual(ANSWER);
    expect(t.mint).toHaveBeenNthCalledWith(2, "tok-1");
    expect(sent[1]!.init.headers).toMatchObject({ authorization: "Bearer tok-2" });
  });

  test("no gateway origin, or a mint that fails, did not go through and sends nothing", async () => {
    const mint = jest.fn(async () => { throw new Error("Not authenticated"); });
    for (const over of [{ origin: null }, { mint }]) {
      expect((await refusalOf(objectNoteVisibility(target(over), BODY))).data.code).toBe("UNKNOWN");
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe("a share list through the gateway", () => {
  const LIST = { path: "plans", kind: "folder" as const, base: "private" as const, grantees: [{ email: "ada@example.test", role: "view" as const }], expectedRow: "r1:00000000000000aa" };

  test("the whole list is sent, and landing answers null", async () => {
    replies = [{ status: 200, body: { kind: "sharing", path: "plans", version: 9 } }];
    await expect(objectShareList(target(), LIST)).resolves.toBeNull();
    expect(sent[0]!.url).toBe(VISIBILITY_URL);
    expect(JSON.parse(sent[0]!.init.body!)).toEqual(LIST);
  });

  test("a refusal answers its code, and a request nobody answered is unknown", async () => {
    const cases: { reply: Reply; code: string }[] = [
      { reply: { status: 422, body: { error: "grantee_not_found" } }, code: "GRANTEE_NOT_FOUND" },
      { reply: { status: 409, body: { error: "conflict" } }, code: "CONFLICT" },
      { reply: { status: 503, body: { error: "unavailable" } }, code: "UNAVAILABLE" },
      { reply: { status: 502, body: null }, code: "UNKNOWN" },
      { reply: "network", code: "UNKNOWN" },
    ];
    for (const { reply, code } of cases) {
      replies = [reply];
      await expect(objectShareList(target(), LIST)).resolves.toBe(code);
    }
  });
});
