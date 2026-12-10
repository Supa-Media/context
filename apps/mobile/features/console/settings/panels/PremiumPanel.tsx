import { NativePlan } from "./NativePlan";
import { STAGING_DATA_WARNING } from "../../../app/StagingNotice";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, View } from "react-native";
import { useConvex } from "convex/react";
import type { CheckoutOutcome } from "@context/shared";
import type { Id } from "@context/convex/_generated/dataModel";
import { Button } from "../../../design/components/Button";
import { Card, Row } from "../../../design/components/Card";
import { Hint } from "../../../design/components/Field";
import { FormError, Notice } from "../../../design/components/Input";
import { StatusWords, statusToneOf } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { leaveTo } from "../../../consent/leave";
import { selectedContext, type ConsoleData } from "../../types";
import {
  CHECKOUT_SETTLING_SLOW_MS,
  EARLY_TESTER_PRICE_SHORT,
  EXPORT_PROMISE,
  checkoutReturnCopy,
  demoPremiumView,
  describePremium,
  describeSessionFailure,
  earlyTesterPriceNote,
  formatPrice,
  managedMigrationCopy,
  premiumControl,
  premiumPill,
  premiumStateOf,
  renewalLine,
  type PremiumState,
  unreadablePremiumView,
  usageLine,
  type PremiumView,
} from "./premium";
import { PremiumIncludes } from "./PremiumIncludes";
import { FOUNDING_BLURB, FOUNDING_PRICE_LINE, foundingAtNoCharge } from "./founding";
import { PanelHead } from "./PanelHead";
import { usePremium } from "./usePremium";
import { useArming } from "../../useArming";
import { FreeTierNudge, freeTierUsage } from "./FreeTierNudge";
import type { SettingsSectionKey } from "../sections";
import { downloadEverything } from "../downloadEverything";


/**
 * Premium, in a context's settings.
 *
 * ## What this screen is allowed to say about leaving
 *
 * One sentence, in every state, unqualified: taking your notes with you is
 * free, on both plans, and keeps working after a cancellation
 * (`CLAUDE.md`, non-negotiable #1). It is a constant rather than something
 * computed — see `EXPORT_PROMISE` — and it is drawn in the same place whether
 * this context is paying or not. **Nothing here may gate, dim, defer or upsell
 * it.** That is the one change to this file that would look like a feature and
 * be a different product.
 *
 * This panel states the promise; Settings → Storage owns the actionable
 * managed-to-customer handoff. Keeping the operation with the live binding
 * avoids turning an exit into a Premium entitlement.
 *
 * ## Per context, not per person
 *
 * The subscription hangs off this workspace. That is the first thing
 * the section says, because it is the thing somebody is most likely to get
 * wrong: they will assume upgrading their account upgrades everything they can
 * reach, and it does not.
 *
 * ## Absent rather than disabled
 *
 * Every control comes from `usePremium`, which attaches the mutations only
 * where the server said `canManage`. A member sees the plan and no buttons,
 * and the landing page's demo console sees the same section with nothing
 * behind it — neither is offered a control whose only outcome is a permission
 * error. `premiumControl` is the single place that decides.
 */
