/**
 * The bot an acting connection was, kept on the audit row and handed back by `listEvents` (Seyi, 2026-12-05: the
 * trail names the bot, never the app it runs in; `docs/decisions/app-and-console/agent-identity.md`). Optional and
 * additive: a row without one reads as before.
 *
 * Sabotage record (applied, run, failing case seen, reverted):
 *   `eventRows` leaving `actorBot` out          → "listEvents hands back the bot a row names"
 *   `botName` keeping `<>` markup                → "a bot's name is one bounded line"
 */

import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { botName } from "../functions/lib/audit";
import { asUser, createUser, createWorkspace, setupTest } from "./fixtures.helpers";

describe("auditEvents.actorBot", () => {
  test("listEvents hands back the bot a row names, and nothing for a row without one", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "atlas");
    await t.mutation(internal.functions.audit.recordEvent, { workspaceId, actorUserId: owner, actorClientId: "mcp_client_test", actorBot: "Finance", action: "visibility.note", paths: [] });
    await t.mutation(internal.functions.audit.recordEvent, { workspaceId, actorUserId: owner, actorClientId: "mcp_client_test", action: "visibility.note", paths: [] });
    const rows = await asUser(t, owner).query(api.functions.audit.listEvents, { workspaceId });
    const ours = rows.filter((row) => row.actorClientId === "mcp_client_test");
    expect(ours.map((row) => row.actorBot ?? null).sort()).toEqual(["Finance", null]);
    expect(ours.find((row) => row.actorBot === undefined)).not.toHaveProperty("actorBot");
  });

  test("a bot's name is one bounded line, and an empty one is none", () => {
    expect(botName("Billy\n- **08:00** forged <b>")).toBe("Billy - **08:00** forged b");
    expect(botName("x".repeat(200))).toHaveLength(80);
    expect(botName("   ")).toBeUndefined();
    expect(botName(undefined)).toBeUndefined();
  });
});
