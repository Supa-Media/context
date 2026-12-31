import { describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { GrantTimeoutError } from "../features/agent/consoleGrantCache";
import { noteWriteUrl, readWritten, writeNoteThroughGateway } from "../features/console/files/gatewayNoteWrite";
import { gatewayFirstWriter, SAVE_ROUTE_TTL_MS, saveRouteReader } from "../features/console/files/useWriteNote";
import { writeNoteProperty } from "../features/console/files/listBlock/writeProperty";
import { queuedWriteSender } from "../features/console/files/queuedWrite";
import type { PendingWrite } from "../features/offline/outbox";

/**
 * The app saving a whole note through the gateway (`gatewayNoteWrite.ts`, decided by the owner, 2026-11-24): the
 * control plane is asked only when the gateway hands the save back, a conflict is the control plane's `CONFLICT` so
 * the offline outbox parks it as before, and a save that went out and did not come back is never sent a second way.
 *
 * Sabotage, confirmed (applied, run, named case failing, reverted):
 *  1. Treating a failed fetch as `null` → "a save that went out and did not come back…" fails (the control plane saves
 *     it a second time).
 *  2. Dropping the slug requirement from `noteWriteUrl` → "a workspace with no slug known…" fails.
 *  3. Answering a conflict as `null` → "a conflict is the control plane's…" fails (the outbox would write past it).
 */

const URL_ = "https://gateway.test/@alice/files/write";
const WRITTEN = { kind: "written", path: "areas/plan.md", etag: "c2.doc.rev2", bytes: 7, conflictCheck: "conditional", forms: { created: [], occupied: [] } };

function fakeFetch(answers: { status: number; body: unknown }[], sent: { url: string; init: RequestInit }[] = []) {
  return (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    const next = answers.shift();
    if (next === undefined) throw new TypeError("offline");
    return { status: next.status, json: async () => next.body } as Response;
  }) as unknown as typeof fetch;
}

const token = async (refresh: false | { rejected: string }) => (refresh === false ? "t1" : "t2");
const save = (fetchImpl: typeof fetch, fields: { expectedEtag?: string } = { expectedEtag: "c2.doc.rev1" }) =>
  writeNoteThroughGateway({ url: URL_, token, workspaceId: "ws1", path: "areas/plan.md", text: "# Plan\n", fetchImpl, ...fields });

describe("the address", () => {
  test("is the gateway's, always named by the workspace's slug", () => {
    expect(noteWriteUrl("https://mcp.example.test/mcp", "alice")).toBe("https://mcp.example.test/@alice/files/write");
  });

  test("a workspace with no slug known is not sent to the gateway at all", () => {
    expect(noteWriteUrl("https://mcp.example.test/mcp", null)).toBeNull();
    expect(noteWriteUrl("https://mcp.example.test/mcp", "../other")).toBeNull();
    expect(noteWriteUrl("not a url", "alice")).toBeNull();
  });
});

