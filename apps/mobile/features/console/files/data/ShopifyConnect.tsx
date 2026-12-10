/**
 * Shopify's one-click in Connect a source: the owner names their store and approves Context's read-only Shopify app
 * on Shopify's own page, in this same tab (a full-page redirect, never a popup). No client ID, no secret. An install
 * already approved on Shopify (`flow.pendingStore`) arrives with its store filled in, and connecting it asks Shopify
 * nothing more. A link under it keeps the other way, the
 * store's own app with its client ID and secret (`ConnectSource.tsx`'s form), and the dialog goes there by itself when
 * this deployment has no Shopify app of its own yet. The calls and the redirect are `shopifySync.ts`'s; this file only
 * draws and hands on.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { TextField } from "../../../design/components/Input";
import { TextLink } from "../../../design/components/TextLink";
import { Text } from "../../../design/components/Text";
import { pointerType } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { connectStyles, Foot, Problem } from "./ConnectSource";
import { SourceMark } from "./Marks";
import type { ShopifyFlow } from "./shopifySync";

export function ShopifyForm({
  flow,
  folder,
  onConnected,
  onOwnApp,
  onClose,
}: {
  flow: ShopifyFlow;
  /** Where it lands: the Shopify source already here (connecting again approves into it), or the new folder. */
  folder: string;
  onConnected: () => void;
  /** The store's own app instead, with the address typed so far, and the folder this form already made (if any). */
  onOwnApp: (store: string, made: string | null, why: "asked" | "no-app") => void;
  onClose: () => void;
}) {
  const shared = useThemedStyles(connectStyles);
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const pending = flow.pendingStore;
  const [store, setStore] = useState(pending ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // "shopify" while this tab leaves for Shopify's page; "connecting" while an approved install is connected.
  const [step, setStep] = useState<"shopify" | "connecting">("shopify");
  const begin = async () => {
    setBusy(true);
    setStep("shopify");
    setProblem(null);
    const back = await flow.begin(store.trim(), (next) => setStep(next)).catch(() => "That did not work. Try again.");
    // Leaving for Shopify: the page is going, so it stays busy until it has gone.
    if (back !== null && typeof back === "object" && "redirected" in back) return;
    setBusy(false);
    if (back === null) onConnected();
    else if (typeof back === "string") setProblem(back);
    else onOwnApp(store.trim(), back.noApp, "no-app");
  };
  const ready = store.trim() !== "" && !busy;
  return (
    <>
      <View style={shared.way} testID="connect-shopify">
        <SourceMark kind="shopify" size={28} />
        <View style={shared.wayText}>
          <Text style={shared.wayTitle}>Shopify</Text>
          <Text style={shared.wayLine}>Read-only, approved on Shopify's own page</Text>
        </View>
      </View>
      <View style={styles.can}>
        <Text style={styles.canLine}>
          <Text style={{ color: colors.ok }}>✓ </Text>Reads orders and online store sessions
        </Text>
        <Text style={styles.canLine}>
          <Text style={{ color: colors.muted }}>✕ </Text>Can't change products, orders or settings
        </Text>
        <Text style={styles.canLine}>
          <Text style={{ color: colors.muted }}>✕ </Text>Never keeps a customer's name or email: each is a code
        </Text>
      </View>
      <TextField
        label="Store address"
        value={store}
        onChangeText={setStore}
        placeholder="your-store.myshopify.com"
        hint="Settings → Domains shows it, ending in .myshopify.com."
        autoCapitalize="none"
        autoCorrect={false}
        testID="connect-shopify-store"
      />
      <Problem text={problem} />
      <Foot
        lands={
          !busy
            ? pending !== undefined && store.trim() === pending
              ? `Shopify already approved ${pending}. Makes ${folder}/ with orders.csv and traffic.csv here, then syncs every hour. No AI model runs.`
              : `Shopify's page opens here to ask you, then brings you back. Makes ${folder}/ with orders.csv and traffic.csv, then syncs every hour. No AI model runs.`
            : step === "connecting"
              ? "Context is connecting your store."
              : "Opening Shopify…"
        }
        busy={busy}
        ready={ready}
        label="Connect with Shopify"
        busyLabel={step === "connecting" ? "Connecting…" : "Opening Shopify…"}
        onMake={() => ready && void begin()}
        onClose={onClose}
        testID="connect-shopify-make"
      />
      {busy ? null : (
        <View style={styles.otherRow}>
          <TextLink tone="quiet" label="Use your store's own app instead (client ID and secret)" onPress={() => onOwnApp(store.trim(), null, "asked")} testID="connect-shopify-own-app" style={styles.other} />
        </View>
      )}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    can: { gap: 4 },
    canLine: { fontSize: pointerType.meta, lineHeight: 16, color: colors.text },
    otherRow: { alignItems: "flex-end" },
    other: { fontSize: pointerType.meta, lineHeight: 16 },
  });
