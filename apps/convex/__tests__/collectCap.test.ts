/** How many answers a collect link takes, and what stops and tells its owner (`functions/collect.ts`). */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { TURNSTILE_SECRET_ENV_VAR } from "../functions/lib/turnstile";
import { collectCapFrom } from "../functions/lib/collectLimits";
import { asUser, captureError, errorCode } from "./fixtures.helpers";
import { FORM_NOTE, fixture, link, answer, responsesFile } from "./collectWorld.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env[TURNSTILE_SECRET_ENV_VAR];
});

describe("what stops a flood", () => {
  test("a link stops at its cap", async () => {
    const f = await fixture();
    const { token, shareId } = await link(f, "collect");
    await f.t.run((ctx) => ctx.db.patch(shareId, { collectCap: 1 }));

    await answer(f, token);
    const failure = await captureError(() =>
      answer(f, token, [{ field: "who", value: "Second" }]),
    );
    expect(errorCode(failure)).toBe("COLLECT_CAP_REACHED");
    expect(await responsesFile(f)).not.toContain("Second");
  });

  test("an owner's own cap is what stops it, and a silly one is not honoured", async () => {
    // The cap reaches the row through the mint rather than a patch, which is
    // the path a real owner and a real agent take.
    const f = await fixture();
    await asUser(f.t, f.owner).action(api.functions.shares.createLinkShare, {
      workspaceId: f.workspaceId,
      path: FORM_NOTE,
      mode: "collect" as const,
      collectCap: 2,
    });
    const rows = await asUser(f.t, f.owner).query(api.functions.shares.listShares, {
      workspaceId: f.workspaceId,
    });
    expect(await f.t.run((ctx) => ctx.db.get(rows[0]!.shareId))).toMatchObject({
      collectCap: 2,
    });

    // And out of range is the DEFAULT, never "unlimited" — the one reading
    // that would turn a typo into an open door.
    await asUser(f.t, f.owner).action(api.functions.shares.createLinkShare, {
      workspaceId: f.workspaceId,
      path: FORM_NOTE,
      mode: "collect" as const,
      collectCap: 5_000_000,
    });
    const after = await asUser(f.t, f.owner).query(api.functions.shares.listShares, {
      workspaceId: f.workspaceId,
    });
    const row = await f.t.run((ctx) => ctx.db.get(after[0]!.shareId));
    // Still 2: the live row preserves what it had when the caller said nothing
    // usable, rather than being reset or widened.
    expect(row?.collectCap).toBe(2);
    expect(collectCapFrom(5_000_000)).toBe(null);
    expect(collectCapFrom(0)).toBe(null);
    expect(collectCapFrom(1.5)).toBe(null);
    expect(collectCapFrom(2000)).toBe(2000);
  });

  test("a cancelled managed context keeps taking answers", async () => {
    // A lapse drops it to the free cap, never read-only (owner, 2026-09-29).
    const f = await fixture({ managed: true });
    const { token } = await link(f, "collect");
    await f.t.run((ctx) =>
      ctx.db.insert("workspacePlans", {
        workspaceId: f.workspaceId,
        status: "canceled" as const,
        managedStorage: true,
        fastSearch: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    await answer(f, token);
    expect(await responsesFile(f)).toContain("Jordan");
  });

  test("a cancelled context on the customer's OWN bucket keeps taking them", async () => {
    // A bucket the customer owns keeps working whatever we think of their card.
    const f = await fixture();
    const { token } = await link(f, "collect");
    await f.t.run((ctx) =>
      ctx.db.insert("workspacePlans", {
        workspaceId: f.workspaceId,
        status: "canceled" as const,
        managedStorage: true,
        fastSearch: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    await answer(f, token);
    expect(await responsesFile(f)).toContain("Jordan");
  });

  test("the answer that takes a link near its cap has its maker told, and the one before it does not", async () => {
    const f = await fixture();
    const { token, shareId } = await link(f, "collect");
    await f.t.run((ctx) => ctx.db.patch(shareId, { collectCap: 5, collectCount: 2 }));
    const told = async () => (await f.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter((job) => job.name.includes("collectCapAlert")).map((job) => job.args[0]);
    await answer(f, token);
    expect(await told()).toEqual([]);
    await answer(f, token);
    await answer(f, token);
    expect(await told()).toEqual([expect.objectContaining({ sharedBy: f.owner, taken: 4, cap: 5 })]);
  });
});
