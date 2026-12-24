/**
 * The page Shopify sends an owner back to (`app/data/shopify/callback.tsx`), in the same tab that left for Shopify's
 * approve page: a full-page redirect both ways, never a popup. It first asks the gateway what the return is
 * (`shopifyPublicCalls.back`), which checks Shopify's signature before anything else:
 *
 * - **Begun in Context**: this tab remembers the workspace and the new source (`SHOPIFY_CONNECT_KEY`); signed in as
 *   that owner, it finishes the connect with the gateway, which checks the state is theirs, fresh and for this store,
 *   and opens the new source in the console. Its first sync runs behind the connect.
 * - **Installed from Shopify**: the gateway already traded the code and holds the token; this tab keeps only the
 *   pending install (`SHOPIFY_INSTALL_KEY`). Signed out, it offers sign-in or sign-up and comes back here. Signed in,
 *   it lists the shared workspaces the person owns; the one picked opens on its Data page, which connects the store.
 *
 * The decisions are `shopifyCallbackStep`'s and `shopifyTargets`' (`shopifySync.ts`), pure, so they are tested
 * without a router.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../../placeholderData";
import { browseHref, noteHref } from "../../nav";
import { dataSyncUrl } from "./dataSync";
import { FlowButton, FlowGroup, FlowPage } from "../../../flow/Flow";
import { FlowEnd, FlowWait } from "../../../flow/FlowEnd";
import { atName } from "../../format";
import { RowButton, SettingsRow } from "../../settings/rows/SettingsRow";
import {
  forgetShopify,
  recalledShopifyConnect,
  recalledShopifyInstall,
  rememberShopifyInstall,
  SHOPIFY_CONNECT_KEY,
  SHOPIFY_INSTALL_KEY,
  shopifyCalls,
  shopifyPublicCalls,
  shopifyCallbackStep,
  shopifyTargets,
  type ShopifyConnectRecord,
} from "./shopifySync";

export const SHOPIFY_CALLBACK_ROUTE = "/data/shopify/callback";

export type ShopifyPhase =
  | { kind: "working"; line: string }
  | { kind: "pending"; store: string }
  | { kind: "problem"; line: string }
  | { kind: "orphan" }
  | { kind: "cancelled" };

export function ShopifyCallbackScreen({ search }: { search?: string }) {
  const router = useRouter();
  const auth = useConvexAuth();
  const mint = useConsoleGrant();
  const workspaces = useQuery(api.functions.workspaces.listMyWorkspaces, auth.isAuthenticated ? {} : "skip");
  const first = useMemo(() => shopifyCallbackStep(search ?? (typeof window === "undefined" ? "" : window.location.search)), [search]);
  const [phase, setPhase] = useState<ShopifyPhase>(first.kind === "ask" ? { kind: "working", line: "Checking Shopify's answer…" } : first.kind === "pending" ? { kind: "pending", store: first.store } : { kind: "cancelled" });
  const [connect, setConnect] = useState<ShopifyConnectRecord | null>(null);
  const asked = useRef(false);
  const finished = useRef(false);
  const [query, setQuery] = useState<string | null>(null);

  // Ask the gateway what this return is, once. An install's code is traded there and never kept here.
  useEffect(() => {
    if (asked.current || first.kind !== "ask") return;
    asked.current = true;
    void shopifyPublicCalls({ mcpEndpoint: MCP_ENDPOINT })
      .back(first.query, first.nonce)
      .then((answer) => {
        // The code is spent or not ours to keep: take it out of the address either way.
        if (typeof window !== "undefined") window.history.replaceState(null, "", SHOPIFY_CALLBACK_ROUTE);
        if (answer === "context") {
          const record = recalledShopifyConnect();
          if (record === null) return setPhase({ kind: "orphan" });
          setConnect(record);
          setQuery(first.query);
          return setPhase({ kind: "working", line: "Connecting your store…" });
        }
        if (typeof answer === "string") {
          forgetShopify(SHOPIFY_INSTALL_KEY);
          return setPhase({ kind: "problem", line: answer });
        }
        rememberShopifyInstall({ pending: answer.pending, store: answer.store });
        setPhase({ kind: "pending", store: answer.store });
      });
  }, [first]);

  // Begun in Context: finished as the signed-in owner, then the new source opens.
  useEffect(() => {
    if (connect === null || query === null || finished.current || auth.isLoading) return;
    if (!auth.isAuthenticated) return setPhase({ kind: "problem", line: "Sign in to Context as the owner who started this, then connect Shopify again from the Data page." });
    const url = dataSyncUrl(MCP_ENDPOINT, connect.slug);
    if (url === null) return setPhase({ kind: "orphan" });
    finished.current = true;
    const calls = shopifyCalls({ url, workspaceId: connect.workspaceId, token: async (refresh) => (await mint({ workspaceId: connect.workspaceId as Id<"workspaces"> }, refresh)).accessToken });
    void calls.finish(query).then((why) => {
      forgetShopify(SHOPIFY_CONNECT_KEY);
      if (why !== null) return setPhase({ kind: "problem", line: why });
      router.replace(noteHref(connect.slug, connect.folder) as never);
    });
  }, [connect, query, auth.isLoading, auth.isAuthenticated, mint, router]);

  const pick = (workspaceId: string, slug: string) => {
    const held = recalledShopifyInstall();
    if (held?.pending === undefined) return setPhase({ kind: "problem", line: "This Shopify install has expired. Open Context again from your Shopify admin." });
    rememberShopifyInstall({ ...held, workspaceId });
    router.replace(browseHref(slug) as never);
  };

  return (
    <ShopifyCallbackBody
      phase={phase}
      signedIn={auth.isLoading ? null : auth.isAuthenticated}
      targets={workspaces === undefined ? null : shopifyTargets(workspaces)}
      onSignIn={() => router.push(`/login?next=${encodeURIComponent(SHOPIFY_CALLBACK_ROUTE)}` as never)}
      onNewWorkspace={() => router.push("/workspace/new" as never)}
      onPick={pick}
    />
  );
}

/** `signedIn` and `targets` are null until they are known. */
export function ShopifyCallbackBody({
  phase,
  signedIn,
  targets,
  onSignIn,
  onNewWorkspace,
  onPick,
}: {
  phase: ShopifyPhase;
  signedIn: boolean | null;
  targets: readonly { workspaceId: string; slug: string; displayName: string }[] | null;
  onSignIn: () => void;
  onNewWorkspace: () => void;
  onPick: (workspaceId: string, slug: string) => void;
}) {
  const testID = "shopify-callback-page";
  if (phase.kind === "working") return <FlowWait words={phase.line} testID={testID} />;
  if (phase.kind !== "pending") {
    return (
      <FlowEnd
        icon="info"
        title={phase.kind === "cancelled" ? "Shopify was not connected" : phase.kind === "orphan" ? "Go back to Context" : "Shopify couldn't be connected"}
        testID={testID}
      >
        {phase.kind === "cancelled"
          ? "Nothing was approved for Context."
          : phase.kind === "orphan"
            ? "This tab doesn't know which workspace started this. Open the Data page and connect Shopify again."
            : phase.line}
      </FlowEnd>
    );
  }
  if (signedIn === null || (signedIn && targets === null)) return <FlowWait words="Finding your workspaces…" testID={testID} />;
  return (
    <FlowPage
      title="Connect your Shopify store"
      testID={testID}
      foot={
        !signedIn ? (
          <FlowButton kind="primary" label="Sign in" accessibilityLabel="Sign in or sign up" onPress={onSignIn} testID="shopify-callback-sign-in" />
        ) : targets?.length === 0 ? (
          <FlowButton kind="primary" label="New workspace" accessibilityLabel="Make a shared workspace" onPress={onNewWorkspace} testID="shopify-callback-new-workspace" />
        ) : undefined
      }
    >
      <FlowGroup>
        <SettingsRow icon="shield" title={phase.store} value="Shopify approved Context to read it" wrap />
        {!signedIn ? (
          <SettingsRow icon="person" title="Sign in to pick its workspace" value="Or sign up, if you're new here" wrap />
        ) : targets?.length === 0 ? (
          <SettingsRow icon="people" title="Make a shared workspace first" value="Only a shared workspace's owner can connect a store. Come back to this page after" wrap />
        ) : null}
      </FlowGroup>
      {signedIn && targets !== null && targets.length > 0 ? (
        <FlowGroup title="Which workspace does it go into?">
          {targets.map((one) => (
            <SettingsRow
              key={one.workspaceId}
              icon="home"
              title={one.displayName}
              value={atName(one.slug)}
              control={
                <RowButton
                  label="Choose"
                  accessibilityLabel={`Choose ${one.displayName}`}
                  onPress={() => onPick(one.workspaceId, one.slug)}
                  testID={`shopify-callback-pick-${one.slug}`}
                />
              }
            />
          ))}
        </FlowGroup>
      ) : null}
    </FlowPage>
  );
}
