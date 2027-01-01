/**
 * A deleted workspace's SearchStore is wiped explicitly and verified empty (SUPA-461, design.md section 2.6 R4):
 * the gateway's door refuses without the secret or a ticket naming this workspace, runs `ss.wipe` even with the search
 * split off and reports verified emptiness, and the control plane's action retries until that answer arrives.
 *
 * Sabotage record: remove the ticket's owner check in `searchStoreDoor.js`, or treat a not-empty answer as done in
 * `lib/searchStoreWipe.ts`, and the matching test here fails.
 */

import { createRequire } from "node:module";
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { handleSearchStoreWipe } from "../../mcp/src/searchStoreDoor.js";
import { SearchStore } from "../../mcp/src/searchStore.js";
import { hashToken } from "../functions/lib/crypto";
import { deleteWorkspaceCascade } from "../functions/account";
import { TEST_GATEWAY_SECRET, createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const GATEWAY = "https://gateway.example.invalid";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...binds: unknown[]) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...(binds as never[]));
        return { toArray: () => all };
      }
      statement.run(...(binds as never[]));
      return { toArray: () => [] };
    },
  };
}

function searchStore(sql: ReturnType<typeof durableSql>, env: Record<string, unknown> = {}) {
  return new SearchStore({ storage: { sql, transactionSync: (work: () => void) => work() }, id: { toString: () => "search-object" } } as never, env);
}

async function world() {
  const t = setupTest();
  const userId = await createUser(t, "search-wipe@example.com");
  const workspaceId = await createWorkspace(t, userId, "search-wipe-owner");
  const otherId = await createWorkspace(t, userId, "search-wipe-other");
  const sql = durableSql();
  const store = searchStore(sql, { CONTEXT_SEARCH_SPLIT_SHADOW: "off" });
  store.ensure();
  // The workspace's derived tables, in an instance of their own (`apps/mcp/src/workspaceTables.js`).
  const tables = searchStore(durableSql());
  const env = {
    GATEWAY_SECRET: TEST_GATEWAY_SECRET,
    SEARCH_STORE: {
      idFromName: (name: string) => name,
      get: (name: string) => ({
        fetch: (request: Request) => {
          if (name === `tables:${workspaceId}`) return tables.fetch(request);
          if (name !== `search:${workspaceId}`) return Promise.resolve(new Response(JSON.stringify({ error: "bad_request" }), { status: 400 }));
          return store.fetch(request);
        },
      }),
    },
  };
  const controlPlane = {
    async openTexStoreTicket(ticket: string) {
      const response = await gatewayPost(t, "/gateway/tex-store/open", { ticket });
      const { opened } = (await response.json()) as { opened: { workspaceId: string; owners: string[] } | null };
      return opened;
    },
  };
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    // `wipeWorkspace` wipes Tex's object beside the SearchStore copy; these cases are about the SearchStore half.
    if (request.url.endsWith("/internal/tex-store")) return Response.json({ ok: true });
    return await handleSearchStoreWipe(request, env, { controlPlane });
  }) as unknown as typeof fetch;
  return { t, workspaceId, otherId, sql, store, env, controlPlane, fetchImpl };
}

