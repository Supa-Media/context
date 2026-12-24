/**
 * @jest-environment jsdom
 */

/**
 * The Tex page once computers are no longer lent to group chats (`tex.no-group-lending`, SUPA-367;
 * docs/decisions/app-and-console/one-kind-of-bot.md): group settings have no Machines, and a computer's page has no
 * "Shared with" and no limit on other people's jobs. With the flag off both are drawn as before.
 *
 * Sabotage: `GroupMachines` or `MachinePage` leaving out its flag check → "with the flag on" fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider, type Metrics } from "react-native-safe-area-context";

let mockOn: string[] = [];
jest.mock("../features/flags/useFlag", () => ({
  ...(jest.requireActual("../features/flags/useFlag") as object),
  useFlagWhereConnected: (flag: string) => mockOn.includes(flag),
}));
jest.mock("../features/tex/history/useSeesTurnTiming", () => ({ useSeesTurnTiming: () => false }));
jest.mock("expo-router", () => ({ Redirect: () => null, Stack: () => null, router: { push: () => {} }, useLocalSearchParams: () => ({}) }));

import { TexPageBody, type Place } from "../features/tex/page/TexPageBody";
import { machineFixtureSource } from "../features/tex/page/texMachineFixture";
import { fixtureNow } from "../features/tex/page/texPageFixture";
import { useTexPage } from "../features/tex/page/useTexPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const METRICS: Metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  mockOn = [];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const source = machineFixtureSource("full");
function Harness({ place }: { place: Place }) {
  const page = useTexPage(source, place.chat);
  return createElement(TexPageBody, { source, page, place, go: () => {}, computer: null, openComputer: () => {}, exit: () => {}, now: fixtureNow });
}

async function render(place: Place): Promise<string> {
  await act(async () => {
    root.render(createElement(SafeAreaProvider, { initialMetrics: METRICS }, createElement(Harness, { place })));
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  });
  return container.textContent ?? "";
}

const GROUP: Place = { chat: "g-team", view: "settings" };
const MACHINE: Place = { chat: "me", view: "machine", machine: "m-mbp" };
const drawn = (id: string) => container.querySelector(`[data-testid="${id}"]`) !== null;

describe("computers and group chats", () => {
  test("with the flag off, group settings and a computer's page keep their sharing", async () => {
    await render(GROUP);
    expect(drawn("tex-group-machines")).toBe(true);
    expect(await render(MACHINE)).toContain("Shared with");
    expect(drawn("tex-machine-others-row")).toBe(true);
  });

  test("with the flag on, neither offers it, and the rest of each page stays", async () => {
    mockOn = ["tex.no-group-lending"];
    await render(GROUP);
    expect(drawn("tex-group-machines")).toBe(false);
    expect(drawn("tex-group-people")).toBe(true);
    const machine = await render(MACHINE);
    expect(machine).not.toContain("Shared with");
    expect(drawn("tex-machine-others-row")).toBe(false);
    expect(drawn("tex-machine-rename")).toBe(true);
  });
});
