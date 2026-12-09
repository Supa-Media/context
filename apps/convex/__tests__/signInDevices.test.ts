import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { asPhoneOnly, asUser, createUser, setupTest, type TestConvex } from "./fixtures.helpers";
import { cleanLabel, DEVICE_ID, DEVICE_TTL_MS, deviceMode, MAX_DEVICES, REPORT_GRACE_MS } from "../functions/lib/signInDevices";
import { deleteEmailProofRowsOf } from "../functions/lib/emailProof";

/**
 * SIGN-IN ALERTS STEP 2 (SUPA-5): A SERVER-ISSUED DEVICE ID, BEHIND AN OFF FLAG.
 *
 * What must hold, from the six privacy conditions in
 * `projects/sign-in-alerts/about.md` (@supa) and Steve Jobs's build ask:
 *
 *  1. The id is opaque and server-issued: random, never from the label or
 *     user agent, and an id the server never issued is replaced.
 *  2. Only its hash is stored, and nothing a person, Tex or a connector reads
 *     returns the id or the hash: Account › Signed in shows the label only.
 *  3. It expires 90 days after its last sign-in, and on sign out everywhere,
 *     "This wasn't me" and account deletion.
 *  4. The app path keeps working without a cookie: the id it is handed back
 *     is the one it offers next time (the app keeps it in the keychain).
 *  5. The observe week: with the flag at `observe`, ids are recorded and every
 *     phone sign-in is still mailed exactly as before.
 *  6. Off is off: nothing recorded, nothing handed out, alerts as before.
 *
 * And with alerts on: a known device stays silent, a new device or a sign-in
 * whose device never reports is mailed.
 */

const PHONE = "+15555550100";
const T0 = Date.UTC(2026, 11, 9, 12);

type Mail = { to: string; subject: string; text: string };
let mails: Mail[];

beforeEach(() => {
  mails = [];
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("RESEND_API_KEY", "re_test_not_real");
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    if (url.startsWith("https://api.resend.com/")) mails.push(JSON.parse(init.body) as Mail);
    return new Response("{}", { status: 200 });
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function phoneHolder(t: TestConvex) {
  const ada = await createUser(t, "ada@home.example");
  await t.run(async (ctx) => {
    await ctx.db.patch(ada, { phone: PHONE, phoneVerificationTime: Date.now() });
  });
  return ada;
}

/**
 * A phone sign-in as it really happens: the provider approves (which queues
 * the alert), the session is made, and the signed-in app reports its device,
 * or does not. Then the clock passes the grace and everything queued runs.
 */
async function phoneSignIn(t: TestConvex, ada: Id<"users">, report: { device?: string } | null = {}) {
  vi.advanceTimersByTime(60 * 60 * 1000); // an hour after the last one
  await t.mutation(internal.functions.phoneSignIn.signInUser, { phone: PHONE });
  const { view, sessionId } = await asPhoneOnly(t, ada);
  let device: string | undefined;
  if (report !== null) {
    const args = report.device === undefined ? { label: "Chrome on Mac" } : { device: report.device, label: "Chrome on Mac" };
    device = (await view.action(api.functions.signInAlerts.reportDevice, args)).device;
  }
  await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(REPORT_GRACE_MS + 1_000));
  return { device, sessionId, view };
}

const alertsSent = () => mails.filter((m) => m.subject === "New sign-in to your Context").length;
const devices = (t: TestConvex) => t.run((ctx) => ctx.db.query("signInDevices").collect());

describe("the flag", () => {
  test("is off unless set, and off in any deployment that is not a preview", () => {
    expect(deviceMode({})).toBe("off");
    expect(deviceMode({ APP_ENV: "production", APP_ORIGIN: "https://context.lc" })).toBe("off");
    expect(deviceMode({ SIGN_IN_DEVICES: "observe" })).toBe("observe");
    expect(deviceMode({ SIGN_IN_DEVICES: "alerts" })).toBe("alerts");
    expect(deviceMode({ SIGN_IN_DEVICES: "yes please" })).toBe("off");
  });

  test("staging defaults to alerts, for QA on a staff phone; a staging look-alike does not", () => {
    const staging = {
      APP_ENV: "staging",
      APP_ORIGIN: "https://staging.context.lc",
      STAGING_CONVEX_DEPLOYMENT: "fixture-staging-123",
      CONVEX_CLOUD_URL: "https://fixture-staging-123.convex.cloud",
    };
    expect(deviceMode(staging)).toBe("alerts");
    expect(deviceMode({ ...staging, SIGN_IN_DEVICES: "off" })).toBe("off");
    expect(deviceMode({ ...staging, APP_ORIGIN: "https://context.lc" })).toBe("off");
  });

  test("off: nothing is recorded or handed out, and every phone sign-in is mailed as before", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    const first = await phoneSignIn(t, ada);
    const second = await phoneSignIn(t, ada);
    expect(first.device).toBeUndefined();
    expect(second.device).toBeUndefined();
    expect(await devices(t)).toEqual([]);
    expect(alertsSent()).toBe(2);
  });

  test("observe: ids are recorded silently, and a known device is still mailed (the observe week)", async () => {
    vi.stubEnv("SIGN_IN_DEVICES", "observe");
    const t = setupTest();
    const ada = await phoneHolder(t);
    const first = await phoneSignIn(t, ada);
    await phoneSignIn(t, ada, { device: first.device });
    expect(await devices(t)).toHaveLength(1);
    expect(alertsSent()).toBe(2);
  });
});

