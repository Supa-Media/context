/** Screenshot-only, never merged: the real ConsoleFrame over the real file browser and a local gateway, made-up data. */
import { useEffect, useMemo } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { ConsoleGrantSessionContext } from "../agent/useConsoleGrant";
import { ConsoleFrame } from "../console/ConsoleFrame";
import { useE2EFixtureConsoleData } from "../console/e2eFixtureData";
import { useFileBrowser } from "../console/files/useFileBrowser";
import type { ConsoleRouter } from "../console/layout/types";
import { routeForPath } from "../console/nav";
import { BrowsePane } from "../console/panes/BrowsePane";
import { PhoneShellForced } from "../console/phoneShell/usePhoneShellState";
import type { ConsoleData } from "../console/types";
import { NO_GATEWAY } from "./phoneShellTex";

const client = {
  action: async (ref: FunctionReference<"action">, args: unknown) => {
    const name = getFunctionName(ref).split(":").at(-1);
    const response = await fetch("http://127.0.0.1:8699/__fixture/action", {
      method: "POST", headers: { "content-type": "application/json", "x-fixture-user": "ana" },
      body: JSON.stringify({ name, args }),
    });
    const value = await response.json();
    if (!response.ok) throw new ConvexError(value);
    return value;
  },
  watchQuery: () => ({ onUpdate: () => () => {}, localQueryResult: () => undefined }),
  query: async () => null,
  mutation: async () => null,
} as unknown as ConvexReactClient;

export function Kept2295Fixture() {
  return (
    <ConvexProvider client={client}>
      <ConsoleGrantSessionContext.Provider value="fixture-ana">
        <PhoneShellForced.Provider value>
          <Inner />
        </PhoneShellForced.Provider>
      </ConsoleGrantSessionContext.Provider>
    </ConvexProvider>
  );
}

function Inner() {
  const router = useRouter();
  const { note } = useLocalSearchParams<{ note?: string }>();
  const demo = useE2EFixtureConsoleData();
  const files = useFileBrowser({ workspaceId: "ws_local_verify", canEdit: true, tier: "team", conditionalWrite: true });
  useEffect(() => { if (note) files.select(note); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { (window as unknown as { fixture: unknown }).fixture = { files }; });
  const still = useMemo<ConsoleRouter>(() => ({ ...router, push: () => {}, replace: () => {}, setParams: () => {} }) as ConsoleRouter, [router]);
  const data: ConsoleData = {
    ...demo,
    demo: false,
    endpoint: NO_GATEWAY,
    referrals: undefined,
    sharedInbox: undefined,
    activity: undefined,
    selectedContextId: "ws_local_verify",
    contexts: [{ id: "ws_local_verify", slug: "harbor-crew", displayName: "Harbor crew", role: "owner", kind: "shared", status: "ok" }],
    viewer: { ...demo.viewer, name: "@ada", initial: "A" },
    storage: { ...demo.storage, noteCount: 4 } as ConsoleData["storage"],
    files,
  };
  const params = { openSettingsSection: null, checkoutReturn: null, connectAgent: null };
  return (
    <ConsoleFrame data={data} route={routeForPath("/console/harbor-crew", { cleanUrls: true })} router={still} params={params}>
      <BrowsePane data={data} />
    </ConsoleFrame>
  );
}
