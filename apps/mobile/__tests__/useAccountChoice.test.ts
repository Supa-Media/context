/**
 * @jest-environment jsdom
 *
 * A person's own small choices from their own object (`features/access/useAccountChoice.ts`): read from the control
 * plane only for a choice the object has never heard of, carried over once, and never fallen back to.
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
let mockMe: string | null = null;
jest.mock("../features/observability/client", () => ({ observedUserId: () => mockMe, onObservedUserChange: () => () => undefined }));
jest.mock("../features/access/useObjectAccess", () => ({
  useObjectAccess: (_side: string, workspaceId: unknown) => ({ served: true, rows: workspaceId === null ? undefined : mockTopic.rows, run: mockStableRun }),
}));

import { AccessRefusal } from "../features/access/objectAccess";
import { useAccountChoice, type ChoiceName } from "../features/access/useAccountChoice";
import { useAccountAppearanceSync } from "../features/design/useAccountAppearanceSync";
import { appearanceSettledForTests, currentAppearance, resetAppearanceForTests, setAppearance } from "../features/design/appearance";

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
    mockTopic.rows = { workspaceId: "wpA", choices: { appearance: { appearance: "dark", updatedAt: 4 }, devlog: null } };
    const held = await mount("appearance");
    const never = await mount("devlog");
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
    await (await mount("appearance")).close();
    mockOld = 12;
    await (await mount("devlog")).close();
    expect(mockRuns).toEqual([
      ["carry_choice", { name: "appearance", value: null }],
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
});

test("signed out, nothing is asked", async () => {
  const probe = await mount("appearance", false);
  expect(probe.value()).toBeUndefined();
  expect(mockAsked).toEqual([]);
  await probe.close();
});

describe("Light or Dark over it", () => {
  function Sync() {
    useAccountAppearanceSync();
    return null;
  }

  test("a pick goes to the object, and one it couldn't take goes with its next answer, even the same one", async () => {
    mockMe = "u1";
    resetAppearanceForTests({ appearance: "system", account: "u1" });
    mockTopic.rows = { workspaceId: "wpA", choices: { appearance: null } };
    const root = createRoot(document.createElement("div"));
    const draw = () =>
      act(async () => {
        root.render(createElement(Sync));
        await Promise.resolve();
        await appearanceSettledForTests();
      });
    await draw();
    mockRun = async () => Promise.reject(new AccessRefusal("not_served"));
    await setAppearance("dark");
    await appearanceSettledForTests();
    expect(mockRuns).toEqual([]);
    mockRun = async (op, args) => (mockRuns.push([op, args]), 50);
    mockTopic.rows = { workspaceId: "wpA", choices: { appearance: null } };
    await draw();
    expect(mockRuns).toEqual([["set_choice", { name: "appearance", value: { appearance: "dark" } }]]);
    expect(currentAppearance()).toBe("dark");
    await act(async () => root.unmount());
  });
});