export function PremiumPanel({
  data,
  /** Absent is the old one-scroll settings pane; present is the overlay. */
  section,
  /**
   * What the return from Stripe said, handed down from the route.
   *
   * Read where the URL is already read rather than here. A leaf that imports
   * `expo-router` needs a router mocked wherever it is mounted, and this one is
   * mounted in six suites that have no business knowing about navigation —
   * which is exactly what happened when it read the parameter itself.
   */
  returned = null,
  onSelect,
}: {
  data: ConsoleData;
  /** Present when the overlay is showing this one section; it sets the heading's size. */
  section?: SettingsSectionKey;
  returned?: CheckoutOutcome | null;
  /** The overlay's section switch: the free tier's "bring your own" opens Storage. */
  onSelect?: (key: SettingsSectionKey) => void;
}) {
  const onOpenStorage = onSelect === undefined ? undefined : () => onSelect("storage");
  // Absent in the demo: there is no bucket behind it to download.
  const onDownload = data.demo ? undefined : () => downloadEverything(data);
  /*
    `useConvex` returns `undefined` rather than throwing when there is no
    provider in the tree; `useQueries` throws. So the question is asked here,
    once, and the subscribing half is a separate component that is simply not
    rendered when there is nothing to subscribe to — a conditional *component*,
    never a conditional hook.

    Three callers reach this with no client: the landing page's demo console,
    which has no control plane at all; a render harness; and, in principle, a
    browser mid-boot. The first gets a fixture of the free plan, the other two
    get "could not be read just now" — and all three still get the export
    promise, because that sentence is not conditional on anything.
  */
  const client = useConvex();
  const current = selectedContext(data);
  const workspaceId =
    data.demo || client === undefined ? null : (current?.id ?? null);
  if (workspaceId === null) {
    return (
      <PremiumBody
        view={data.demo ? demoPremiumView() : unreadablePremiumView()}
        section={section}
        returned={returned}
        onOpenStorage={onOpenStorage}
        onDownload={onDownload}
      />
    );
  }
  return (
    <PremiumLive
      workspaceId={workspaceId}
      section={section}
      returned={returned}
      onOpenStorage={onOpenStorage}
      onDownload={onDownload}
    />
  );
}

/** The half that subscribes. Rendered only where there is a client to do it. */
function PremiumLive({
  workspaceId,
  section,
  returned,
  onOpenStorage,
  onDownload,
}: {
  workspaceId: string;
  section?: SettingsSectionKey;
  returned: CheckoutOutcome | null;
  onOpenStorage?: () => void;
  onDownload?: () => void;
}) {
  const view = usePremium({ workspaceId: workspaceId as Id<"workspaces"> });
  return (
    <PremiumBody
      view={view}
      section={section}
      returned={returned}
      onOpenStorage={onOpenStorage}
      onDownload={onDownload}
    />
  );
}

/**
 * The section with its data already resolved.
 *
 * Split out so the whole screen can be driven from fixtures — every state, and
 * the states a live console cannot easily be put into — without a Convex
 * provider. `PremiumPanel` is then two lines: read, render.
 */
