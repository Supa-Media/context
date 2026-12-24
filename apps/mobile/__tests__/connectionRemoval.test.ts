/**
 * @jest-environment jsdom
 */

/**
 * Remove on a connected app and on a Mac says when it did not get through (`features/console/clients/useRemoval.ts`).
 *
 * Sabotage, each confirmed to fail a case here: swallow the rejection in `useRemoval`; `void` the revoke in
 * `consoleClientsFrom`; drop the server's `removal` from a row; drop the problem line from either list.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexProviderWithAuth } from "convex/react";
import { getFunctionName } from "convex/server";

import { ClientRow } from "../features/console/clients/ClientRow";
import { REMOVAL_FAILED, REMOVING } from "../features/console/clients/useRemoval";
import { consoleClientsFrom } from "../features/console/liveConsole/derive";
import { MachinesCard } from "../features/console/settings/panels/MachinesCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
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
