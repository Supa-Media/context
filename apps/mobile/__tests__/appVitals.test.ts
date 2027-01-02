import { beforeEach, describe, expect, jest, test } from "@jest/globals";

/**
 * The app's own vitals (`features/observability/vitals.ts`): what feeds the
 * Product area's Start time, Load time and Clean sessions.
 *
 * What has to hold:
 *  - one of each kind per session, so a re-render or a burst of errors does
 *    not count a session twice;
 *  - nothing is noted while crash reports are switched off;
 *  - milliseconds only on a timing, so a bad call cannot fill the sheet;
 *  - a send that fails is put back, ahead of anything newer.
 *
 * ## Sabotage record
 *
 * Applied as local edits, suite re-run, failing tests counted.
 *
 *   `noteVital` without the once-per-kind check                          3
 *   `noteVital` ignoring the crash reports switch                        1
 */

jest.mock("../features/offline/store", () => {
  const { memoryStore } = jest.requireActual<typeof import("../features/offline/memory")>(
    "../features/offline/memory",
  );
  const store = memoryStore();
  return { openStore: () => store };
});

const prefs = require("../features/observability/preferences") as typeof import("../features/observability/preferences");
const vitals = require("../features/observability/vitals") as typeof import("../features/observability/vitals");

const { sendVitals, VITALS_LATER_MS, VITALS_RETRY_MS } = require("../features/observability/useAppVitals") as typeof import("../features/observability/useAppVitals");

beforeEach(() => {
  prefs.resetPreferencesForTests();
  vitals.resetVitalsForTests();
});

describe("app vitals", () => {
  test("a launch notes the session and one timing, once", () => {
    vitals.noteLaunch(1234.6);
    vitals.noteLaunch(99);
    const taken = vitals.takeVitals();
    expect(taken.map((item) => item.kind).sort()).toEqual(["load", "session"]);
    expect(taken.find((item) => item.kind === "load")?.ms).toBe(1235);
    expect(vitals.takeVitals()).toEqual([]);
  });

  test("many errors in one session are one error", () => {
    vitals.noteVital("error");
    vitals.noteVital("error");
    expect(vitals.takeVitals()).toEqual([{ kind: "error" }]);
  });

  test("nothing is noted with crash reports off", async () => {
    await prefs.setPreferences({ crashReports: false });
    vitals.noteLaunch(10);
    vitals.noteVital("error");
    expect(vitals.takeVitals()).toEqual([]);
  });

  test("milliseconds only on a timing, and capped", () => {
    vitals.noteVital("session", 5);
    vitals.noteVital("load", Number.NaN);
    expect(vitals.takeVitals()).toEqual([]);
    vitals.noteVital("load", 10_000_000);
    expect(vitals.takeVitals()).toEqual([{ kind: "load", ms: 600_000 }]);
  });

  test("a session id is 16 hex, and a failed send goes back first", () => {
    expect(vitals.vitalSession()).toMatch(/^[0-9a-f]{16}$/);
    vitals.noteVital("session");
    const taken = vitals.takeVitals();
    vitals.noteVital("error");
    vitals.returnVitals(taken);
    expect(vitals.takeVitals().map((item) => item.kind)).toEqual(["session", "error"]);
  });

  test("a listener hears each new vital", () => {
    const heard = jest.fn();
    vitals.onVitals(heard);
    vitals.noteVital("session");
    vitals.noteVital("session");
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("sending vitals", () => {
  const url = "https://gateway.test/app/timings";
  const answering = (status: number) => jest.fn(async () => ({ status }) as Response);

  test("a launch goes in one request, with its session and platform, and is then done", async () => {
    vitals.noteLaunch(900);
    const send = answering(200);
    expect(await sendVitals(url, "grant", send as unknown as typeof fetch)).toBeNull();
    const [, init] = (send.mock.calls as unknown as [string, RequestInit][])[0]!;
    expect(JSON.parse(String(init.body))).toEqual({
      platform: "web",
      timings: [],
      vitals: { platform: "web", session: vitals.vitalSession(), items: [{ kind: "session" }, { kind: "load", ms: 900 }] },
    });
    expect(vitals.vitalsWaiting()).toBe(false);
  });

  test("with no grant yet they wait and are tried again soon", async () => {
    vitals.noteLaunch(900);
    const send = answering(200);
    expect(await sendVitals(url, null, send as unknown as typeof fetch)).toBe(VITALS_RETRY_MS);
    expect(send).not.toHaveBeenCalled();
    expect(vitals.takeVitals()).toHaveLength(2);
    expect(await sendVitals(url, null, send as unknown as typeof fetch)).toBeNull();
  });

  test("no answer, a stale grant or a failing server puts them back; a refusal drops them", async () => {
    vitals.noteLaunch(900);
    const gone = jest.fn(async () => { throw new Error("offline"); });
    for (const send of [gone, answering(401), answering(503)]) {
      expect(await sendVitals(url, "grant", send as unknown as typeof fetch)).toBe(VITALS_LATER_MS);
      expect(vitals.vitalsWaiting()).toBe(true);
    }
    expect(await sendVitals(url, "grant", answering(400) as unknown as typeof fetch)).toBeNull();
    expect(vitals.vitalsWaiting()).toBe(false);
  });
});
