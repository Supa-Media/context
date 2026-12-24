/**
 * @jest-environment jsdom
 */

/**
 * Remove on a connected app and on a Mac says when it did not get through (`features/console/clients/useRemoval.ts`).
 *
 * Sabotage, each confirmed to fail a case here: swallow the rejection in `useRemoval`; `void` the revoke in
 * `consoleClientsFrom`; drop the server's `removal` from a row; drop the problem line from either list; wait for ever for
 * an answer; keep the button held after giving up on one; let an older press's failure speak for a newer one; keep saying
 * it failed once a held press gets through.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexProviderWithAuth } from "convex/react";
import { getFunctionName } from "convex/server";

import { ClientRow } from "../features/console/clients/ClientRow";
import { ANSWER_MS, REMOVAL_FAILED, REMOVING } from "../features/console/clients/useRemoval";
import { consoleClientsFrom } from "../features/console/liveConsole/derive";
import { MachinesCard } from "../features/console/settings/panels/MachinesCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  jest.useRealTimers();
  act(() => root?.unmount());
  host.remove();
  root = null;
});

function draw(element: unknown) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(element as never));
}
const text = () => host.textContent ?? "";
/** Remove, then Confirm. */
async function removeIt() {
  for (const label of ["Remove", "Confirm"]) {
    const button = [...host.querySelectorAll<HTMLElement>("[role=button],button")].find((node) => node.textContent === label);
    if (button === undefined) throw new Error(`no ${label} button`);
    await act(async () => button.click());
  }
}

type Removal = "removing" | "failing";
const clientFrom = (revoke: () => Promise<unknown>, removal?: Removal) =>
  consoleClientsFrom(
    [{ grantId: "g1", workspaceId: "ws_1", clientId: "claude", clientName: "Claude", scopes: ["context:read"], status: "active", isMine: true, removal }] as never,
    [{ id: "ws_1", slug: "nora" }] as never,
    revoke,
  )[0]!;

const SIGNED_IN = { isLoading: false, isAuthenticated: true, fetchAccessToken: async () => null };
const useSignedIn = () => SIGNED_IN;
function machines(mutation: () => Promise<unknown>, removal?: Removal) {
  const rows = [{ grantId: "m1", name: "Context on Test-Mac", approvedAt: 1, tier: "team", removal }];
  const client = {
    watchQuery: (ref: never) => ({
      onUpdate: () => () => {},
      localQueryResult: () => (getFunctionName(ref) === "functions/authorizations:listMyMachines" ? rows : undefined),
      localQueryLogs: () => undefined,
      journal: () => undefined,
    }),
    mutation,
    setAuth: (_token: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
    clearAuth: () => {},
  };
  return createElement(ConvexProviderWithAuth as never, { client, useAuth: useSignedIn } as never, createElement(MachinesCard));
}

type Draw = (run: () => Promise<unknown>, removal?: Removal) => ReactElement;
const LISTS: [string, Draw][] = [
  ["a connected app", (run, removal) => createElement(ClientRow, { client: clientFrom(run, removal) })],
  ["a Mac", machines],
];
describe.each(LISTS)("%s", (_name, element) => {
  test("a removal that is refused says so, keeps the row and can be pressed again", async () => {
    const run = jest.fn<() => Promise<unknown>>().mockRejectedValue(new Error("refused"));
    draw(element(run));
    expect(text()).not.toContain(REMOVAL_FAILED);
    await removeIt();
    expect(text()).toContain(REMOVAL_FAILED);
    run.mockResolvedValue({ revoked: false, pending: true });
    await removeIt();
    expect(run).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain(REMOVAL_FAILED);
  });

  /** A press Convex is holding because the connection is down: neither answered nor refused until the test says so. */
  function held() {
    const presses: { answer: () => void; refuse: () => void }[] = [];
    const run = () => new Promise<unknown>((resolve, reject) => presses.push({ answer: () => resolve({ revoked: false, pending: true }), refuse: () => reject(new Error("refused")) }));
    return { run, presses };
  }
  const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

  test("a press nobody answers says so within seconds, and pressing again reaches the server", async () => {
    jest.useFakeTimers();
    const { run, presses } = held();
    draw(element(run));
    await removeIt();
    await pass(ANSWER_MS - 1);
    expect(text()).toContain(REMOVING);
    expect(text()).not.toContain(REMOVAL_FAILED);
    await pass(1);
    expect(text()).toContain(REMOVAL_FAILED);
    expect(text()).not.toContain(REMOVING);

    // Again, with the first still held: one more call, and the first one failing later is not the second one's answer.
    await removeIt();
    expect(presses).toHaveLength(2);
    expect(text()).toContain(REMOVING);
    await act(async () => presses[1]!.answer());
    await act(async () => presses[0]!.refuse());
    expect(text()).not.toContain(REMOVAL_FAILED);
    await pass(ANSWER_MS * 2);
    expect(text()).not.toContain(REMOVAL_FAILED);
  });

  test("a held press that gets through after all stops saying it failed", async () => {
    jest.useFakeTimers();
    const { run, presses } = held();
    draw(element(run));
    await removeIt();
    await pass(ANSWER_MS);
    expect(text()).toContain(REMOVAL_FAILED);
    await act(async () => presses[0]!.answer());
    expect(text()).not.toContain(REMOVAL_FAILED);
  });

  test("a removal on its way, or failing on the server, says which", () => {
    draw(element(async () => null, "removing"));
    expect(text()).toContain(REMOVING);
    expect(text()).not.toContain(REMOVAL_FAILED);
    act(() => root!.unmount());
    host.remove();
    draw(element(async () => null, "failing"));
    expect(text()).toContain(REMOVAL_FAILED);
  });
});
