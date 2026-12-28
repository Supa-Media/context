/**
 * @jest-environment jsdom
 */

/**
 * THE BOTS LIST ASKS FOR ITS BOTS' STATUSES A FEW AT A TIME.
 *
 * Each row reads its own bot's status, now and every minute. On 2026-12-26 a list of 57 bots sent all 57 in the same
 * second, a busy workspace refused the lot, and it happened again each minute the page was open.
 *
 * Sabotage, confirmed: `rowRun` in `BotsPage.tsx` given `run.status` as it is → "a few at a time" fails; the `reading`
 * check taken out of `useBotRun.ts` → "still out" fails; the `AppState` check taken out → "nobody looks" fails.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { AppState } from "react-native";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No gateway in a test");
  },
}));

import { fewAtOnce } from "../features/console/files/folderPage/areas/fewAtOnce";
import { useBotRun } from "../features/console/files/folderPage/areas/useBotRun";
import type { RunStatus } from "../features/console/files/folderPage/areas/runSetup";
import type { BotRunIO } from "../features/console/files/folderPage/areas/useBotRunIO";
import { CARD, fakeIO, notesWith, page, render, status } from "./botRunner/fixtures";

/** An IO whose statuses wait to be let go, oldest first. */
function held() {
  const waiting: Array<{ bot: string; answer: (status: RunStatus | null) => void }> = [];
  const asked: string[] = [];
  const io: BotRunIO = { ...fakeIO(status("idle", 0)), status: (bot) => (asked.push(bot), new Promise((answer) => waiting.push({ bot, answer }))) };
  return { io, waiting, asked, release: () => act(async () => waiting.shift()!.answer(status("idle", 0))) };
}

let shown: string;
let changed: Array<(state: string) => void>;
beforeEach(() => {
  shown = "active";
  changed = [];
  Object.defineProperty(AppState, "currentState", { configurable: true, get: () => shown });
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_event: string, listener: (state: string) => void) => {
    changed.push(listener);
    return { remove: () => void changed.splice(changed.indexOf(listener), 1) };
  }) as never);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("a long list asks a few at a time, and every bot is asked", async () => {
  const { io, waiting, asked, release } = held();
  const bots = Array.from({ length: 20 }, (_, index) => ({ path: `bots/helper-${index}/about.md`, properties: { ...CARD, holder: `Helper ${index}` } }));
  await page(io, { all: [notesWith(CARD)[0]!, ...bots] });
  expect(asked).toHaveLength(4);
  for (let done = 0; done < 20; done++) {
    expect(waiting.length).toBeLessThanOrEqual(4);
    await release();
  }
  expect(new Set(asked).size).toBe(20);
  expect(asked).toHaveLength(20);
});

test("an ask that fails or throws gives its turn back", async () => {
  const seen: number[] = [];
  const ask = fewAtOnce(async (n: number) => (seen.push(n), n === 1 ? Promise.reject(new Error("refused")) : n), 1);
  const thrown = fewAtOnce((n: number): Promise<number> => {
    if (n === 1) throw new Error("broke");
    return Promise.resolve(n);
  }, 1);
  expect(await Promise.allSettled([ask(1), ask(2), ask(3)])).toMatchObject([{ status: "rejected" }, { value: 2 }, { value: 3 }]);
  expect(seen).toEqual([1, 2, 3]);
  expect(await Promise.allSettled([thrown(1), thrown(2)])).toMatchObject([{ status: "rejected" }, { value: 2 }]);
});

async function watching(io: BotRunIO) {
  // The timer is faked after mounting's own real wait (`render`), so its first tick is a minute from here.
  jest.useFakeTimers({ doNotFake: ["setTimeout"] });
  function Watch() {
    useBotRun(io, "steve-jobs");
    return null;
  }
  await render(createElement(Watch));
}
const minutes = (count: number) => act(async () => void jest.advanceTimersByTime(count * 60_000));

test("a status still out is not asked for again", async () => {
  const { io, asked, release } = held();
  await watching(io);
  await minutes(3);
  expect(asked).toHaveLength(1);
  await release();
  await minutes(1);
  expect(asked).toHaveLength(2);
});

test("nothing is asked while nobody looks, and coming back asks at once", async () => {
  const io = fakeIO(status("idle", 0));
  await watching(io);
  expect(io.calls).toHaveLength(1);
  shown = "background";
  await minutes(5);
  expect(io.calls).toHaveLength(1);
  shown = "active";
  await act(async () => changed.forEach((listener) => listener("active")));
  expect(io.calls).toHaveLength(2);
  // Back again a moment later: what it shows is fresh.
  await act(async () => changed.forEach((listener) => listener("active")));
  expect(io.calls).toHaveLength(2);
});
