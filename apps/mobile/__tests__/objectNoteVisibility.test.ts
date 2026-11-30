import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { ConvexError } from "convex/values";

import {
  NOTE_VISIBILITY_FLAG,
  objectNoteVisibility,
  visibilityThroughObject,
  type ObjectVisibility,
  type ObjectVisibilityBody,
} from "../features/console/files/objectNoteVisibility";
import type { ObjectMoveTarget } from "../features/console/files/objectFileOps";
import { setObjectServes } from "../features/console/files/fileBrowser/objectServes";

/**
 * A note's visibility sent straight to the gateway when the workspace's object serves its tree
 * (`features/console/files/objectNoteVisibility.ts`), and the flag that turns that on.
 *
 * What the module answers, and what the caller does with it:
 *  - 200 with the visibility shape: the result, and the Convex action is not called;
 *  - `null` (fall back to the Convex action): the flag is off, the object does not serve the workspace,
 *    the origin is unknown, a mint failed, the network failed or timed out, a 5xx, a 409 not_object;
 *  - a thrown `ConvexError` with the action's own code: a refusal, which must not fall back.
 *
 * Sabotage: make `visibilityThroughObject` call the object when the flag is off, or make a 403 fall back to
 * the action, and the matching cases below fail.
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
  setObjectServes(WS, true);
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
  setObjectServes(WS, false);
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

describe("the flag", () => {
  test("the flag is registered, so the app can read it and a Convex check finds it", () => {
    expect(NOTE_VISIBILITY_FLAG).toBe("notes.app-visibility-in-objects");
  });
});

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

  test("each of private, team, members and accounts sends the matching body", async () => {
    const cases: { body: ObjectVisibilityBody; sentBody: object }[] = [
      { body: { path: "a.md", visibility: "private" }, sentBody: { path: "a.md", visibility: "private" } },
      { body: { path: "a.md", visibility: "team" }, sentBody: { path: "a.md", visibility: "team" } },
      { body: { path: "a.md", visibility: "private", members: true }, sentBody: { path: "a.md", visibility: "private", members: true } },
      { body: { path: "a.md", visibility: "team", accounts: true }, sentBody: { path: "a.md", visibility: "team", accounts: true } },
    ];
    for (const { body, sentBody } of cases) {
      replies = [{ status: 200, body: { ...ANSWER, path: "a.md" } }];
      await objectNoteVisibility(target(), body);
      expect(JSON.parse(sent[sent.length - 1]!.init.body!)).toEqual(sentBody);
    }
    expect(sent).toHaveLength(4);
  });

  test("a 200 whose body does not say what was set is an unknown failure, and no fallback", async () => {
    replies = [{ status: 200, body: { kind: "moved" } }];
    const error = await refusalOf(objectNoteVisibility(target(), BODY));
    expect(error.data.code).toBe("UNKNOWN");
  });

  test("409 not_object falls back: null, not a refusal", async () => {
    replies = [{ status: 409, body: { error: "not_object" } }];
    await expect(objectNoteVisibility(target(), BODY)).resolves.toBeNull();
  });

  test("the object's not-decided answers fall back: DEFER-like 409s and 5xx", async () => {
    replies = [{ status: 503, body: { error: "unavailable" } }];
    await expect(objectNoteVisibility(target(), BODY)).resolves.toBeNull();
    replies = [{ status: 500, body: {} }];
    await expect(objectNoteVisibility(target(), BODY)).resolves.toBeNull();
  });

  test("a network failure falls back", async () => {
    replies = ["network"];
    await expect(objectNoteVisibility(target(), BODY)).resolves.toBeNull();
  });

  test("a request that hangs is cut off after the deadline and falls back", async () => {
    replies = ["hang"];
    await expect(objectNoteVisibility(target({ timeoutMs: 10 }), BODY)).resolves.toBeNull();
    expect(sent[0]!.init.signal?.aborted).toBe(true);
  });

  test("403 forbidden is a refusal, not a fallback", async () => {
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

  test("a 401 re-mints with the rejected token and retries once", async () => {
    replies = [{ status: 401, body: { error: "invalid_token" } }, { status: 200, body: ANSWER }];
    const t = target({ mint: jest.fn(async (rejected?: string) => (rejected === undefined ? "tok-1" : "tok-2")) });
    await expect(objectNoteVisibility(t, BODY)).resolves.toEqual(ANSWER);
    expect(t.mint).toHaveBeenNthCalledWith(2, "tok-1");
    expect(sent[1]!.init.headers).toMatchObject({ authorization: "Bearer tok-2" });
  });

  test("a workspace the object does not serve never calls fetch or mints", async () => {
    setObjectServes(WS, false);
    const t = target();
    await expect(objectNoteVisibility(t, BODY)).resolves.toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(t.mint).not.toHaveBeenCalled();
  });

  test("a workspace with no gateway origin never calls fetch", async () => {
    await expect(objectNoteVisibility(target({ origin: null }), BODY)).resolves.toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("a mint that fails falls back without a request", async () => {
    const t = target({ mint: jest.fn(async () => { throw new Error("Not authenticated"); }) });
    await expect(objectNoteVisibility(t, BODY)).resolves.toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe("the flag decides whether the object is tried", () => {
  function deps(flagOn: boolean) {
    const object = jest.fn<(workspaceId: string, body: ObjectVisibilityBody) => Promise<ObjectVisibility | null>>(async () => ANSWER);
    const action = jest.fn<(args: { workspaceId: string; path: string; visibility: "private" | "team"; members?: boolean; accounts?: boolean }) => Promise<unknown>>(
      async () => ({ kind: "visibility", path: "1-projects/a.md", visibility: "team", inherited: "team", exception: false }),
    );
    return { object, action, run: visibilityThroughObject({ flagOn, object, action }) };
  }

  test("flag off: only the action is called, with the same args", async () => {
    const { object, action, run } = deps(false);
    const args = { workspaceId: WS, path: "1-projects/a.md", visibility: "team" as const };
    await run(args);
    expect(object).not.toHaveBeenCalled();
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith(args);
  });

  test("flag on and the object answers: the object's result, the action is not called", async () => {
    const { object, action, run } = deps(true);
    await expect(run({ workspaceId: WS, path: "1-projects/a.md", visibility: "private" })).resolves.toEqual(ANSWER);
    expect(action).not.toHaveBeenCalled();
    expect(object).toHaveBeenCalledWith(WS, { path: "1-projects/a.md", visibility: "private" });
  });

  test("flag on and the object says not_object (null): the action is called, with the same args", async () => {
    const { object, action, run } = deps(true);
    object.mockImplementationOnce(async () => null);
    const args = { workspaceId: WS, path: "1-projects/a.md", visibility: "private" as const, members: true };
    await run(args);
    expect(action).toHaveBeenCalledWith(args);
  });

  test("the body the object receives has no workspaceId: that picks the target and is never sent", async () => {
    const { object, run } = deps(true);
    await run({ workspaceId: WS, path: "1-projects/a.md", visibility: "team", accounts: true });
    const [, body] = object.mock.calls[0]!;
    expect(body).toEqual({ path: "1-projects/a.md", visibility: "team", accounts: true });
    expect(body).not.toHaveProperty("workspaceId");
  });

  test("a refusal from the object is thrown and the action is not called", async () => {
    const { object, action, run } = deps(true);
    object.mockImplementationOnce(async () => {
      throw new ConvexError({ code: "FORBIDDEN", message: "You cannot change that here." });
    });
    await expect(run({ workspaceId: WS, path: "1-projects/a.md", visibility: "team" })).rejects.toBeInstanceOf(ConvexError);
    expect(action).not.toHaveBeenCalled();
  });
});
