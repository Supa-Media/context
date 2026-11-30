/**
 * The Shopify app's URL (`app/data/shopify/install.tsx`, `application_url` in `shopify.app.toml`): where Shopify
 * opens Context after an install from the App Store or a store's admin, and whenever the merchant opens the app there.
 * Shopify's query is checked by the gateway against the app's secret (`apps/mcp/src/data/connect/shopifyInstall.js`),
 * which answers Shopify's approve page; this tab keeps a nonce the install is bound to and goes there full page.
 * Shopify then sends it to `/data/shopify/callback`. Nobody needs to be signed in here.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { CenteredScroll } from "../../../design/components/CenteredScroll";
import { Text } from "../../../design/components/Text";
import { fonts, leading, pointerType as t } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { MCP_ENDPOINT } from "../../placeholderData";
import { goToShopify, newShopifyNonce, rememberShopifyInstall, shopifyLaunchOf, shopifyPublicCalls, type ShopifyPublicCalls } from "./shopifySync";

/** The install's one step: a nonce kept in this tab, the gateway asked, and this tab sent to Shopify. Null once gone, or why not. */
export async function beginShopifyInstall(search: string, deps: { calls: ShopifyPublicCalls; storage?: Storage | null; assign?: (url: string) => void }): Promise<string | null> {
  const query = shopifyLaunchOf(search);
  if (query === null) return "Open Context from your Shopify admin's Apps, or connect Shopify from a workspace's Data page.";
  const nonce = newShopifyNonce();
  rememberShopifyInstall({ nonce }, deps.storage);
  const answer = await deps.calls.install(query, nonce);
  if (typeof answer === "string") return answer;
  goToShopify(answer.url, deps.assign);
  return null;
}

export function ShopifyInstallScreen({ search }: { search?: string }) {
  const styles = useThemedStyles(makeStyles);
  const where = useMemo(() => search ?? (typeof window === "undefined" ? "" : window.location.search), [search]);
  const [problem, setProblem] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void beginShopifyInstall(where, { calls: shopifyPublicCalls({ mcpEndpoint: MCP_ENDPOINT }) }).then(setProblem);
  }, [where]);
  return (
    <View style={styles.ground}>
      <CenteredScroll testID="shopify-install-page">
        <View style={styles.wrap}>
          <Text role="heading" aria-level={1} style={styles.title}>
            {problem === null ? "Opening Shopify" : "Shopify couldn't be opened"}
          </Text>
          <Text variant="heroSub" role="status" style={styles.sub}>
            {problem ?? "Shopify asks you to approve Context's read-only access to your store, then brings you back."}
          </Text>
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
  });
