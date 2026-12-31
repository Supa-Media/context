import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import {
  addMember,
  asUser,
  captureError,
  createUser,
  createWorkspace,
  errorCode,
  setupTest,
} from "../fixtures.helpers";
import {
  GMAIL_SCOPE,
  CALENDAR_SCOPE,
  enableMailConnect,
  personalScenario,
  bindGmail,
  connectionRow,
  bindCalendar,
} from "./fixtures.helpers";

describe("isolation: no cross-workspace leak through the shared connection table", () => {
  test("one workspace's Calendar connection never appears when another workspace is queried", async () => {
    const { t, owner: ownerA, workspaceId: workspaceA } = await personalScenario();
    const ownerB = await createUser(t, "ownerb@example.invalid");
    const workspaceB = await createWorkspace(t, ownerB, "atlas-b");

    await bindCalendar(t, workspaceA, ownerA, { address: "a@example.invalid", googleAccountId: "google-a" });
    await bindCalendar(t, workspaceB, ownerB, { address: "b@example.invalid", googleAccountId: "google-b" });

    const rowsForA = await t.run((ctx) =>
      ctx.db.query("googleConnections").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceA)).collect(),
    );
    expect(rowsForA).toHaveLength(1);
    expect(rowsForA[0]?.address).toBe("a@example.invalid");
  });
});

/**
 * ADVERSARIAL REVIEW.
 *
 * Everything below was added by review, not by the author, and each block
 * names the attack it refuses rather than the feature it exercises.
 *
 * The rule the isolation tests here follow — learned from the Gmail
 * review, where three guards passed for the wrong reason — is that
 * **attacker and victim live in ONE database**. A test that builds the
 * victim in a second `setupTest()` proves only that a row absent from the
 * attacker's own database cannot be read, which is true of any code at all,
 * including code with no authorization check whatsoever.
 */
describe("attacker and victim in the same database", () => {
  /** Two personal contexts, two owners, one database. The attacker owns nothing of the victim's. */
  async function twoTenants() {
    const t = setupTest();
    const victim = await createUser(t, "victim@example.invalid");
    const victimWorkspace = await createWorkspace(t, victim, "victim-workspace");
    const attacker = await createUser(t, "attacker@example.invalid");
    const attackerWorkspace = await createWorkspace(t, attacker, "attacker-workspace");
    return { t, victim, victimWorkspace, attacker, attackerWorkspace };
  }

  test("a Calendar connection cannot be disconnected by a stranger holding its id", async () => {
    const { t, victim, victimWorkspace, attacker, attackerWorkspace } = await twoTenants();
    await bindCalendar(t, victimWorkspace, victim, { address: "victim@gmail.invalid" });
    const connectionId = (await connectionRow(t, victimWorkspace, "victim@gmail.invalid"))!._id;

    // Their own workspace, the victim's connection id.
    const crossed = await captureError(() =>
      asUser(t, attacker).mutation(api.functions.googleConnect.disconnectGoogleConnection, {
        workspaceId: attackerWorkspace,
        connectionId,
      }),
    );
    expect(errorCode(crossed)).toBe("NOT_FOUND");

    // The victim's workspace and the victim's connection id — the attacker
    // supplying both halves correctly and simply not being a member.
    const impersonated = await captureError(() =>
      asUser(t, attacker).mutation(api.functions.googleConnect.disconnectGoogleConnection, {
        workspaceId: victimWorkspace,
        connectionId,
      }),
    );
    expect(errorCode(impersonated)).toBe("NOT_OWNER");

    // Neither attempt touched the credential or the connection's state.
    const row = await connectionRow(t, victimWorkspace, "victim@gmail.invalid");
    expect(row?.disconnectedAt).toBeUndefined();
    expect(row?.encryptedRefreshToken.length).toBeGreaterThan(0);
  });

  test("a member of the victim's own context still cannot disconnect it — read access is never write access", async () => {
    const { t, victim, victimWorkspace } = await twoTenants();
    const reader = await createUser(t, "reader@example.invalid");
    await addMember(t, victimWorkspace, reader, "member");
    await bindCalendar(t, victimWorkspace, victim, { address: "victim@gmail.invalid" });
    const connectionId = (await connectionRow(t, victimWorkspace, "victim@gmail.invalid"))!._id;

    const error = await captureError(() =>
      asUser(t, reader).mutation(api.functions.googleConnect.disconnectGoogleConnection, {
        workspaceId: victimWorkspace,
        connectionId,
      }),
    );
    expect(errorCode(error)).toBe("NOT_OWNER");
    expect((await connectionRow(t, victimWorkspace, "victim@gmail.invalid"))?.disconnectedAt).toBeUndefined();
  });

  test("one workspace's calendar connect never writes into another's row, even on the same Google address", async () => {
    const { t, victim, victimWorkspace, attacker, attackerWorkspace } = await twoTenants();
    // The same address on both sides: `(workspaceId, address)` is the key,
    // so this must be two rows, not one shared one.
    await bindCalendar(t, victimWorkspace, victim, { address: "shared@example.invalid", googleAccountId: "google-v" });
    await bindCalendar(t, attackerWorkspace, attacker, { address: "shared@example.invalid", googleAccountId: "google-a" });

    const victimRow = await connectionRow(t, victimWorkspace, "shared@example.invalid");
    const attackerRow = await connectionRow(t, attackerWorkspace, "shared@example.invalid");
    expect(victimRow?._id).not.toBe(attackerRow?._id);
    expect(victimRow?.googleAccountId).toBe("google-v");
    expect(attackerRow?.googleAccountId).toBe("google-a");
    expect(victimRow?.workspaceId).toBe(victimWorkspace);
  });
});

