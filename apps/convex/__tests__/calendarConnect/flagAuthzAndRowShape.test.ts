import { describe, expect, test } from "vitest";
import { errorCode } from "../fixtures.helpers";
import {
  GMAIL_SCOPE,
  CALENDAR_SCOPE,
  enableMailConnect,
  personalScenario,
  bindGmail,
  connectionRow,
  bindCalendar,
} from "./fixtures.helpers";

describe("the row shape: products and the nested calendar object", () => {
  test("a first connect writes products: ['calendar'] and no gmail object", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    await bindCalendar(t, workspaceId, owner);

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.provider).toBe("google");
    expect(row?.products).toEqual(["calendar"]);
    expect(row?.gmail).toBeUndefined();
    expect(row?.health).toBe("active");
    expect(row?.scopes).toEqual([CALENDAR_SCOPE]);
    expect(row?.calendar?.scopes).toEqual([CALENDAR_SCOPE]);
    expect(row?.calendar?.syncToken).toBeUndefined();
  });

  /**
   * THE OTHER HALF OF "LEAVES GMAIL WORKING": once bound, the row's Gmail
   * settings (its folder slug, its backfill choices) are untouched by a
   * Calendar bind, and — this is the part that actually answers "does Gmail
   * still work" — its scope slice still contains `gmail.readonly`, proving
   * the grant this bind received really did cover both products.
   */
  test("binding Calendar onto an account that already has Gmail leaves Gmail's settings and scopes intact", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    enableMailConnect();
    await bindGmail(t, workspaceId, owner);

    // The realistic outcome of the request-side fix: Google's grant now
    // covers both products, verbatim.
    await bindCalendar(t, workspaceId, owner, { scopes: [GMAIL_SCOPE, CALENDAR_SCOPE] });

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.products.sort()).toEqual(["calendar", "gmail"]);
    expect(row?.gmail?.mailboxSlug).toBe("person-at-example-invalid");
    expect(row?.gmail?.backfillDays).toBe(90);
    expect(row?.gmail?.scopes).toEqual([GMAIL_SCOPE]);
    expect(row?.calendar?.scopes).toEqual([CALENDAR_SCOPE]);
    expect(row?.scopes.sort()).toEqual([CALENDAR_SCOPE, GMAIL_SCOPE].sort());
  });

  /**
   * Sabotage: this is the failure the coordinator's brief describes by name
   * — a Calendar bind that received a narrow grant (the union-request fix
   * did not run, or Google ignored `include_granted_scopes`) must show up
   * as an honest empty Gmail slice, not a Calendar connection that silently
   * broke Gmail while the row still claims it works.
   *
   * Measured, not assumed: reverting `applyCalendarConnectionBinding`'s
   * `gmail: existing?.gmail ? { ...existing.gmail, scopes: grantedScopesFor(...) } : undefined`
   * to the naive `gmail: existing?.gmail` fails exactly this test and the
   * reconnect-symmetry test below — 2 of 25 — leaving stale scopes claiming
   * a consent the new grant does not carry; the other 23 stay green.
   */
  test("if the grant Calendar receives does NOT cover Gmail, the row says so honestly rather than hiding it", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    enableMailConnect();
    await bindGmail(t, workspaceId, owner);

    // The failure the coordinator's brief describes: the fix did not run
    // (or Google ignored include_granted_scopes), so the grant that came
    // back is Calendar-only.
    await bindCalendar(t, workspaceId, owner, { scopes: [CALENDAR_SCOPE] });

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.scopes).toEqual([CALENDAR_SCOPE]);
    // The slice is empty because the grant no longer carries it — not stale.
    expect(row?.gmail?.scopes).toEqual([]);
    // And no product's slice claims a scope the account's own list does not.
    for (const slice of [row?.gmail?.scopes ?? [], row?.calendar?.scopes ?? []]) {
      for (const scope of slice) expect(row?.scopes).toContain(scope);
    }
  });

  /**
   * "Two views of one fact, never two facts" — the exact rule
   * `googleConnect.test.ts` proves for a Gmail-only reconnect, proved here
   * in the direction that module's own comment named as outstanding: a
   * Calendar-only reconnect must not leave Gmail's slice stale either.
   *
   * Sabotage: change `gmail: existing?.gmail ? {...} : undefined` back to
   * `gmail: existing?.gmail` (carry it through untouched) — measured: this
   * and the test above are the 2 of 25 that fail (see that test's comment
   * for the full count).
   */
  test("a Calendar-only reconnect recomputes Gmail's scope slice too, not only Calendar's", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    enableMailConnect();
    await bindGmail(t, workspaceId, owner);
    await bindCalendar(t, workspaceId, owner, { scopes: [GMAIL_SCOPE, CALENDAR_SCOPE] });

    // The person re-consents and this time Google (or the person, unchecking
    // a box) narrows the grant to Calendar alone.
    await bindCalendar(t, workspaceId, owner, { scopes: [CALENDAR_SCOPE] });

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.scopes).toEqual([CALENDAR_SCOPE]);
    expect(row?.gmail?.scopes).toEqual([]);
    expect(row?.calendar?.scopes).toEqual([CALENDAR_SCOPE]);
    // Gmail's own settings (not a scope slice) are still exactly as they were.
    expect(row?.gmail?.mailboxSlug).toBe("person-at-example-invalid");
  });

  test("reconnecting Calendar keeps its own cursor and destination across the reconnect", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    await bindCalendar(t, workspaceId, owner);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("googleConnections")
        .withIndex("by_workspace_address", (q) => q.eq("workspaceId", workspaceId).eq("address", "person@example.invalid"))
        .unique();
      await ctx.db.patch(row!._id, {
        calendar: {
          ...row!.calendar!,
          syncToken: "cal-token-abc",
          destinationFolder: "2-areas/communications/daily",
        },
      });
    });

    await bindCalendar(t, workspaceId, owner);

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.calendar?.syncToken).toBe("cal-token-abc");
    expect(row?.calendar?.destinationFolder).toBe("2-areas/communications/daily");
  });

  test("reconnecting Calendar never touches Gmail's own settings, folder slug included", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    enableMailConnect();
    await bindGmail(t, workspaceId, owner);
    await bindCalendar(t, workspaceId, owner);
    await bindCalendar(t, workspaceId, owner);

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.gmail?.mailboxSlug).toBe("person-at-example-invalid");
    expect(row?.gmail?.folders).toEqual(["inbox", "sent"]);
  });

  test("reconnecting clears disconnectedAt", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    await bindCalendar(t, workspaceId, owner);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("googleConnections")
        .withIndex("by_workspace_address", (q) => q.eq("workspaceId", workspaceId).eq("address", "person@example.invalid"))
        .unique();
      await ctx.db.patch(row!._id, { disconnectedAt: Date.now() });
    });

    await bindCalendar(t, workspaceId, owner);

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.disconnectedAt).toBeUndefined();
  });

  test("an existing connection's health (Gmail's own backfilling state machine) is untouched by a Calendar bind", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    enableMailConnect();
    await bindGmail(t, workspaceId, owner);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("googleConnections")
        .withIndex("by_workspace_address", (q) => q.eq("workspaceId", workspaceId).eq("address", "person@example.invalid"))
        .unique();
      await ctx.db.patch(row!._id, { health: "error", lastError: "gmail sync hiccup", errorCode: "SOMETHING" });
    });

    // A Calendar bind clears lastError/errorCode the same way any successful
    // bind does elsewhere in this product — but must not invent a health
    // state Gmail's own sync process did not report.
    await bindCalendar(t, workspaceId, owner, { scopes: [GMAIL_SCOPE, CALENDAR_SCOPE] });

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.health).toBe("error");
  });
});