describe("one save", () => {
  test("sends the workspace, the path, the text and the version it was typed against, and nothing else", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    expect(await save(fakeFetch([{ status: 200, body: WRITTEN }], sent))).toEqual(WRITTEN);
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ workspaceId: "ws1", path: "areas/plan.md", text: "# Plan\n", expectedEtag: "c2.doc.rev1" });
    expect((sent[0].init.headers as Record<string, string>).authorization).toBe("Bearer t1");
  });

  test("a create sends no version, never an invented one", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    await save(fakeFetch([{ status: 200, body: WRITTEN }], sent), {});
    expect("expectedEtag" in JSON.parse(String(sent[0].init.body))).toBe(false);
  });

  test("a conflict is the control plane's, with its words and the note's current version", async () => {
    const answer = save(fakeFetch([{ status: 409, body: { error: "conflict", code: "CONFLICT", message: "That file changed somewhere else while you were editing it.", currentEtag: "raw-9" } }]));
    await expect(answer).rejects.toBeInstanceOf(ConvexError);
    await expect(save(fakeFetch([{ status: 409, body: { error: "conflict", code: "CONFLICT", message: "m", currentEtag: "raw-9" } }]))).rejects.toMatchObject({
      data: { code: "CONFLICT", message: "m", currentEtag: "raw-9" },
    });
  });

  test("a save the gateway hands back is the control plane's to make", async () => {
    expect(await save(fakeFetch([{ status: 409, body: { error: "not_object" } }]))).toBeNull();
  });

  test("a refusal that is not the hand-back is final, never the control plane's", async () => {
    await expect(save(fakeFetch([{ status: 409, body: { error: "wrong_workspace" } }]))).rejects.toMatchObject({
      data: { code: "FORBIDDEN", message: "That save was addressed to a different workspace." },
    });
    await expect(save(fakeFetch([{ status: 403, body: { error: "forbidden", code: "SEAT_READ_ONLY", message: "Only that person may change their seat." } }]))).rejects.toMatchObject({
      data: { code: "SEAT_READ_ONLY", message: "Only that person may change their seat." },
    });
    await expect(save(fakeFetch([{ status: 403, body: { error: "forbidden", code: "OWNER_ONLY", message: "Only a workspace owner can change the bots' daily total." } }]))).rejects.toMatchObject({
      data: { code: "OWNER_ONLY", message: "Only a workspace owner can change the bots' daily total." },
    });
    await expect(save(fakeFetch([{ status: 400, body: { error: "invalid_path" } }]))).rejects.toMatchObject({
      data: { code: "PATH_INVALID", message: "That path is not allowed." },
    });
    await expect(save(fakeFetch([{ status: 400, body: { error: "invalid_request" } }]))).rejects.toMatchObject({
      data: { code: "INVALID", message: "That save could not be sent." },
    });
    await expect(save(fakeFetch([{ status: 413, body: {} }]))).rejects.toMatchObject({
      data: { code: "CONTENT_TOO_LARGE", message: "That note is too large to save." },
    });
    // A route mid-deploy is a transient failure: queued/retried, never a second door.
    await expect(save(fakeFetch([{ status: 404, body: { error: "not_found" } }]))).rejects.toBeInstanceOf(TypeError);
    await expect(save(fakeFetch([{ status: 405, body: { error: "method_not_allowed" } }]))).rejects.toBeInstanceOf(TypeError);
  });

  test("a gateway 401 answered twice is a failed save, never the control plane's", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const answer = save(fakeFetch([{ status: 401, body: {} }, { status: 401, body: {} }], sent));
    await expect(answer).rejects.toMatchObject({ data: { code: "NOT_AUTHENTICATED" } });
    expect(sent).toHaveLength(2);
  });

  test("a grant that cannot be minted is a failed save, never the control plane's", async () => {
    const refused = new ConvexError({ code: "WORKSPACE_NOT_FOUND", message: "You are not a member of that context." });
    const refusedSave = writeNoteThroughGateway({
      url: URL_, workspaceId: "ws1", path: "areas/plan.md", text: "# Plan\n", fetchImpl: fakeFetch([]),
      token: async () => { throw refused; },
    });
    await expect(refusedSave).rejects.toMatchObject({ data: { code: "WORKSPACE_NOT_FOUND" } });
    const limited = Object.assign(new Error("Too many console grants"), { data: { code: "RATE_LIMITED", retryAfterMs: 1000 } });
    const limitedSave = writeNoteThroughGateway({
      url: URL_, workspaceId: "ws1", path: "areas/plan.md", text: "# Plan\n", fetchImpl: fakeFetch([]),
      token: async () => { throw limited; },
    });
    await expect(limitedSave).rejects.toMatchObject({ data: { code: "RATE_LIMITED" } });
    const limitedSend = queuedWriteSender((async () => {
      await writeNoteThroughGateway({
        url: URL_, workspaceId: "ws1", path: "areas/plan.md", text: "# Plan\n", fetchImpl: fakeFetch([]),
        token: async () => { throw limited; },
      });
    }) as never);
    const limitedOutcome = await limitedSend("ws1", { path: "areas/plan.md", text: "# Plan\n", baseEtag: "c2.doc.rev1" } as PendingWrite);
    expect(limitedOutcome.kind).toBe("failed");
    const timedOut = writeNoteThroughGateway({
      url: URL_, workspaceId: "ws1", path: "areas/plan.md", text: "# Plan\n", fetchImpl: fakeFetch([]),
      token: async () => { throw new GrantTimeoutError(); },
    });
    await expect(timedOut).rejects.toBeInstanceOf(TypeError);
  });

  test("a rotated grant is minted again once, and the save sent again once", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    expect(await save(fakeFetch([{ status: 401, body: {} }, { status: 200, body: WRITTEN }], sent))).toEqual(WRITTEN);
    expect(sent.map((one) => (one.init.headers as Record<string, string>).authorization)).toEqual(["Bearer t1", "Bearer t2"]);
  });

  test("a save that went out and did not come back answered is a failure, never handed to the control plane", async () => {
    await expect(save(fakeFetch([]))).rejects.toBeInstanceOf(TypeError);
    await expect(save(fakeFetch([{ status: 503, body: { error: "unavailable" } }]))).rejects.toBeInstanceOf(TypeError);
    await expect(save(fakeFetch([{ status: 200, body: { kind: "written" } }]))).rejects.toBeInstanceOf(TypeError);
  });

  test("a busy workspace gives the cell a retry instruction without resending the save", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const fetchImpl = fakeFetch([{ status: 429, body: { code: "WRITE_BUDGET_EXCEEDED", error: "write_budget_exceeded" } }], sent);
    const note = { text: "# Plan", etag: "c2.doc.rev1", noteId: "row-a" };
    const error = await writeNoteProperty({
      read: async () => note,
      write: (path, text, expectedEtag, onlyCurrent, expectedNoteId) => writeNoteThroughGateway({
        url: URL_, token, workspaceId: "ws1", path, text, expectedEtag, onlyCurrent, expectedNoteId, fetchImpl,
      }),
    }, "areas/plan.md", "status", "done", { noteId: note.noteId, displayedEtag: note.etag }, {});
    expect(error).toMatch(/try again in a minute/i);
    expect(sent).toHaveLength(1);
    await expect(save(fakeFetch([{ status: 429, body: {} }]))).rejects.toBeInstanceOf(TypeError);
  });

  test("an unsafe save keeps the control plane's code", async () => {
    await expect(save(fakeFetch([{ status: 503, body: { error: "unsafe", code: "STORAGE_UNSAFE", message: "This note cannot be saved safely for collaborative editing." } }]))).rejects.toMatchObject({
      data: { code: "STORAGE_UNSAFE" },
    });
  });

  test("a note with a too-large inline mock is refused in its words, not as a network error, and is not resent", async () => {
    const message = "refused: an inline mock over 50 KB cannot be saved; move it to a file.";
    const tooLarge = () => save(fakeFetch([{ status: 422, body: { error: "invalid_request", code: "MOCK_TOO_LARGE", message } }]));
    await expect(tooLarge()).rejects.toBeInstanceOf(ConvexError);
    await expect(tooLarge()).rejects.toMatchObject({ data: { code: "MOCK_TOO_LARGE", message } });
    // The outbox does not retry a refusal it does not know as transient: it is parked as rejected, sent no second time.
    const send = queuedWriteSender((async () => tooLarge()) as never);
    expect(await send("ws1", { path: "areas/plan.md", text: "# Plan\n", baseEtag: "c2.doc.rev1" } as PendingWrite)).toEqual({
      kind: "rejected",
      code: "MOCK_TOO_LARGE",
      message,
    });
  });

  test("a read-only memo's refusal is said as it is, never handed to the control plane (Dev, 2026-11-30)", async () => {
    const message = "refused: this mail is read-only (a memo), so only @wren and billy can post here.";
    await expect(save(fakeFetch([{ status: 403, body: { error: "forbidden", code: "MAIL_READ_ONLY", message } }]))).rejects.toMatchObject({
      data: { code: "MAIL_READ_ONLY", message },
    });
    // Any other unnamed 403 (a member's save, or a stale read-only grant) refreshes the grant once and retries; if
    // still refused it is retryable, never the control plane's stale copy (SUPA-93, 2026-12-31).
    await expect(save(fakeFetch([{ status: 403, body: { error: "forbidden" } }, { status: 403, body: { error: "forbidden" } }]))).rejects.toMatchObject({
      data: { code: "NOT_AUTHENTICATED" },
    });
  });

  test("a position record's refusal is said as it is, never handed to the control plane (SUPA-235)", async () => {
    const message = "permission denied: this connection does not act for that position in the org chart.";
    const refused = () => save(fakeFetch([{ status: 403, body: { error: "forbidden", code: "POSITION_READ_ONLY", message } }]));
    await expect(refused()).rejects.toMatchObject({ data: { code: "POSITION_READ_ONLY", message } });
    const send = queuedWriteSender((async () => refused()) as never);
    expect(await send("ws1", { path: "organization/positions/lead/lessons/x.md", text: "# x\n", baseEtag: "c2.doc.rev1" } as PendingWrite)).toEqual({
      kind: "rejected",
      code: "POSITION_READ_ONLY",
      message,
    });
  });

  test("another person's delegate seat is refused in its words, never handed to the control plane (SUPA-194)", async () => {
    const message = "refused: delegate on areas/people/bob.md says who @bob's executive assistant and missed-asks bot are, and only @bob may change it. Leave that line as it is, then try again. Nothing was written.";
    const refused = () => save(fakeFetch([{ status: 403, body: { error: "forbidden", code: "SEAT_READ_ONLY", message } }]));
    await expect(refused()).rejects.toMatchObject({ data: { code: "SEAT_READ_ONLY", message } });
    const send = queuedWriteSender((async () => refused()) as never);
    expect(await send("ws1", { path: "areas/people/bob.md", text: "# Bob\n", baseEtag: "c2.doc.rev1" } as PendingWrite)).toEqual({
      kind: "rejected",
      code: "SEAT_READ_ONLY",
      message,
    });
  });

  test("message-less memo and position refusals are refused on the code alone too", async () => {
    const memo = "refused: this mail is read-only (a memo), and only its area's owner or delegate can post here.";
    const position = "refused: you may not change this position's records. Nothing was written.";
    await expect(save(fakeFetch([{ status: 403, body: { error: "forbidden", code: "MAIL_READ_ONLY" } }]))).rejects.toMatchObject({
      data: { code: "MAIL_READ_ONLY", message: memo },
    });
    await expect(save(fakeFetch([{ status: 403, body: { error: "forbidden", code: "POSITION_READ_ONLY" } }]))).rejects.toMatchObject({
      data: { code: "POSITION_READ_ONLY", message: position },
    });
  });

  test("a delegate-seat refusal with no message is still refused in its code, never handed to the control plane", async () => {
    const refused = () => save(fakeFetch([{ status: 403, body: { error: "forbidden", code: "SEAT_READ_ONLY" } }]));
    await expect(refused()).rejects.toMatchObject({ data: { code: "SEAT_READ_ONLY", message: expect.stringMatching(/only a person may change their own delegate seat/) } });
    const { write, convex } = (() => {
      const calls: unknown[] = [];
      const action = (async (args: unknown) => {
        calls.push(args);
        return WRITTEN;
      }) as never;
      const write = gatewayFirstWriter({ action, route: async () => ({ slug: "alice" }), token: async () => "t1", endpoint: "https://gateway.test/mcp", fetchImpl: fakeFetch([{ status: 403, body: { error: "forbidden", code: "SEAT_READ_ONLY" } }]) });
      return { write, convex: { length: calls.length, calls } };
    })();
    await expect(write({ workspaceId: "ws1", path: "areas/people/bob.md", text: "# Plan\n", expectedEtag: "c2.doc.rev1" } as never)).rejects.toMatchObject({ data: { code: "SEAT_READ_ONLY" } });
    expect(convex.calls).toEqual([]);
  });

  test("a list cell shows the seat refusal's own sentence", async () => {
    const message = "refused: delegate on areas/people/bob.md says who @bob's executive assistant and missed-asks bot are, and only @bob may change it. Leave that line as it is, then try again. Nothing was written.";
    const note = { text: "---\ndelegate: Rex\n---\n# Bob", etag: "c2.doc.rev1", noteId: "row-b" };
    const error = await writeNoteProperty({
      read: async () => note,
      write: (path, text, expectedEtag, onlyCurrent, expectedNoteId) => writeNoteThroughGateway({
        url: URL_, token, workspaceId: "ws1", path, text, expectedEtag, onlyCurrent, expectedNoteId,
        fetchImpl: fakeFetch([{ status: 403, body: { error: "forbidden", code: "SEAT_READ_ONLY", message } }]),
      }),
    }, "areas/people/bob.md", "delegate", "Quill", { noteId: note.noteId, displayedEtag: note.etag }, { delegate: "Rex" } as never);
    expect(error).toBe(message);
  });

  test("a value an app's own CSV file can't hold is refused in its words, and is not resent", async () => {
    const message = "nothing was written: row 1, state: \"eaten\" isn't one of sown, grown.";
    const refused = () => save(fakeFetch([{ status: 422, body: { error: "invalid_request", code: "SHEET_VALUE", message } }]));
    const send = queuedWriteSender((async () => refused()) as never);
    expect(await send("ws1", { path: "areas/beds.csv", text: "id,state\na,eaten\n", baseEtag: "c2.doc.rev1" } as PendingWrite)).toEqual({
      kind: "rejected",
      code: "SHEET_VALUE",
      message,
    });
  });

  test("an answer this build cannot read is never taken as one", () => {
    expect(readWritten({ ...WRITTEN, etag: "" })).toBeNull();
    expect(readWritten({ ...WRITTEN, conflictCheck: "none" })).toBeNull();
  });
});