const auth = { Authorization: `Bearer ${TEST_GATEWAY_SECRET}` };
const callDoor = (env: object, controlPlane: object, headers: Record<string, string>) =>
  handleSearchStoreWipe(
    new Request(`${GATEWAY}/internal/search-store/wipe`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" }),
    env as never,
    { controlPlane: controlPlane as never },
  );

describe("the SearchStore wipe door", () => {
  test("refuses without the secret, without a ticket, a forged ticket, or a ticket not naming this workspace's own object", async () => {
    const { t, workspaceId, env, controlPlane, sql } = await world();
    await t.mutation(internal.functions.texStoreTickets.mint, {
      hashedTicket: await hashToken("good"),
      workspaceId,
      owners: [`person:${workspaceId}`],
      now: Date.now(),
    });
    await t.mutation(internal.functions.texStoreTickets.mint, {
      hashedTicket: await hashToken("chat-only"),
      workspaceId,
      owners: [`chat:chat-1`],
      now: Date.now(),
    });
    expect((await callDoor(env, controlPlane, { "x-search-ticket": "good" })).status).toBe(401);
    expect((await callDoor(env, controlPlane, { ...auth, Authorization: "Bearer wrong", "x-search-ticket": "good" })).status).toBe(401);
    expect((await callDoor(env, controlPlane, auth)).status).toBe(400);
    expect((await callDoor(env, controlPlane, { ...auth, "x-search-ticket": "forged" })).status).toBe(403);
    expect((await callDoor(env, controlPlane, { ...auth, "x-search-ticket": "chat-only" })).status).toBe(403);
    expect(sql.exec("SELECT COUNT(*) AS n FROM ss_notes").toArray()[0].n).toBe(0);
  });

  test("wipes the ticket's SearchStore even with shadow off, and reports verified empty", async () => {
    const { t, workspaceId, env, controlPlane, sql } = await world();
    sql.exec("INSERT INTO ss_notes (row_id, path, etag, encrypted, chunked, text) VALUES ('r1', 'shared/a.md', 'e1', 0, 0, 'secret note text')");
    sql.exec("INSERT INTO ss_word_chunks (row_id, doc) VALUES ('r1', 1)");
    expect(sql.exec("SELECT COUNT(*) AS n FROM ss_notes").toArray()[0].n).toBe(1);
    await t.mutation(internal.functions.texStoreTickets.mint, {
      hashedTicket: await hashToken("good"),
      workspaceId,
      owners: [`person:${workspaceId}`],
      now: Date.now(),
    });
    const response = await callDoor(env, controlPlane, { ...auth, "x-search-ticket": "good" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, wiped: true, empty: true });
    expect(sql.exec("SELECT COUNT(*) AS n FROM ss_notes").toArray()[0].n).toBe(0);
    expect(sql.exec("SELECT COUNT(*) AS n FROM ss_word_chunks").toArray()[0].n).toBe(0);
  });

  test("a deployment without the SearchStore binding answers unavailable, and a store that fails or stays non-empty answers 502", async () => {
    const { t, workspaceId, otherId, env, controlPlane } = await world();
    await t.mutation(internal.functions.texStoreTickets.mint, {
      hashedTicket: await hashToken("good"),
      workspaceId,
      owners: [`person:${workspaceId}`],
      now: Date.now(),
    });
    const noBinding = await callDoor({ GATEWAY_SECRET: TEST_GATEWAY_SECRET }, controlPlane, { ...auth, "x-search-ticket": "good" });
    expect(noBinding.status).toBe(503);
    expect(await noBinding.json()).toEqual({ ok: false, empty: false });

    const failed = await callDoor(
      { ...env, SEARCH_STORE: { idFromName: (n: string) => n, get: () => ({ fetch: async () => new Response("{}", { status: 503 }) }) } },
      controlPlane,
      { ...auth, "x-search-ticket": "good" },
    );
    expect(failed.status).toBe(502);
    const notEmpty = await callDoor(
      { ...env, SEARCH_STORE: { idFromName: (n: string) => n, get: () => ({ fetch: async () => Response.json({ wiped: true, empty: false }) }) } },
      controlPlane,
      { ...auth, "x-search-ticket": "good" },
    );
    expect(notEmpty.status).toBe(502);
    expect(otherId).toBeTruthy();
  });
});

describe("the control plane's retrying wipe", () => {
  const pendingWipes = (t: Awaited<ReturnType<typeof world>>["t"]) =>
    t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect())
        .filter((job) => job.state.kind === "pending" && job.name.endsWith("wipeWorkspace"))
        .map((job) => ({ name: job.name, args: job.args[0] })),
    );

  test("workspace deletion schedules the SearchStore wipe beside Tex's, and the wipe leaves zero rows", async () => {
    const { t, workspaceId, sql, fetchImpl } = await world();
    sql.exec("INSERT INTO ss_notes (row_id, path, etag, encrypted, chunked, text) VALUES ('r1', 'shared/a.md', 'e1', 0, 0, 'secret note text')");
    await t.run(async (ctx) => {
      await deleteWorkspaceCascade(ctx, workspaceId);
    });
    const scheduled = await pendingWipes(t);
    expect(scheduled).toEqual([{ name: "functions/texStoreWipe:wipeWorkspace", args: { workspaceId, attempt: 0 } }]);

    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
    vi.stubGlobal("fetch", fetchImpl);
    try {
      await t.action(internal.functions.texStoreWipe.wipeWorkspace, { workspaceId, attempt: 0 });
      expect(sql.exec("SELECT COUNT(*) AS n FROM ss_notes").toArray()[0].n).toBe(0);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  test("wipes the workspace's SearchStore through the gateway and verifies it empty", async () => {
    const { t, workspaceId, sql, fetchImpl } = await world();
    sql.exec("INSERT INTO ss_notes (row_id, path, etag, encrypted, chunked, text) VALUES ('r1', 'shared/a.md', 'e1', 0, 0, 'secret note text')");
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
    vi.stubGlobal("fetch", fetchImpl);
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await t.action(internal.functions.texStoreWipe.wipeWorkspace, { workspaceId, attempt: 0 });
      expect(sql.exec("SELECT COUNT(*) AS n FROM ss_notes").toArray()[0].n).toBe(0);
      expect(logged.mock.calls.flat().join(" ")).toContain("search_store_wiped");
      expect(await pendingWipes(t)).toEqual([]);
    } finally {
      logged.mockRestore();
    }
  });

  test("missing gateway configuration cannot certify erasure and schedules another attempt", async () => {
    const { t, workspaceId } = await world();
    vi.stubEnv("STORAGE_MOVER_ORIGIN", undefined);
    vi.stubEnv("GATEWAY_SECRET", undefined);
    try {
      await t.action(internal.functions.texStoreWipe.wipeWorkspace, { workspaceId, attempt: 0 });
      expect(await pendingWipes(t)).toEqual([{ name: "functions/texStoreWipe:wipeWorkspace", args: { workspaceId, attempt: 1 } }]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("a failed or not-yet-empty wipe is retried, and one that keeps failing is logged and retried at most six hours later", async () => {
    const { t, workspaceId } = await world();
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
    vi.stubGlobal("fetch", (async () => Response.json({ ok: false, empty: false }, { status: 502 })) as typeof fetch);
    try {
      await t.action(internal.functions.texStoreWipe.wipeWorkspace, { workspaceId, attempt: 0 });
      expect(await pendingWipes(t)).toEqual([{ name: "functions/texStoreWipe:wipeWorkspace", args: { workspaceId, attempt: 1 } }]);

      const said = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await t.action(internal.functions.texStoreWipe.wipeWorkspace, { workspaceId, attempt: 40 });
        expect(said.mock.calls.flat().join(" ")).toContain("search_store_wipe_failed");
        expect(await pendingWipes(t)).toContainEqual({ name: "functions/texStoreWipe:wipeWorkspace", args: { workspaceId, attempt: 41 } });
      } finally {
        said.mockRestore();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
