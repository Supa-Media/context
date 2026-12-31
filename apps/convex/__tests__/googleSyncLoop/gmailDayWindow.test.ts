import { beforeEach, describe, expect, test, vi } from "vitest";
import { readDocument } from "@context/collaboration";
import { REPAIR_DAYS_PER_PASS, remainingRepairDays } from "../../functions/lib/googleSync/repairDays";
import { enableMailSync, endToEnd, googleAndBucket, keyedStoreOver, patchConnection, readConnection, runPass } from "./fixtures.helpers";

/**
 * Days a mailbox still owes (`gmail.repairDays`, written by the window repair of
 * 2026-10-19, whose one-time job is gone): its forward passes rebuild them a
 * few at a time.
 *
 * SABOTAGE RECORD
 *   not adding `job.repairDays` to `reconcileDates`  -> "a queued old day" failed: the day was never written
 *   clearing every owed day on any pass             -> "a pass rebuilds" failed: days not rebuilt were dropped
 *   not keeping the row due while days are owed     -> "a pass rebuilds" failed: syncCatchUp was unset
 */
const DAY = 24 * 60 * 60 * 1000;
const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe("the Gmail window repair", () => {
  beforeEach(() => enableMailSync());

  test("a finished pass drops only the days it rebuilt", () => {
    expect(remainingRepairDays(["a", "b", "c"], ["a", "c"])).toEqual(["b"]);
    expect(remainingRepairDays(["a"], ["a"])).toBeUndefined();
    expect(remainingRepairDays(["a"], undefined)).toEqual(["a"]);
  });

  test("a pass rebuilds a queued old day with no new history, and keeps the rest owed", async () => {
    const { t, workspaceId, connectionId, backend } = await endToEnd({ historyId: "1000" });
    await t.run(async (ctx) => {
      const binding = (await ctx.db.query("storageBindings").first())!;
      await ctx.db.patch(binding._id, {
        capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
      });
    });
    const owed = Array.from({ length: REPAIR_DAYS_PER_PASS + 1 }, (_, i) => dayKey(Date.now() - (10 - i) * DAY));
    const row = await readConnection(t, connectionId);
    await patchConnection(t, connectionId, { gmail: { ...row.gmail!, repairDays: owed } });
    const old = { id: "msg-old", date: `${owed[0]}T10:00:00.000Z`, subject: "Pricing for the thirtieth", text: "Attached." };
    vi.stubGlobal("fetch", googleAndBucket({ backend, history: { messageIds: [], historyId: "1100" }, messages: [old] }).fetchImpl);
    await runPass(t, workspaceId, connectionId);

    const store = keyedStoreOver(t, workspaceId, backend);
    const path = `inbox/email/person-at-example-invalid/${owed[0].slice(0, 4)}/${owed[0].slice(5, 7)}/${owed[0]}.md`;
    expect((await readDocument(store, path)).text).toContain("Pricing for the thirtieth");
    const after = await readConnection(t, connectionId);
    expect(after.gmail?.repairDays).toEqual(owed.slice(REPAIR_DAYS_PER_PASS));
    expect(after.syncCatchUp).toBe(true);

    await runPass(t, workspaceId, connectionId);
    const done = await readConnection(t, connectionId);
    expect(done.gmail?.repairDays).toBeUndefined();
    expect(done.syncCatchUp).toBeUndefined();
  });

  test("a failed pass keeps every owed day", async () => {
    const { t, workspaceId, connectionId, backend } = await endToEnd({ historyId: "1000" });
    const owed = [dayKey(Date.now() - 9 * DAY)];
    const row = await readConnection(t, connectionId);
    await patchConnection(t, connectionId, { gmail: { ...row.gmail!, repairDays: owed } });
    vi.stubGlobal(
      "fetch",
      googleAndBucket({ backend, history: { messageIds: [], historyId: "1100" }, messages: [], listStatus: 500 }).fetchImpl,
    );
    await runPass(t, workspaceId, connectionId);
    expect((await readConnection(t, connectionId)).gmail?.repairDays).toEqual(owed);
  });
});