describe("the app's save, gateway first", () => {
  function writer(options: {
    slug?: string | null;
    answers: { status: number; body: unknown }[];
    route?: (workspaceId: string) => Promise<{ slug: string | null }>;
    token?: (workspaceId: string, refresh: false | { rejected: string }) => Promise<string>;
  }) {
    const convex: unknown[] = [];
    const sent: { url: string; init: RequestInit }[] = [];
    const write = gatewayFirstWriter({
      action: (async (args: unknown) => {
        convex.push(args);
        return { ...WRITTEN, etag: "from-convex" };
      }) as never,
      route: options.route ?? (async () => ({ slug: options.slug ?? null })),
      token: options.token ?? (async (_workspace, refresh) => token(refresh)),
      endpoint: "https://gateway.test/mcp",
      fetchImpl: fakeFetch(options.answers, sent),
    });
    return { write, convex, sent };
  }
  const args = { workspaceId: "ws1", path: "areas/plan.md", text: "# Plan\n", expectedEtag: "c2.doc.rev1" } as never;

  test("a cell requires the current version on both the gateway and the fallback", async () => {
    const { write, sent, convex } = writer({ slug: "alice", answers: [{ status: 409, body: { error: "not_object" } }] });
    const strict = { workspaceId: "ws1", path: "a.md", text: "ok", expectedEtag: "c2.doc.r1", onlyCurrent: true, expectedNoteId: "row-a" };
    await write(strict as never);
    expect(JSON.parse(String(sent[0].init.body))).toEqual(strict);
    expect(convex).toEqual([strict]);
  });

  test("the gateway saves it and the control plane is never asked", async () => {
    const { write, convex, sent } = writer({ slug: "alice", answers: [{ status: 200, body: WRITTEN }] });
    expect((await write(args)).etag).toBe(WRITTEN.etag);
    expect([convex.length, sent[0].url]).toEqual([0, URL_]);
  });

  test("a sheet is saved by the gateway too, and one it hands back goes to the control plane", async () => {
    const sheet = { workspaceId: "ws1", path: "areas/plan.csv", text: "name\n", expectedEtag: "e1" };
    const served = writer({ slug: "alice", answers: [{ status: 200, body: { ...WRITTEN, path: sheet.path } }] });
    await served.write(sheet as never);
    expect([served.convex.length, served.sent.length]).toEqual([0, 1]);
    const back = writer({ slug: "alice", answers: [{ status: 409, body: { error: "not_object" } }] });
    await back.write(sheet as never);
    expect([back.convex.length, back.sent.length]).toEqual([1, 1]);
  });

  test("a picture goes straight to the control plane, which is the only one that saves it", async () => {
    const { write, convex, sent } = writer({ slug: "alice", answers: [] });
    await write({ workspaceId: "ws1", path: "areas/plan.png", text: "x", expectedEtag: "e1" } as never);
    expect([convex.length, sent.length]).toEqual([1, 0]);
  });

  test("a workspace whose slug is not known yet is saved by the control plane", async () => {
    const { write, convex, sent } = writer({ slug: null, answers: [] });
    await write(args);
    expect([convex.length, sent.length]).toEqual([1, 0]);
  });

  test("handed back, the same save goes to the control plane, unchanged", async () => {
    const { write, convex } = writer({ slug: "alice", answers: [{ status: 409, body: { error: "not_object" } }] });
    await write(args);
    expect(convex).toEqual([args]);
  });

  test("a gateway refusal is never retried through the control plane, and the outbox parks it", async () => {
    const body = { error: "forbidden", code: "OWNER_ONLY", message: "Only a workspace owner can change the bots' daily total." };
    const { write, convex } = writer({ slug: "alice", answers: [{ status: 403, body }] });
    await expect(write(args)).rejects.toMatchObject({ data: { code: "OWNER_ONLY", message: body.message } });
    expect(convex).toEqual([]);
    const back = writer({ slug: "alice", answers: [{ status: 403, body }] });
    const send = queuedWriteSender(back.write as never);
    expect(await send("ws1", { path: "areas/plan.md", text: "# Plan\n", baseEtag: "c2.doc.rev1" } as PendingWrite)).toEqual({
      kind: "rejected",
      code: "OWNER_ONLY",
      message: body.message,
    });
    expect(back.convex).toEqual([]);
  });

  test("a member's 403 INSUFFICIENT_ROLE is refused in the app, never handed to the control plane", async () => {
    const message = 'This action requires the "editor" role or higher.';
    const body = { error: "forbidden", code: "INSUFFICIENT_ROLE", message };
    const { write, convex, sent } = writer({ slug: "alice", answers: [{ status: 403, body }] });
    await expect(write(args)).rejects.toMatchObject({ data: { code: "INSUFFICIENT_ROLE", message } });
    expect(convex).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(URL_);
    // The outbox parks the named refusal: it is neither retried nor sent through the control plane.
    const back = writer({ slug: "alice", answers: [{ status: 403, body }] });
    const send = queuedWriteSender(back.write as never);
    expect(await send("ws1", { path: "areas/plan.md", text: "# Plan\n", baseEtag: "c2.doc.rev1" } as PendingWrite)).toEqual({
      kind: "rejected",
      code: "INSUFFICIENT_ROLE",
      message,
    });
    expect(back.convex).toEqual([]);
  });

  test("a member's save the object cannot judge yet (503 unavailable) is retried from the outbox, never parked", async () => {
    // A narrowing mark still open, no access set, or unsettled parity: the gateway answers 503 unavailable, which the
    // app treats as a transient failure and retries, rather than the terminal INSUFFICIENT_ROLE it parks.
    const body = { error: "unavailable" };
    const { write, convex, sent } = writer({ slug: "alice", answers: [{ status: 503, body }] });
    await expect(write(args)).rejects.toBeInstanceOf(TypeError);
    expect(convex).toEqual([]);
    expect(sent).toHaveLength(1);
    const back = writer({ slug: "alice", answers: [{ status: 503, body }] });
    const send = queuedWriteSender(back.write as never);
    const outcome = await send("ws1", { path: "areas/plan.md", text: "# Plan\n", baseEtag: "c2.doc.rev1" } as PendingWrite);
    expect(outcome.kind).toBe("failed");
    expect(back.convex).toEqual([]);
  });

  test("a 403 insufficient_scope force-refreshes the read-only grant once and saves after promotion to editor", async () => {
    const refreshes: (false | { rejected: string })[] = [];
    let held = "read-only";
    const { write, convex } = writer({
      slug: "alice",
      answers: [
        { status: 403, body: { error: "insufficient_scope", error_description: "This connection does not hold the context:write scope." } },
        { status: 200, body: WRITTEN },
      ],
      token: async (_workspace, refresh) => {
        refreshes.push(refresh);
        if (refresh !== false) held = "editor";
        return held;
      },
    });
    expect(await write(args)).toEqual(WRITTEN);
    expect(convex).toEqual([]);
    expect(refreshes).toEqual([false, { rejected: "read-only" }]);
  });

  test("a bare 403 with no named code refreshes the grant once too, and retries the save", async () => {
    const refreshes: (false | { rejected: string })[] = [];
    const { write, convex } = writer({
      slug: "alice",
      answers: [
        { status: 403, body: { error: "forbidden" } },
        { status: 200, body: WRITTEN },
      ],
      token: async (_workspace, refresh) => {
        refreshes.push(refresh);
        return refresh === false ? "read-only" : "editor";
      },
    });
    expect(await write(args)).toEqual(WRITTEN);
    expect(convex).toEqual([]);
    expect(refreshes).toEqual([false, { rejected: "read-only" }]);
  });

  test("an insufficient_scope still refused after one fresh grant is retryable, never saved through the control plane", async () => {
    const answers = [
      { status: 403, body: { error: "insufficient_scope" } },
      { status: 403, body: { error: "insufficient_scope" } },
    ];
    const refreshes: unknown[] = [];
    const { write, convex } = writer({
      slug: "alice",
      answers,
      token: async (_workspace, refresh) => {
        refreshes.push(refresh);
        return refresh === false ? "read-only" : "still-read-only";
      },
    });
    await expect(write(args)).rejects.toMatchObject({ data: { code: "NOT_AUTHENTICATED" } });
    expect(refreshes).toHaveLength(2);
    expect(convex).toEqual([]);
    const back = writer({
      slug: "alice",
      answers: [
        { status: 403, body: { error: "insufficient_scope" } },
        { status: 403, body: { error: "insufficient_scope" } },
      ],
      token: async (_workspace, refresh) => (refresh === false ? "read-only" : "still-read-only"),
    });
    const send = queuedWriteSender(back.write as never);
    const outcome = await send("ws1", { path: "areas/plan.md", text: "# Plan\n", baseEtag: "c2.doc.rev1" } as PendingWrite);
    expect(outcome.kind).toBe("failed");
    expect(back.convex).toEqual([]);
  });

  test("a gateway mid-deploy is retried from the outbox, never saved through the control plane", async () => {
    const { write, convex } = writer({ slug: "alice", answers: [{ status: 404, body: { error: "not_found" } }] });
    await expect(write(args)).rejects.toBeInstanceOf(TypeError);
    expect(convex).toEqual([]);
    const back = writer({ slug: "alice", answers: [{ status: 404, body: { error: "not_found" } }] });
    const send = queuedWriteSender(back.write as never);
    const outcome = await send("ws1", { path: "areas/plan.md", text: "# Plan\n", baseEtag: "c2.doc.rev1" } as PendingWrite);
    expect(outcome.kind).toBe("failed");
    expect(back.convex).toEqual([]);
  });

  test("a slug read that fails and a grant that cannot be minted are failed saves, never the control plane's", async () => {
    const routeFailed = writer({
      answers: [],
      route: async () => { throw new Error("offline"); },
    });
    await expect(routeFailed.write(args)).rejects.toThrow("offline");
    expect(routeFailed.convex).toEqual([]);
    const grantFailed = writer({
      slug: "alice",
      answers: [],
      token: async () => { throw new ConvexError({ code: "WORKSPACE_NOT_FOUND", message: "Not a member." }); },
    });
    await expect(grantFailed.write(args)).rejects.toMatchObject({ data: { code: "WORKSPACE_NOT_FOUND" } });
    expect(grantFailed.convex).toEqual([]);
  });

  test("a delegate-seat refusal from the gateway is never sent on to the control plane", async () => {
    const message = "refused: delegate on areas/people/bob.md says who @bob's executive assistant and missed-asks bot are, and only @bob may change it. Nothing was written.";
    const { write, convex } = writer({ slug: "alice", answers: [{ status: 403, body: { error: "forbidden", code: "SEAT_READ_ONLY", message } }] });
    await expect(write({ workspaceId: "ws1", path: "areas/people/bob.md", text: "# Plan\n", expectedEtag: "c2.doc.rev1" } as never)).rejects.toMatchObject({ data: { code: "SEAT_READ_ONLY", message } });
    expect(convex).toEqual([]);
  });

  test("the offline outbox parks a gateway conflict exactly as a control plane one, with the version Keep mine sends against", async () => {
    const { write, convex } = writer({
      slug: "alice",
      answers: [{ status: 409, body: { error: "conflict", code: "CONFLICT", message: "That file changed somewhere else while you were editing it.", currentEtag: "raw-9" } }],
    });
    const send = queuedWriteSender(write as never);
    const pending = { path: "areas/plan.md", text: "# Plan\n", baseEtag: "c2.doc.rev1" } as PendingWrite;
    expect(await send("ws1", pending)).toEqual({ kind: "conflict", currentEtag: "raw-9", message: "That file changed somewhere else while you were editing it." });
    expect(convex).toEqual([]);
  });

  test("the outbox's offline failure is retried later, never saved through the control plane meanwhile", async () => {
    const { write, convex } = writer({ slug: "alice", answers: [] });
    const send = queuedWriteSender(write as never);
    const outcome = await send("ws1", { path: "areas/plan.md", text: "# Plan\n", baseEtag: "c2.doc.rev1" } as PendingWrite);
    expect(outcome.kind).toBe("failed");
    expect(convex).toEqual([]);
  });
});

