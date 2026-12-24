import { NativePlan } from "./NativePlan";
import { STAGING_DATA_WARNING } from "../../../app/StagingNotice";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { useConvex } from "convex/react";
import type { CheckoutOutcome } from "@context/shared";
import type { Id } from "@context/convex/_generated/dataModel";
import { FormError } from "../../../design/components/Input";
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
  unreadablePremiumView,
  usageLine,
  type PremiumView,
} from "./premium";
import { PremiumIncludes } from "./PremiumIncludes";
import { FOUNDING_BLURB, FOUNDING_PRICE_LINE, foundingAtNoCharge } from "./founding";
import { usePremium } from "./usePremium";
import { useArming } from "../../useArming";
import { FreeTierNudge, freeTierUsage } from "./FreeTierNudge";
import { settingsSectionLabel, type SettingsSectionKey } from "../sections";
import { RowButton, RowControls, RowDetail, RowNote, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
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
        returned={returned}
        onOpenStorage={onOpenStorage}
        onDownload={onDownload}
      />
    );
  }
  return (
    <PremiumLive
      workspaceId={workspaceId}
      returned={returned}
      onOpenStorage={onOpenStorage}
      onDownload={onDownload}
    />
  );
}

/** The half that subscribes. Rendered only where there is a client to do it. */
function PremiumLive({
  workspaceId,
  returned,
  onOpenStorage,
  onDownload,
}: {
  workspaceId: string;
  returned: CheckoutOutcome | null;
  onOpenStorage?: () => void;
  onDownload?: () => void;
}) {
  const view = usePremium({ workspaceId: workspaceId as Id<"workspaces"> });
  return (
    <PremiumBody
      view={view}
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
  /** What the return from Stripe said, or `null` for an ordinary visit. */
  returned?: CheckoutOutcome | null;
  slowAfter?: number;
}) {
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
  const settling = returning !== null && returning.working;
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
    <SettingsPage title={settingsSectionLabel("premium")}>
      <SettingsGroup>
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
      {returning === null || returning.working ? null : (
        <SettingsRow icon="card" title={returning.title} value={returning.body} wrap testID="premium-checkout-return" />
      )}

      {status === null ? (
        <SettingsRow icon="card" title="Plan" value={view.loading ? "Loading" : "Couldn't be read just now"} />
      ) : (
        <View testID={settling ? "premium-checkout-return" : undefined} role="status">
          <SettingsRow
            icon="card"
            title={settling ? returning.title : headline}
            value={settling ? "Setting up" : pill?.label}
            testID="premium-title"
          />
          <RowDetail>
            <RowNote>{settling ? returning.body : blurb}</RowNote>
            {status.stagingFreeStorage ? <RowNote>{STAGING_DATA_WARNING}</RowNote> : null}
            {/* Beside the price, the only place it reads as a fact about this price. */}
            {status.stagingFreeStorage || earlyNote === null ? null : <RowNote>{earlyNote}</RowNote>}
            {renewalLine(status) === null ? null : <RowNote>{renewalLine(status)}</RowNote>}
          </RowDetail>
          {founding ? (
            <SettingsRow nested title="Price" value={FOUNDING_PRICE_LINE} valueTestID="premium-founding" />
          ) : state === "free" ? null : (
            <SettingsRow nested title="Price" value={formatPrice(status)} valueTestID="premium-price" />
          )}
          {/* A capped plan already reads "412 of 1,000 notes" above. */}
          {usageLine(status) === null || freeTierUsage(status) !== null ? null : (
            <SettingsRow nested title="Used" value={usageLine(status)} valueTestID="premium-usage" />
          )}
          {migration === null ? null : (
            <SettingsRow
              icon="drive"
              title={migration.title}
              value={migration.percent === undefined ? migration.body : `${migration.percent}% through this step · ${migration.body}`}
              wrap
              testID="managed-storage-migration"
              control={
                migration.failed && migration.canRetry !== false && view.retryManagedStorage !== undefined ? (
                  <RowButton
                    label={working ? "Trying again" : "Try again"}
                    accessibilityLabel="Try the copy again"
                    disabled={working}
                    onPress={() => run(view.retryManagedStorage)}
                    testID="managed-storage-retry"
                  />
                ) : null
              }
            />
          )}
        </View>
      )}
      {status === null ? null : <PremiumIncludes status={status} />}

      {failure === null ? null : <FormError headline={failure} />}
      {session?.status === "failed" ? <FormError headline={describeSessionFailure(session.errorCode)} /> : null}

      {control === "none" ? null : session?.status === "ready" && session.url !== undefined ? (
        <RowDetail>
          {/*
            Two presses, and the second one is the one that leaves. Minting the
            page needs the payment key, which only a scheduled action may open,
            so the URL arrives a beat after the first press — and a navigation
            that happens on its own, seconds after somebody pressed something
            else, is the kind a browser blocks and a person does not trust.
          */}
          <RowButton
            label={
              session.kind === "portal"
                ? "Continue to billing"
                : "Continue to Stripe"
            }
            accessibilityLabel="Open the payment page, which is hosted by Stripe"
            kind="primary"
            onPress={() => leaveTo(session.url!)}
            testID="premium-continue"
          />
        </RowDetail>
      ) : (
        <RowDetail>
          <RowButton
            label={
              working || session?.status === "pending"
                ? "Opening"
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
            kind={control === "manage" ? undefined : "primary"}
            disabled={working || session?.status === "pending"}
            onPress={() =>
              run(control === "manage" ? view.manageBilling : view.upgrade)
            }
            testID={control === "manage" ? "premium-manage" : "premium-upgrade"}
          />
        </RowDetail>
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
        <SettingsRow
          icon="trash"
          title="Delete this test workspace"
          value="Its own bucket and search index only"
          testID="premium-test-cleanup"
          control={
            <RowButton
              label={testCleanup.stage === "working" ? "Deleting" : testCleanup.stage === "armed" ? "Confirm" : "Delete"}
              accessibilityLabel="Delete this unshared production test context and its managed resources"
              tone="danger"
              confirm={testCleanup.stage === "armed"}
              disabled={testCleanup.stage === "working"}
              onPress={testCleanup.press}
              testID="premium-delete-test-workspace"
            />
          }
        />
      ) : null}
      </SettingsGroup>
    </SettingsPage>
  );
}

/**
 * Taking everything, on the plan page: never gated, and never softer on the
 * free plan. The whole promise is what a person deciding about money needs to
 * be able to read, so it is one press away rather than dropped.
 */
function TakeEverything({ onDownload }: { onDownload?: () => void }) {
  const [showHow, setShowHow] = useState(false);
  return (
    <View testID="premium-export-promise">
      <SettingsRow
        icon="archive"
        title="Download everything"
        value="Free on every plan, even after you cancel"
        control={
          <RowControls>
            <RowButton
              label={showHow ? "Close" : "How"}
              expanded={showHow}
              accessibilityLabel={showHow ? "Close how this works" : "How taking your notes works"}
              onPress={() => setShowHow((open) => !open)}
              testID="premium-exit-how"
            />
            {onDownload === undefined ? null : (
              <RowButton
                label="Download"
                accessibilityLabel="Download every note you can open here, as a .zip"
                onPress={onDownload}
                testID="premium-download-all"
              />
            )}
          </RowControls>
        }
      />
      {showHow ? (
        <RowDetail>
          <RowNote>{EXPORT_PROMISE}</RowNote>
        </RowDetail>
      ) : null}
    </View>
  );
}