export function PremiumBody({
  view,
  section,
  returned = null,
  /** Test seam: the settling copy's later wording, without waiting for it. */
  slowAfter = CHECKOUT_SETTLING_SLOW_MS,
  onOpenStorage,
  onDownload,
}: {
  view: PremiumView;
  /** Opens Settings › Storage — the free tier's "bring your own" way out. */
  onOpenStorage?: () => void;
  /** Downloads every note as a .zip. Absent in the demo. */
  onDownload?: () => void;
  section?: SettingsSectionKey;
  /** What the return from Stripe said, or `null` for an ordinary visit. */
  returned?: CheckoutOutcome | null;
  slowAfter?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const testCleanup = useArming(async () => {
    if (view.deleteTestWorkspace !== undefined) {
      await view.deleteTestWorkspace();
    }
  });
  /*
    The settling copy changes once, on a timer, and the timer only runs while
    there is something to wait for. Cleared on unmount and never restarted, so
    a section somebody left open for an hour does not keep a handle alive.
  */
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (returned !== "done") return undefined;
    const handle = setTimeout(() => setSlow(true), slowAfter);
    return () => clearTimeout(handle);
  }, [returned, slowAfter]);

  const run = (action: (() => Promise<void>) | undefined) => {
    if (action === undefined) return;
    setWorking(true);
    setFailure(null);
    void action()
      .catch(() =>
        // Our sentence, never the backend's: a Convex error can carry a
        // function path, and a person reading a billing card is owed the next
        // step instead.
        setFailure(
          "That did not go through. Check your connection and try again.",
        ),
      )
      .finally(() => setWorking(false));
  };

  if (Platform.OS !== "web") return <NativePlan view={view} onOpenStorage={onOpenStorage} onDownload={onDownload} />;

  const status = view.status;
  const state = premiumStateOf(status?.status);
  const copy = describePremium(state, status?.canManage ?? true);
  const pill = premiumPill(state, status?.canManage ?? true);
  const control = premiumControl(view);
  const session = view.session;
  const returning = checkoutReturnCopy(returned, state, { slow });
  const migration = status === null ? null : managedMigrationCopy(status);
  const settling = returning?.working === true;
  // The free plan's card names its price in the heading, so the price row
  // below only repeats it for a plan that has one to hold.
  const headline =
    state === "free" && status !== null ? `Premium · ${formatPrice(status)}` : copy.title;
  // Free is offered the short line. Once a subscription is held, the full
  // promise is what applies.
  // A founder pays nothing, so no price, no held-price promise and no
  // "billed to" sentence: one line saying why, in place of all three.
  const founding = foundingAtNoCharge(status);
  const earlyNote = founding
    ? null
    : state === "free" ? EARLY_TESTER_PRICE_SHORT : earlyTesterPriceNote(state);
  const blurb = founding ? FOUNDING_BLURB : copy.blurb;

  return (
    <View>
      <PanelHead section="premium" sectioned={section !== undefined}>
        {planLede(status, state, settling)}
      </PanelHead>

      <FreeTierNudge
        status={status}
        onLevelUp={view.upgrade === undefined ? undefined : () => run(view.upgrade)}
        onBringOwn={onOpenStorage}
      />

      {/*
        A return that is still settling is drawn *as* the plan, not above it.

        It was a notice over the card first, and looking at it in a browser is
        what killed that: "Payment received — setting up this context" sat
        directly above "This context is on the free plan", two statements about
        somebody's money contradicting each other on one screen. The plan has
        genuinely not changed yet — the webhook decides that — so the honest
        move is to stop asserting the old state while we are telling them the
        new one is coming, rather than to assert both.

        A *cancelled* return is a notice, because "no payment was taken" and
        "you are on the free plan" agree with each other.
      */}
      {returning === null || returning.working ? (
        <></>
      ) : (
        <Notice
          tone={returning.tone}
          style={styles.notice}
          testID="premium-checkout-return"
        >
          <View style={styles.returnText}>
            <Text variant="rowTitle" role="status">
              {returning.title}
            </Text>
            <Text variant="rowSub" style={styles.blurb}>
              {returning.body}
            </Text>
          </View>
        </Notice>
      )}

      {status === null ? (
        <Card>
          <View style={styles.loadingRow}>
            {view.loading ? <ActivityIndicator size="small" /> : null}
            <Text variant="rowSub">
              {view.loading
                ? "Loading…"
                : "What this context pays for could not be read just now."}
            </Text>
          </View>
        </Card>
      ) : (
        <Card
          testID={
            returning?.working === true ? "premium-checkout-return" : undefined
          }
        >
          <View style={styles.head}>
            <View style={styles.headText}>
              <Text variant="rowTitle" testID="premium-title" role="status">
                {returning?.working === true ? returning.title : headline}
              </Text>
              <Text variant="rowSub" style={styles.blurb}>
                {returning?.working === true ? returning.body : blurb}
              </Text>
            </View>
            {returning?.working === true ? (
              <View style={styles.settlingPill}>
                <ActivityIndicator size="small" />
                <StatusWords tone="quiet" variant="pill">Setting up</StatusWords>
              </View>
            ) : pill === null ? null : (
              <StatusWords tone={statusToneOf(pill.tone)} variant="pill">
                {pill.label}
              </StatusWords>
            )}
          </View>

          {status.stagingFreeStorage ? <Notice tone="warn"><Text variant="rowSub">{STAGING_DATA_WARNING}</Text></Notice> : null}
          {founding ? (
            <Row divided style={styles.priceRow}>
              <Text variant="rowSub" testID="premium-founding">
                {FOUNDING_PRICE_LINE}
              </Text>
            </Row>
          ) : state === "free" ? null : (
            <Row divided style={styles.priceRow}>
              <Text variant="rowSub">Price</Text>
              <Text variant="rowTitle" testID="premium-price">
                {formatPrice(status)}
              </Text>
            </Row>
          )}

          {/*
            Directly under the number, because that is the only place it can be
            read as a fact about this price rather than marketing further down
            the page — and absent on `canceled`, where the held-price half of
            it would be a promise about a subscription this context no longer
            has. `earlyTesterPriceNote` is the one place that decides.
          */}
          {status.stagingFreeStorage || earlyNote === null ? null : (
            <Hint style={styles.hint}>
              <Text variant="rowSub">{earlyNote}</Text>
            </Hint>
          )}

          {renewalLine(status) === null ? null : (
            <Hint style={styles.hint}>
              <Text variant="rowSub">{renewalLine(status)}</Text>
            </Hint>
          )}
          {/* A capped plan already reads "412 of 1,000 notes" above the card. */}
          {usageLine(status) === null || freeTierUsage(status) !== null ? null : (
            <Notice style={styles.notice} testID="premium-usage">
              <Text variant="rowSub">{usageLine(status)}</Text>
            </Notice>
          )}
          {migration === null ? null : (
            <Notice
              tone={migration.failed ? "warn" : "neutral"}
              style={styles.notice}
              testID="managed-storage-migration"
            >
              <View style={styles.returnText}>
                <Text variant="rowTitle" role="status">
                  {migration.title}
                </Text>
                <Text variant="rowSub" style={styles.blurb}>
                  {migration.body}
                </Text>
                {migration.percent === undefined ? null : (
                  <Text
                    variant="check"
                    role="status"
                    style={styles.migrationProgress}
                  >
                    {migration.percent}% through this step
                  </Text>
                )}
                {migration.failed &&
                migration.canRetry !== false &&
                view.retryManagedStorage !== undefined ? (
                  <Button
                    label={working ? "Trying again…" : "Try copy again"}
                    variant="mini"
                    disabled={working}
                    onPress={() => run(view.retryManagedStorage)}
                    testID="managed-storage-retry"
                  />
                ) : null}
              </View>
            </Notice>
          )}
        </Card>
      )}

      {status === null ? null : (
        <PremiumIncludes status={status} />
      )}

      {failure === null ? (
        <></>
      ) : (
        <FormError headline={failure} style={styles.notice} />
      )}
      {session?.status === "failed" ? (
        <FormError
          headline={describeSessionFailure(session.errorCode)}
          style={styles.notice}
        />
      ) : (
        <></>
      )}

      {control === "none" ? (
        <></>
      ) : session?.status === "ready" && session.url !== undefined ? (
        <Row style={styles.actions}>
          {/*
            Two presses, and the second one is the one that leaves. Minting the
            page needs the payment key, which only a scheduled action may open,
            so the URL arrives a beat after the first press — and a navigation
            that happens on its own, seconds after somebody pressed something
            else, is the kind a browser blocks and a person does not trust.
          */}
          <Button
            label={
              session.kind === "portal"
                ? "Continue to billing"
                : "Continue to Stripe"
            }
            accessibilityLabel="Open the payment page, which is hosted by Stripe"
            variant="decision"
            trailing={<Text variant="rowSub">↗</Text>}
            onPress={() => leaveTo(session.url!)}
            testID="premium-continue"
          />
        </Row>
      ) : (
        <Row style={styles.actions}>
          <Button
            label={
              working || session?.status === "pending"
                ? "Opening…"
                : control === "manage"
                  ? "Manage billing"
                  : status?.stagingFreeStorage === true
                    ? "Create staging storage"
                    : status?.isTestAccount === true
                    ? "Activate test Premium"
                    : "Upgrade to Premium"
            }
            accessibilityLabel={
              control === "manage"
                ? "Open the billing portal, where the card, invoices and cancellation live"
                : status?.stagingFreeStorage === true
                  ? "Activate selected services on staging without payment"
                  : status?.isTestAccount === true
                  ? "Activate Premium for this test context without a charge"
                  : "Start a subscription for this context"
            }
            variant={control === "manage" ? "mini" : "decision"}
            disabled={working || session?.status === "pending"}
            onPress={() =>
              run(control === "manage" ? view.manageBilling : view.upgrade)
            }
            testID={control === "manage" ? "premium-manage" : "premium-upgrade"}
          />
        </Row>
      )}

      {/*
        THE EXIT, IN EVERY STATE, WITH NOTHING IN FRONT OF IT.

        Not conditional on the plan, not behind a press, not softer on the free
        plan than on Premium, and never phrased as something Premium adds.
        `EXPORT_PROMISE` takes no arguments precisely so this cannot become a
        function of what somebody is paying — see `CLAUDE.md`, non-negotiable
        #1, and the test that walks every state.
      */}
      <TakeEverything onDownload={onDownload} />

      {view.deleteTestWorkspace !== undefined ? (
        <Card testID="premium-test-cleanup">
          <Row style={styles.actions}>
            <View style={styles.testCleanupCopy}>
              <Text variant="rowTitle">Delete this test context</Text>
              <Text variant="rowSub">
                Removes only this unshared test context and its managed bucket
                and search index. Existing contexts and buckets are untouched.
              </Text>
            </View>
            <Button
              label={
                testCleanup.stage === "working"
                  ? "Deleting…"
                  : testCleanup.stage === "armed"
                    ? "Press again to delete"
                    : "Delete test context"
              }
              accessibilityLabel="Delete this unshared production test context and its managed resources"
              variant="danger"
              disabled={testCleanup.stage === "working"}
              onPress={testCleanup.press}
              testID="premium-delete-test-workspace"
            />
          </Row>
        </Card>
      ) : null}
    </View>
  );
}