describe("with alerts on", () => {
  beforeEach(() => vi.stubEnv("SIGN_IN_DEVICES", "alerts"));

  test("a known device stays silent", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    const first = await phoneSignIn(t, ada);
    expect(alertsSent()).toBe(1); // its first time is a new device
    const again = await phoneSignIn(t, ada, { device: first.device });
    expect(again.device).toBe(first.device);
    expect(alertsSent()).toBe(1);
  });

  test("a new device is mailed, and so is a sign-in whose device never reports", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    const first = await phoneSignIn(t, ada);
    await phoneSignIn(t, ada); // another device, no id yet
    expect(alertsSent()).toBe(2);
    await phoneSignIn(t, ada, null); // a client that never says
    expect(alertsSent()).toBe(3);
    await phoneSignIn(t, ada, { device: first.device });
    expect(alertsSent()).toBe(3);
  });

  test("a known device does not cover a second session made in the same moment by one that says nothing", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    const first = await phoneSignIn(t, ada);
    vi.advanceTimersByTime(60 * 60 * 1000);
    await t.mutation(internal.functions.phoneSignIn.signInUser, { phone: PHONE });
    const mine = await asPhoneOnly(t, ada);
    await mine.view.action(api.functions.signInAlerts.reportDevice, { device: first.device, label: "Chrome on Mac" });
    await asPhoneOnly(t, ada); // the intruder's session, no report
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(REPORT_GRACE_MS + 1_000));
    expect(alertsSent()).toBe(2);
  });

  test("another account's device is a new device here", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    const bo = await createUser(t, "bo@home.example");
    const bos = await asPhoneOnly(t, bo);
    const { device } = await bos.view.action(api.functions.signInAlerts.reportDevice, { label: "Safari on Mac" });
    await phoneSignIn(t, ada, { device });
    expect(alertsSent()).toBe(1);
  });
});

