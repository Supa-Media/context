/**
 * @jest-environment jsdom
 *
 * A person's own small choices from their own object (`features/access/useAccountChoice.ts`): read from the control
 * plane only for a choice the object has never heard of, carried over once, and never fallen back to. And the spelling
 * changes that wait while the account can't be reached (`features/console/files/spelling/heldWrites.ts`).
 */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

let mockAsked: string[] = [];
let mockOld: unknown;
let mockTopic: { rows: unknown };
let mockListed: unknown;
const mockRuns: Array<[string, Record<string, unknown>]> = [];
let mockRun = async (op: string, args: Record<string, unknown>): Promise<unknown> => void mockRuns.push([op, args]);
const mockStableRun = (op: string, args: Record<string, unknown>) => mockRun(op, args);

jest.mock("convex/react", () => {
  const { getFunctionName } = jest.requireActual<typeof import("convex/server")>("convex/server");
  return {
    useQueries: (spec: Record<string, { query: never }>) => {
      const out: Record<string, unknown> = {};
      for (const [key, { query }] of Object.entries(spec)) {
        const name = getFunctionName(query);
        if (!name.endsWith(":listMyWorkspaces")) mockAsked.push(name);
        out[key] = name.endsWith(":listMyWorkspaces") ? mockListed : mockOld;
      }
      return out;
    },
  };
});
jest.mock("../features/access/useObjectAccess", () => ({
  useObjectAccess: (_side: string, workspaceId: unknown) => ({ served: true, rows: workspaceId === null ? undefined : mockTopic.rows, run: mockStableRun }),
}));

import { AccessRefusal } from "../features/access/objectAccess";
import { carryCalls, useAccountChoice, type ChoiceName } from "../features/access/useAccountChoice";
import { heldWrites } from "../features/console/files/spelling/heldWrites";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function mount(name: ChoiceName, signedIn = true) {
  let value: unknown = "unset";
  function Probe() {
    value = useAccountChoice(name, signedIn).value;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const draw = () => act(async () => root.render(createElement(Probe)));
  await draw();
  return { value: () => value, draw, close: () => act(async () => root.unmount()) };
}

beforeEach(() => {
  mockAsked = [];
  mockOld = undefined;
  mockTopic = { rows: undefined };
  mockListed = [{ workspaceId: "wsTeam", kind: "shared", role: "owner" }, { workspaceId: "wpA", kind: "personal", role: "owner" }];
  mockRuns.length = 0;
  mockRun = async (op, args) => void mockRuns.push([op, args]);
});

describe("a choice the object holds", () => {
  test("is read there, and the control plane is never asked", async () => {
    mockTopic.rows = { workspaceId: "wpA", choices: { appearance: { appearance: "dark", updatedAt: 4 }, telemetry: null } };
    const held = await mount("appearance");
    const never = await mount("telemetry");
    expect(held.value()).toEqual({ appearance: "dark", updatedAt: 4 });
    expect(never.value()).toBeNull();
    expect(mockAsked).toEqual([]);
    expect(mockRuns).toEqual([]);
    await held.close();
    await never.close();
  });

  test("is not known while the object hasn't answered, or answered for another person, and nothing is asked instead", async () => {
    const probe = await mount("appearance");
    expect(probe.value()).toBeUndefined();
    mockTopic.rows = { workspaceId: "wpBob", choices: { appearance: { appearance: "dark", updatedAt: 4 } } };
    await probe.draw();
    expect(probe.value()).toBeUndefined();
    expect(mockAsked).toEqual([]);
    await probe.close();
  });
});

describe("a choice the object has never heard of", () => {
  test("is read from the control plane, carried, and not known until the object has it", async () => {
    mockTopic.rows = { workspaceId: "wpA", choices: {} };
    mockOld = { appearance: "dark", updatedAt: 4 };
    const probe = await mount("appearance");
    expect(mockAsked.length).toBeGreaterThan(0);
    expect(mockRuns).toEqual([["carry_choice", { name: "appearance", value: mockOld }]]);
    expect(probe.value()).toBeUndefined();
    await probe.close();
  });

  test("carries that the person never chose, and the week read with no clock of its own", async () => {
    mockTopic.rows = { workspaceId: "wpA", choices: {} };
    mockOld = null;
    await (await mount("telemetry")).close();
    mockOld = 12;
    await (await mount("devlog")).close();
    expect(mockRuns).toEqual([
      ["carry_choice", { name: "telemetry", value: null }],
      ["carry_choice", { name: "devlog", value: { week: 12, updatedAt: 0 } }],
    ]);
  });

  test("is not carried when the control plane's answer failed, and is tried again with the object's next answer", async () => {
    mockTopic.rows = { workspaceId: "wpA", choices: {} };
    mockOld = new Error("down");
    const probe = await mount("appearance");
    expect(mockRuns).toEqual([]);
    mockOld = null;
    mockRun = async () => Promise.reject(new AccessRefusal("not_served"));
    await probe.draw();
    mockRun = async (op, args) => void mockRuns.push([op, args]);
    mockTopic.rows = { workspaceId: "wpA", choices: {} };
    await probe.draw();
    expect(mockRuns).toHaveLength(1);
    await probe.close();
  });

  test("a long word list goes in parts, and only the last says it is done", () => {
    const words = Array.from({ length: 320 }, (_, n) => `w${n}`);
    const calls = carryCalls("spelling", { enabled: true, words });
    expect(calls.map((call) => (call.value as { words: string[] }).words.length)).toEqual([150, 150, 20]);
    expect(calls.map((call) => (call.value as { more?: boolean }).more)).toEqual([true, true, undefined]);
    expect(calls.flatMap((call) => (call.value as { words: string[] }).words)).toEqual(words);
  });
});

test("signed out, nothing is asked", async () => {
  const probe = await mount("appearance", false);
  expect(probe.value()).toBeUndefined();
  expect(mockAsked).toEqual([]);
  await probe.close();
});

describe("spelling changes made while the account can't be reached", () => {
  const word = (each: string) => ({ op: "learn_word", args: { word: each } });

  test("wait, and go in order once it can", async () => {
    const sent: unknown[] = [];
    let up = false;
    const run = async (_op: string, args: Record<string, unknown>) => {
      if (!up) throw new AccessRefusal("not_served");
      sent.push(args.word);
    };
    const writes = heldWrites();
    await writes.add(word("one"), run);
    await writes.add(word("two"), run);
    expect(writes.waiting()).toBe(2);
    expect(await writes.send(run)).toBe(false);
    up = true;
    expect(await writes.send(run)).toBe(true);
    expect(sent).toEqual(["one", "two"]);
    expect(writes.waiting()).toBe(0);
  });

  test("one the account refuses is dropped, and doesn't hold up the next", async () => {
    const sent: unknown[] = [];
    const run = async (_op: string, args: Record<string, unknown>) => {
      if (args.word === "bad one") throw new AccessRefusal("bad_word");
      sent.push(args.word);
    };
    const writes = heldWrites();
    await Promise.all([writes.add(word("bad one"), run), writes.add(word("good"), run)]);
    expect(sent).toEqual(["good"]);
    expect(writes.waiting()).toBe(0);
  });
});
