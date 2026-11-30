import { describe, expect, test } from "@jest/globals";
import { TRASH_LIST_FLAG, trashListThroughGateway, type TrashListTarget } from "../features/console/trash/gatewayTrashList";

/**
 * The Trash page's list through the gateway's `POST /files/trash-list` (`features/console/trash/gatewayTrashList.ts`),
 * behind the `files.app-trash-list-in-objects` flag. A list the object answers is shown; only "this is not the
 * object's to answer" (`409 not_object`, no origin, no fetch, a failed mint, a network failure or a timeout, a 401 a
 * re-mint did not cure) falls back to Convex; every other answer is a refusal and shows no list.
 *
 * Guards: a 403 must be a refusal, a 401 must be re-minted once, and a 200 whose fields do not read by name must be
 * refused rather than shown.
 */

const ORIGIN = "https://mcp.context.lc";
const URL_BARE = `${ORIGIN}/files/trash-list`;
const URL_ANA = `${ORIGIN}/@ana/files/trash-list`;

const ITEM = {
  trash: ".context/trash/stamp/1-projects/plan.md",
  path: "1-projects/plan.md",
  kind: "file",
  at: 1_700_000_000_000,
  eraseAt: 1_700_000_000_000 + 30 * 86_400_000,
  byYou: true,
  byName: null,
  notes: 1,
};
const LISTING = { kind: "trashList", items: [ITEM], more: false, keepDays: 30 };

type Reply = { status: number; body: unknown } | "network" | "hang";

function fakeFetch(replies: Reply[], sent: { url: string; init: RequestInit }[] = []) {
  return (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    const next = replies.shift();
    if (next === undefined || next === "network") throw new TypeError("Network request failed");
    if (next === "hang") {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }
    return { status: next.status, json: async () => next.body } as Response;
  }) as unknown as typeof fetch;
}

function target(overrides: Partial<TrashListTarget> = {}): TrashListTarget {
  return {
    origin: ORIGIN,
    slug: null,
    mint: async (rejected?: string) => (rejected === undefined ? "t1" : "t2"),
    ...overrides,
  };
}

describe("the flag", () => {
  test("is named as the flag the page checks", () => {
    expect(TRASH_LIST_FLAG).toBe("files.app-trash-list-in-objects");
  });
});

describe("a 200 the object answers", () => {
  test("is listed, with its fields read by name", async () => {
    const answer = await trashListThroughGateway(target(), fakeFetch([{ status: 200, body: { ...LISTING, extra: "x" } }]));
    expect(answer).toEqual({ kind: "listed", listing: { items: [ITEM], more: false, keepDays: 30 } });
  });

  test("the request is a POST with the bearer grant and an empty JSON body", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    await trashListThroughGateway(target(), fakeFetch([{ status: 200, body: LISTING }], sent));
    expect(sent[0]!.url).toBe(URL_BARE);
    expect(sent[0]!.init.method).toBe("POST");
    expect((sent[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer t1");
    expect(sent[0]!.init.body).toBe("{}");
  });

  test("a malformed 200 is a refusal, never a fallback", async () => {
    const malformed = [
      { ...LISTING, kind: "something" },
      { ...LISTING, items: [{ ...ITEM, kind: "note" }] },
      { ...LISTING, items: [{ ...ITEM, byName: 3 }] },
      { ...LISTING, items: [{ ...ITEM, notes: undefined }] },
      { ...LISTING, more: "no" },
      { ...LISTING, keepDays: "30" },
      { ...LISTING, items: "none" },
      null,
    ];
    for (const body of malformed) {
      expect(await trashListThroughGateway(target(), fakeFetch([{ status: 200, body }]))).toEqual({ kind: "refused" });
    }
  });
});

describe("409 not_object falls back to Convex", () => {
  test("the object does not serve this workspace", async () => {
    expect(await trashListThroughGateway(target(), fakeFetch([{ status: 409, body: { error: "not_object" } }]))).toEqual({ kind: "fallback" });
  });

  test("any other 409 is a refusal", async () => {
    expect(await trashListThroughGateway(target(), fakeFetch([{ status: 409, body: { error: "changed" } }]))).toEqual({ kind: "refused" });
  });
});

describe("falls back to Convex when the gateway cannot be asked", () => {
  test("no origin: nothing is sent", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    expect(await trashListThroughGateway(target({ origin: null }), fakeFetch([], sent))).toEqual({ kind: "fallback" });
    expect(sent).toHaveLength(0);
  });

  test("no fetch: nothing is sent", async () => {
    expect(await trashListThroughGateway(target(), null as never)).toEqual({ kind: "fallback" });
  });

  test("the first mint fails: nothing is sent", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const answer = await trashListThroughGateway(
      target({
        mint: async () => {
          throw new Error("no grant");
        },
      }),
      fakeFetch([], sent),
    );
    expect(answer).toEqual({ kind: "fallback" });
    expect(sent).toHaveLength(0);
  });

  test("a network failure falls back", async () => {
    expect(await trashListThroughGateway(target(), fakeFetch(["network"]))).toEqual({ kind: "fallback" });
  });

  test("a timeout falls back", async () => {
    expect(await trashListThroughGateway(target({ timeoutMs: 5 }), fakeFetch(["hang"]))).toEqual({ kind: "fallback" });
  });
});

describe("401 is re-minted once", () => {
  test("401 then 200: the list is shown and the grant was minted again with the rejected token", async () => {
    const minted: (string | undefined)[] = [];
    const sent: { url: string; init: RequestInit }[] = [];
    const answer = await trashListThroughGateway(
      target({
        mint: async (rejected?: string) => {
          minted.push(rejected);
          return rejected === undefined ? "t1" : "t2";
        },
      }),
      fakeFetch([{ status: 401, body: {} }, { status: 200, body: LISTING }], sent),
    );
    expect(answer).toMatchObject({ kind: "listed" });
    expect(minted).toEqual([undefined, "t1"]);
    expect((sent[1]!.init.headers as Record<string, string>).authorization).toBe("Bearer t2");
  });

  test("401 twice falls back, and never loops", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const answer = await trashListThroughGateway(target(), fakeFetch([{ status: 401, body: {} }, { status: 401, body: {} }, { status: 200, body: LISTING }], sent));
    expect(answer).toEqual({ kind: "fallback" });
    expect(sent).toHaveLength(2);
  });

  test("a re-mint that fails falls back", async () => {
    const answer = await trashListThroughGateway(
      target({
        mint: async (rejected?: string) => {
          if (rejected !== undefined) throw new Error("no grant");
          return "t1";
        },
      }),
      fakeFetch([{ status: 401, body: {} }]),
    );
    expect(answer).toEqual({ kind: "fallback" });
  });
});

describe("every other status is a refusal, and shows no list", () => {
  test.each([400, 403, 404, 405, 500, 503])("%i is refused", async (status) => {
    expect(await trashListThroughGateway(target(), fakeFetch([{ status, body: { error: "mirror_pending" } }]))).toEqual({ kind: "refused" });
  });
});

describe("the address", () => {
  test("a known slug addresses the workspace: /@slug/files/trash-list", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    await trashListThroughGateway(target({ slug: "ana" }), fakeFetch([{ status: 200, body: LISTING }], sent));
    expect(sent[0]!.url).toBe(URL_ANA);
  });

  test("a slug that is not a slug is not used", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    await trashListThroughGateway(target({ slug: "Ana/../x" }), fakeFetch([{ status: 200, body: LISTING }], sent));
    expect(sent[0]!.url).toBe(URL_BARE);
  });
});