/**
 * The one line under the plan's name. It says whose plan this is, and it
 * never says "free" while a payment is settling: that is the contradiction
 * the settling copy above was written to avoid.
 */
function planLede(
  status: PremiumView["status"],
  state: PremiumState,
  settling: boolean,
): string | null {
  if (settling) return "Setting up Premium for this workspace.";
  if (status === null) return "What this workspace pays for.";
  switch (state) {
    case "premium":
      // The card's title and pill already say it; a third time read as noise.
      return null;
    case "past_due":
      return "Premium for this workspace is paused.";
    case "canceled":
      return "This workspace is back on the free plan.";
    case "unavailable":
      return "Premium is not available here.";
    default:
      return "This workspace is on the free plan.";
  }
}

/**
 * Taking everything, as a card on the plan page.
 *
 * The short line is the offer. The full promise, including that cancelling
 * never deletes anything, sits behind "How this works" rather than being
 * dropped: it is the part of the exit that a person deciding about money
 * needs to be able to read. Never gated, and not dimmed on the free plan.
 */
function TakeEverything({ onDownload }: { onDownload?: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const [showHow, setShowHow] = useState(false);
  return (
    <Card style={styles.notice} testID="premium-export-promise">
      <Row style={styles.takeEverythingRow}>
        <View style={styles.testCleanupCopy}>
          <Text variant="rowTitle">Download everything</Text>
          <Text variant="rowSub">Free on every plan, even after you cancel</Text>
        </View>
        {onDownload === undefined ? null : (
          <Button
            label="Download"
            accessibilityLabel="Download every note you can open here, as a .zip"
            onPress={onDownload}
            testID="premium-download-all"
          />
        )}
      </Row>
      <View style={styles.hint}>
        <TextLink
          label={showHow ? "Hide details" : "How this works"}
          onPress={() => setShowHow((open) => !open)}
          testID="premium-exit-how"
        />
        {showHow ? (
          <Text variant="rowSub" style={styles.blurb}>
            {EXPORT_PROMISE}
          </Text>
        ) : null}
      </View>
    </Card>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    sectionHead: { marginBottom: 6 },
    head: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
    headText: { flex: 1 },
    blurb: { marginTop: 4 },
    priceRow: {
      marginTop: 12,
      justifyContent: "space-between",
      alignItems: "center",
    },
    hint: { marginTop: 12 },
    notice: { marginTop: 12 },
    migrationProgress: { marginTop: 8 },
    settlingPill: { flexDirection: "row", alignItems: "center", gap: 8 },
    returnText: { flex: 1, minWidth: 0 },
    actions: { marginTop: 12, gap: 8 },
    testCleanupCopy: { flex: 1, minWidth: 0, gap: 4 },
    // No top margin: this is the card's first child, so the margin read as
    // extra padding above "Download everything" and no other card has it.
    takeEverythingRow: { gap: 8 },
    loadingRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      // Referenced so a themed palette change is visible here rather than this
      // being a themed stylesheet that uses nothing themed.
      borderColor: colors.line,
    },
  });