describe("a grant that does not cover every product says so where somebody looks", () => {
  /**
   * The half of the scope-union problem the author's own tests stop short
   * of: the row is honest (`gmail.scopes: []`), but nothing reads a scope
   * slice, so on its own that fact is written and never spoken. A mail sync
   * would go on being scheduled against a grant that cannot answer, getting
   * 403s from Google, while the console shows the connection as fine.
   */
  test("a Calendar bind that loses the Calendar read marks the connection as needing a reconnect", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    enableMailConnect();
    await bindGmail(t, workspaceId, owner);
    const healthy = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(healthy?.health).toBe("backfilling");

    await bindCalendar(t, workspaceId, owner, { scopes: [] });

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.health).toBe("reconnect_required");
    expect(row?.errorCode).toBe("SCOPES_INCOMPLETE");
    // The message names the remedy and carries nothing Google said.
    expect(row?.lastError).toContain("Reconnect");
  });

  // A row made before the minimum consent whose grant no longer covers Gmail
  // the old way: a reconnect under the minimum could not mend it, so the row
  // moves to the minimum consent and AI waits for the person's AI consent
  // instead (`lib/googleConnect/consentPlan.ts`).
  test("a Calendar bind that loses Gmail's scope on a row made before moves it to the minimum consent, not to a reconnect", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    enableMailConnect();
    await bindGmail(t, workspaceId, owner);
    const made = await connectionRow(t, workspaceId, "person@example.invalid");
    await t.run((ctx) => ctx.db.patch(made!._id, { consentPlan: undefined }));

    await bindCalendar(t, workspaceId, owner, { scopes: [CALENDAR_SCOPE] });

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.gmail?.scopes).toEqual([]);
    expect(row?.consentPlan).toBe("split");
    expect(row?.health).not.toBe("reconnect_required");
  });

  test("...and a grant that covers both leaves the health alone, exactly as before", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    enableMailConnect();
    await bindGmail(t, workspaceId, owner);

    await bindCalendar(t, workspaceId, owner, { scopes: [GMAIL_SCOPE, CALENDAR_SCOPE] });

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.health).toBe("backfilling");
    expect(row?.errorCode).toBeUndefined();
  });

  test("a Calendar connect whose grant carries no calendar scope at all is not reported as connected and working", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    // The person unchecks the calendar box on Google's consent screen.
    await bindCalendar(t, workspaceId, owner, { scopes: [] });

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.products).toEqual(["calendar"]);
    expect(row?.calendar?.scopes).toEqual([]);
    expect(row?.health).toBe("reconnect_required");
  });

  test("reconnecting a DISCONNECTED account through Calendar makes it healthy again, not silently still broken", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    await bindCalendar(t, workspaceId, owner);
    // What `disconnectGoogleConnection` leaves behind: health "error", a
    // disconnect timestamp, and an emptied credential.
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("googleConnections")
        .withIndex("by_workspace_address", (q) => q.eq("workspaceId", workspaceId).eq("address", "person@example.invalid"))
        .unique();
      await ctx.db.patch(row!._id, { health: "error", disconnectedAt: Date.now(), encryptedRefreshToken: "" });
    });

    await bindCalendar(t, workspaceId, owner);

    const row = await connectionRow(t, workspaceId, "person@example.invalid");
    expect(row?.disconnectedAt).toBeUndefined();
    expect(row?.encryptedRefreshToken.length).toBeGreaterThan(0);
    // Before this fix: a live connection reporting "error" forever, with no
    // error code to explain it and nothing but a Gmail reconnect to clear it.
    expect(row?.health).toBe("active");
  });
});