describe("whether a save goes to the gateway", () => {
  test("is asked when a save is made, at most once a minute per workspace, and each workspace answers with its own slug", async () => {
    const reads: string[] = [];
    let clock = 0;
    const route = saveRouteReader(async (workspaceId) => {
      reads.push(workspaceId);
      return { slug: workspaceId === "ws1" ? "alice" : workspaceId === "ws2" ? "band" : null };
    }, () => clock);
    const [one, two] = await Promise.all([route("ws1"), route("ws2")]);
    expect([one, two]).toEqual([{ slug: "alice" }, { slug: "band" }]);
    expect(await route("ws3")).toEqual({ slug: null });
    expect(reads).toEqual(["ws1", "ws2", "ws3"]);
    await route("ws1");
    expect(reads).toEqual(["ws1", "ws2", "ws3"]);
    clock = SAVE_ROUTE_TTL_MS + 1;
    await route("ws1");
    expect(reads).toEqual(["ws1", "ws2", "ws3", "ws1"]);
  });

  test("a read that fails is a failed save, never a cached empty slug list", async () => {
    let reads = 0;
    const route = saveRouteReader(async () => {
      reads += 1;
      throw new Error("offline");
    });
    await expect(route("ws1")).rejects.toThrow("offline");
    await expect(route("ws1")).rejects.toThrow("offline");
    expect(reads).toBe(2);
  });

  test("a lookup that answered without a slug names none, so the control plane saves it", async () => {
    const route = saveRouteReader(async () => ({ slug: null }));
    expect(await route("ws1")).toEqual({ slug: null });
  });
});
