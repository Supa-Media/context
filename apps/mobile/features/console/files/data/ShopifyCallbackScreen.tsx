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
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { CenteredScroll } from "../../../design/components/CenteredScroll";
import { Text } from "../../../design/components/Text";
import { fonts, leading, pointerType as t } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../../placeholderData";
import { browseHref, noteHref } from "../../nav";
import { dataSyncUrl } from "./dataSync";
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

type Phase =
  | { kind: "working"; line: string }
  | { kind: "pending"; store: string }
  | { kind: "problem"; line: string }
  | { kind: "orphan" }
  | { kind: "cancelled" };

export function ShopifyCallbackScreen({ search }: { search?: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const router = useRouter();
  const auth = useConvexAuth();
  const mint = useConsoleGrant();
  const workspaces = useQuery(api.functions.workspaces.listMyWorkspaces, auth.isAuthenticated ? {} : "skip");
  const first = useMemo(() => shopifyCallbackStep(search ?? (typeof window === "undefined" ? "" : window.location.search)), [search]);
  const [phase, setPhase] = useState<Phase>(first.kind === "ask" ? { kind: "working", line: "Checking Shopify's answer…" } : first.kind === "pending" ? { kind: "pending", store: first.store } : { kind: "cancelled" });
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

  const targets = shopifyTargets(workspaces);
  const title =
    phase.kind === "pending" ? "Connect your Shopify store" : phase.kind === "working" ? "Connecting Shopify" : phase.kind === "cancelled" ? "Shopify was not connected" : phase.kind === "orphan" ? "Go back to Context" : "Shopify couldn't be connected";
  const line =
    phase.kind === "working"
      ? phase.line
      : phase.kind === "problem"
        ? phase.line
        : phase.kind === "orphan"
          ? "This tab doesn't know which workspace started this. Open the Data page and connect Shopify again."
          : phase.kind === "cancelled"
            ? "Nothing was approved for Context."
            : !auth.isAuthenticated
              ? `Shopify approved Context for ${phase.store}. Sign in to Context, or sign up, to pick the workspace it goes into.`
              : workspaces === undefined
                ? `Shopify approved Context for ${phase.store}. Finding your workspaces…`
                : targets.length === 0
                  ? `Shopify approved Context for ${phase.store}. Only a shared workspace's owner can connect a store, and you own none yet: make one, then come back to this page.`
                  : `Shopify approved Context for ${phase.store}. Pick the workspace it goes into; its Data page connects it, read-only.`;
  return (
    <View style={styles.ground}>
      <CenteredScroll testID="shopify-callback-page">
        <View style={styles.wrap}>
          <Text role="heading" aria-level={1} style={styles.title}>
            {title}
          </Text>
          <Text variant="heroSub" role="status" style={styles.sub}>
            {line}
          </Text>
          {phase.kind === "pending" && !auth.isLoading && !auth.isAuthenticated ? (
            <Pressable accessibilityRole="link" onPress={() => router.push(`/login?next=${encodeURIComponent(SHOPIFY_CALLBACK_ROUTE)}` as never)} testID="shopify-callback-sign-in">
              <Text style={[styles.action, { color: colors.text }]}>Sign in or sign up</Text>
            </Pressable>
          ) : null}
          {phase.kind === "pending" && auth.isAuthenticated && workspaces !== undefined && targets.length === 0 ? (
            <Pressable accessibilityRole="link" onPress={() => router.push("/workspace/new" as never)} testID="shopify-callback-new-workspace">
              <Text style={[styles.action, { color: colors.text }]}>Make a shared workspace</Text>
            </Pressable>
          ) : null}
          {phase.kind === "pending" && auth.isAuthenticated
            ? targets.map((one) => (
                <Pressable key={one.workspaceId} accessibilityRole="button" onPress={() => pick(one.workspaceId, one.slug)} testID={`shopify-callback-pick-${one.slug}`}>
                  <Text style={[styles.action, { color: colors.text }]}>{one.displayName}</Text>
                </Pressable>
              ))
            : null}
        </View>
      </CenteredScroll>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    wrap: { width: "100%", maxWidth: 520, marginHorizontal: "auto", paddingHorizontal: 28, paddingVertical: 56 },
    title: { fontFamily: fonts.display, fontWeight: "500", color: colors.text, fontSize: t.title, lineHeight: leading(t.title, 1.1) },
    sub: { marginTop: 14, fontSize: t.body, lineHeight: leading(t.body, 1.55) },
    action: { marginTop: 18, fontSize: t.body, lineHeight: leading(t.body, 1.4), textDecorationLine: "underline" },
  });