describe("nothing about a failed connect leaks", () => {
  test("the audit row a Calendar connect writes carries the address and nothing else about the grant", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    await bindCalendar(t, workspaceId, owner);

    const events = await t.run((ctx) => ctx.db.query("auditEvents").collect());
    const connected = events.filter((event) => event.action === "calendar.connected");
    expect(connected).toHaveLength(1);
    const serialized = JSON.stringify(connected[0]);
    expect(serialized).toContain("person@example.invalid");
    // The two encrypted envelopes and the scope list stay out of the trail.
    expect(serialized).not.toContain("refresh-calendar");
    expect(serialized).not.toContain("access-calendar");
    expect(serialized.toLowerCase()).not.toContain("token");
  });
});

describe("an editor is not an owner, and that is what the guards actually refuse", () => {
  test("an editor cannot disconnect the Google account either", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    const editor = await createUser(t, "editor@example.invalid");
    await addMember(t, workspaceId, editor, "editor");
    await bindCalendar(t, workspaceId, owner);
    const connectionId = (await connectionRow(t, workspaceId, "person@example.invalid"))!._id;

    const error = await captureError(() =>
      asUser(t, editor).mutation(api.functions.googleConnect.disconnectGoogleConnection, {
        workspaceId,
        connectionId,
      }),
    );
    expect(errorCode(error)).toBe("NOT_OWNER");
    expect((await connectionRow(t, workspaceId, "person@example.invalid"))?.disconnectedAt).toBeUndefined();

    // The owner of the same context, same database, same connection id, does
    // disconnect it — which is what makes the refusal above a role check.
    await asUser(t, owner).mutation(api.functions.googleConnect.disconnectGoogleConnection, {
      workspaceId,
      connectionId,
    });
    expect((await connectionRow(t, workspaceId, "person@example.invalid"))?.disconnectedAt).toBeDefined();
  });
});

describe("a calendar connection records the folder it files into", () => {
  /*
    Calendar's half of the rule stated in full in `chatProduct.test.ts`,
    "a connection records the folder it files into": the folder a customer's
    days are written to is a fact about the connection, recorded once, not a
    constant every pass re-reads. Gmail has always pinned it at connect;
    Calendar stored nothing, so `defaultGoogleDestinationFolder("calendar")`
    decided — in source — where already-connected customers' calendars land,
    and editing it would relocate them.
  */
  test("a first calendar connect records its destination folder on the row", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    await bindCalendar(t, workspaceId, owner);

    const row = await t.run((ctx) =>
      ctx.db
        .query("googleConnections")
        .withIndex("by_workspace_address", (q) =>
          q.eq("workspaceId", workspaceId).eq("address", "person@example.invalid"),
        )
        .unique(),
    );
    // This account's own folder under the calendar folder, since 2026-09-18.
    // Two Google accounts used to write one file between them, which is a pair
    // of calendars no folder rule in `privacy.md` could tell apart.
    expect(row?.calendar?.destinationFolder).toBe("inbox/calendar/person-at-example-invalid");
  });

});
