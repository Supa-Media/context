import { describe, expect, test } from "@jest/globals";
import { SEAT_TIMEOUT_MS, loadSeatState } from "../../../../../packages/organization/screens/folder/useSeatIO";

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

  test("never retries a definitive 401 or 403 from the grant", async () => {
    for (const status of [401, 403]) {
      let calls = 0;
      const state = await loadSeatState(async () => { calls += 1; return { status, body: { error: "forbidden" } }; }, async () => {});
      expect(state).toBeNull();
      expect(calls).toBe(1);
    }
  });

  test("gives up after three failures and leaves the bar hidden", async () => {
    let calls = 0;
    const state = await loadSeatState(async () => { calls += 1; return null; }, async () => {});
    expect(state).toBeNull();
    expect(calls).toBe(3);
  });

  test("the seat read gets more than the mail routes' 8 s", () => {
    expect(SEAT_TIMEOUT_MS).toBeGreaterThan(8_000);
  });
});
