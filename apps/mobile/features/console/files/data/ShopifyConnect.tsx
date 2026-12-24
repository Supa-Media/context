/**
 * Shopify's one-click in Connect a source: the owner names their store and approves Context's read-only Shopify app
 * on Shopify's own page, in this same tab (a full-page redirect, never a popup). No client ID, no secret. An install
 * already approved on Shopify (`flow.pendingStore`) arrives with its store filled in, and connecting it asks Shopify
 * nothing more. A row under it keeps the other way, the
 * store's own app with its client ID and secret (`ConnectSource.tsx`'s form), and the dialog goes there by itself when
 * this deployment has no Shopify app of its own yet. The calls and the redirect are `shopifySync.ts`'s; this file only
 * draws and hands on.
 */

import { useState } from "react";
import { RowButton, SettingsRow } from "../../settings/rows/SettingsRow";
import { FlowField, FlowGroup } from "../../../flow/Flow";
import { Foot, Problem } from "./connectParts";
import type { ShopifyFlow } from "./shopifySync";

export function ShopifyForm({
  flow,
  onConnected,
  onOwnApp,
  onClose,
}: {
  flow: ShopifyFlow;
  onConnected: () => void;
  /** The store's own app instead, with the address typed so far, and the folder this form already made (if any). */
  onOwnApp: (store: string, made: string | null, why: "asked" | "no-app") => void;
  onClose: () => void;
}) {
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
  const approved = pending !== undefined && store.trim() === pending;
  return (
    <>
      <FlowGroup testID="connect-shopify">
        <SettingsRow icon="shield" title="Read-only, every hour" value="Customers are codes, never names or emails" />
        <FlowField
          label="Store address"
          value={store}
          onChangeText={setStore}
          placeholder="your-store.myshopify.com"
          hint={approved ? "Already approved on Shopify" : "In Shopify: Settings › Domains"}
          autoCapitalize="none"
          autoCorrect={false}
          testID="connect-shopify-store"
        />
        <Problem text={problem} />
        <SettingsRow
          icon="key"
          title="Use your store's own app"
          value="With its client ID and secret"
          control={<RowButton label="Use it" accessibilityLabel="Use your store's own app" disabled={busy} onPress={() => onOwnApp(store.trim(), null, "asked")} testID="connect-shopify-own-app" />}
        />
      </FlowGroup>
      <Foot
        note={busy ? (step === "connecting" ? "Context is connecting your store" : "Shopify's page is opening") : null}
        busy={busy}
        ready={ready}
        label="Connect"
        accessibilityLabel="Connect with Shopify"
        busyLabel={step === "connecting" ? "Connecting…" : "Opening Shopify…"}
        onMake={() => ready && void begin()}
        onClose={onClose}
        testID="connect-shopify-make"
      />
    </>
  );
}