describe("privacy conditions", () => {
  beforeEach(() => vi.stubEnv("SIGN_IN_DEVICES", "observe"));

  test("1. the id is random and server-issued, never from the label, and an invented one is replaced", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    const a = await phoneSignIn(t, ada);
    const b = await phoneSignIn(t, ada); // same label, same "browser", no id
    expect(a.device).toMatch(DEVICE_ID);
    expect(b.device).toMatch(DEVICE_ID);
    expect(a.device).not.toBe(b.device);
    const invented = "A".repeat(43);
    const c = await phoneSignIn(t, ada, { device: invented });
    expect(c.device).toMatch(DEVICE_ID);
    expect(c.device).not.toBe(invented);
    const garbage = await phoneSignIn(t, ada, { device: "Mozilla/5.0 (Macintosh)" });
    expect(garbage.device).toMatch(DEVICE_ID);
    expect(await devices(t)).toHaveLength(4);
  });

  test("2. only the hash is stored, and Account › Signed in shows the label, never the id or hash", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    const { device, view } = await phoneSignIn(t, ada);
    const rows = await devices(t);
    expect(JSON.stringify(rows)).not.toContain(device!);
    expect(rows[0].hashedDevice).toMatch(/^[0-9a-f]{64}$/);
    const sessions = await view.query(api.functions.emailProof.mySessions, {});
    const shown = sessions.find((s) => s.current)!;
    expect(shown.label).toBe("Chrome on Mac");
    expect(JSON.stringify(sessions)).not.toContain(device!);
    expect(JSON.stringify(sessions)).not.toContain(rows[0].hashedDevice);
  });

  test("2. a label is a few plain words or nothing a client can smuggle", () => {
    expect(cleanLabel("Context app on iPhone")).toBe("Context app on iPhone");
    expect(cleanLabel("Chrome on Mac <script>")).toBe("Unknown device");
    expect(cleanLabel("x".repeat(60))).toBe("Unknown device");
  });

  test("3. a device not seen for 90 days is new again, and the sweep forgets it", async () => {
    vi.stubEnv("SIGN_IN_DEVICES", "alerts");
    const t = setupTest();
    const ada = await phoneHolder(t);
    const first = await phoneSignIn(t, ada);
    vi.advanceTimersByTime(DEVICE_TTL_MS);
    await t.mutation(internal.functions.signInAlerts.purgeExpiredDevices, {});
    expect(await devices(t)).toEqual([]);
    const back = await phoneSignIn(t, ada, { device: first.device });
    expect(back.device).not.toBe(first.device); // no longer issued: replaced
    expect(alertsSent()).toBe(2);
  });

  test("3. sign out everywhere forgets every device", async () => {
    vi.stubEnv("SIGN_IN_DEVICES", "alerts");
    const t = setupTest();
    const ada = await phoneHolder(t);
    const first = await phoneSignIn(t, ada);
    await asUser(t, ada).mutation(api.functions.emailProof.signOutEverywhere, {});
    expect(await devices(t)).toEqual([]);
    await phoneSignIn(t, ada, { device: first.device });
    expect(alertsSent()).toBe(2);
  });

  test("3. signing the others out keeps only this device", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    await phoneSignIn(t, ada);
    const here = await phoneSignIn(t, ada);
    await t.run((ctx) => ctx.db.insert("emailProofs", { userId: ada, sessionId: here.sessionId, until: Date.now() + 60 * 60 * 1000 }));
    await here.view.mutation(api.functions.emailProof.signOutOthers, {});
    const left = await devices(t);
    expect(left.map((d) => d.sessionId)).toEqual([here.sessionId]);
  });

  test("3. account deletion takes every device row", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    await phoneSignIn(t, ada);
    await t.run((ctx) => deleteEmailProofRowsOf(ctx, ada));
    expect(await devices(t)).toEqual([]);
  });

  test("4. the app keeps the id it is handed and is known next time without a cookie", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    const first = await phoneSignIn(t, ada);
    const next = await phoneSignIn(t, ada, { device: first.device });
    expect(next.device).toBe(first.device);
    expect(await devices(t)).toHaveLength(1);
  });

  test("one account holds at most MAX_DEVICES devices, however many it reports", async () => {
    const t = setupTest();
    const ada = await phoneHolder(t);
    const { view } = await asPhoneOnly(t, ada);
    for (let i = 0; i < MAX_DEVICES + 5; i++) {
      vi.advanceTimersByTime(1_000);
      await view.action(api.functions.signInAlerts.reportDevice, { label: "Chrome on Mac" });
    }
    expect(await devices(t)).toHaveLength(MAX_DEVICES);
  });

  test("a report needs a live session", async () => {
    const t = setupTest();
    expect(await t.action(api.functions.signInAlerts.reportDevice, { label: "Chrome on Mac" })).toEqual({});
    expect(await devices(t)).toEqual([]);
  });
});
