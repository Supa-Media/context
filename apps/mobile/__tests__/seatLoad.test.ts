import { describe, expect, test } from "@jest/globals";
import { SEAT_TIMEOUT_MS, loadSeatState } from "../features/console/files/folderPage/areas/useSeatIO";

const answer = (body: unknown) => ({ status: 200, body });

describe("the delegate bar's seat load", () => {
  test("retries a timed-out ask and draws once it answers", async () => {
    const results = [null, null, answer({ kind: "seat", on: true, seat: "Grok Bot", dead_letter: "Hermes", bots: [] })];
    let calls = 0;
    const waits: number[] = [];
    const state = await loadSeatState(async () => results[calls++] ?? null, async (ms) => { waits.push(ms); });
    expect(state).toEqual({ on: true, seat: "Grok Bot", dead_letter: "Hermes", bots: [] });
    expect(calls).toBe(3);
    expect(waits).toEqual([400, 800]);
  });

  test("never retries a real on:false, which is an answer", async () => {
    let calls = 0;
    const state = await loadSeatState(async () => { calls += 1; return answer({ kind: "seat", on: false }); }, async () => {});
    expect(state).toEqual({ on: false });
    expect(calls).toBe(1);
  });

  // A failed read used to return null and hide the bar, so a grant the gateway turned away read as the bar being gone
  // (Seyi, 2026-12-13: "it looks like it reverted"). It now says why; only a real on:false hides it.
  test("never retries a definitive 401 or 403 from the grant, and says so", async () => {
    for (const status of [401, 403]) {
      let calls = 0;
      const state = await loadSeatState(async () => { calls += 1; return { status, body: { error: "forbidden" } }; }, async () => {});
      expect(state).toEqual({ on: false, failed: `Context didn't accept this sign-in (${status}). Sign out and back in.` });
      expect(calls).toBe(1);
    }
  });

  test("gives up after three failures and says Context didn't answer", async () => {
    let calls = 0;
    const state = await loadSeatState(async () => { calls += 1; return null; }, async () => {});
    expect(state).toEqual({ on: false, failed: "Context didn't answer. Reload to try again." });
    expect(calls).toBe(3);
  });

  test("names the last status when the gateway answered but not with a seat", async () => {
    const state = await loadSeatState(async () => ({ status: 502, body: null }), async () => {});
    expect(state.failed).toBe("Context answered 502. Reload to try again.");
  });

  test("the seat read gets more than the mail routes' 8 s", () => {
    expect(SEAT_TIMEOUT_MS).toBeGreaterThan(8_000);
  });
});
