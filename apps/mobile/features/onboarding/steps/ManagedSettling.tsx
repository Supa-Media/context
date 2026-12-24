import { FormError } from "../../design/components/Input";
import { StatusWords } from "../../design/components/StatusWords";
import { RowButton, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { FlowButton, FlowFoot, FlowGroup, FlowNote } from "../../flow/Flow";

/**
 * Back from Stripe, in a first run, while the rest of it happens.
 *
 * ## The three properties this screen is judged on
 *
 * Somebody has just been charged and has nothing yet. So:
 *
 * 1. **It never says "failed".** Nothing has failed. The payment succeeded and
 *    a webhook is on its way; delivery is at-least-once and out of order, so
 *    "not yet" is the ordinary case rather than a fault.
 * 2. **It never spins without a sentence.** A spinner alone is the screen a
 *    person reads as broken, and this is the worst possible moment for that.
 * 3. **It holds the hand-off until storage answers.** Cloudflare may need up to
 *    two minutes to propagate a new key, so leaving early would turn a normal
 *    wait into a red storage screen elsewhere in the app.
 *
 * ## Named steps, not a bar
 *
 * A bar implies a percentage, and there is no honest one here: the wait is a
 * webhook that arrives when it arrives. Naming the steps says what is
 * happening, which is what somebody who has just paid is actually asking.
 *
 * ## Three outcomes, and they are not the same screen
 *
 * **Waiting** is the ordinary case. **Slow** is the same wait once "a few
 * seconds" has stopped being true — different words and the same rows.
 * **Failed** is an answer rather than a wait: the
 * control plane says provisioning will not finish, and the screen says the
 * payment and the notes are safe, that a retry cannot duplicate anything, and
 * offers the free path out.
 *
 * The distinction is load-bearing. Before there was a failure signal this
 * screen could only ever say "still working", so somebody whose bucket was
 * never going to appear sat in front of a spinner until they gave up.
 */
export interface ManagedSettlingState {
  /** The plan has turned active — the webhook landed. */
  paid: boolean;
  stagingFreeStorage?: boolean;
  /**
   * Nothing was charged and nothing is being confirmed (the free start, or any
   * start while Context is free), so no line on this screen may mention a
   * payment.
   */
  free?: boolean;
  /** Storage exists and answers. */
  storageReady: boolean;
  /** Long enough that "a few seconds" has stopped being true. */
  slow: boolean;
  /**
   * Provisioning reported a failure, with our own code for it.
   *
   * Distinct from `slow`: a wait that has gone on too long is a wait, and this
   * is an answer. Before the control plane could tell them apart this screen
   * could only ever say "still working", and somebody whose bucket was never
   * going to appear sat in front of a spinner.
   */
  failure?: { title: string; body: string; canRetry: boolean };
}

export function ManagedSettling({
  state,
  contextName,
  onUseOwnStorage,
  onRetry,
}: {
  state: ManagedSettlingState;
  contextName: string;
  /** The free path out, which is always available and never a punishment. */
  onUseOwnStorage: () => void;
  /** Another go at making the bucket. Safe by construction — see the action. */
  onRetry: () => void;
}) {
  const free = state.free === true;
  // Neither staging nor the free tier charges anything, so neither waits on one.
  const uncharged = free || state.stagingFreeStorage === true;
  const paid = state.paid || free;

  if (state.failure !== undefined) {
    return (
      <>
        <FormError headline={state.failure.title} next={state.failure.body} />
        <FlowGroup>
          <SettingsRow
            icon="key"
            title="Your own bucket instead"
            value={uncharged ? "S3, R2 or any S3-compatible" : "Tell us and we'll stop the subscription"}
            wrap
            control={<RowButton label="Choose" accessibilityLabel="Connect storage I own" onPress={onUseOwnStorage} testID="managed-settling-own" />}
          />
        </FlowGroup>
        {state.failure.canRetry ? (
          <FlowFoot>
            <FlowButton kind="primary" label="Try again" onPress={onRetry} testID="managed-settling-retry" />
          </FlowFoot>
        ) : null}
        {uncharged ? <FlowNote>If it fails twice, get in touch</FlowNote> : null}
      </>
    );
  }

  /*
    Nothing was charged on the free path, so it has no first step to report:
    a "no card" line is a line about money, and Context has none to mention.
  */
  const steps: Array<{ label: string; icon: "card" | "drive" | "folder"; state: "done" | "working" | "waiting" }> = [
    ...(free
      ? []
      : [{
          icon: "card" as const,
          label: state.stagingFreeStorage ? "Free staging storage" : state.paid ? "Payment confirmed" : "Confirming your payment",
          state: (paid ? "done" : "working") as "done" | "working",
        }]),
    {
      icon: "drive",
      label: "Creating your storage",
      state: state.storageReady ? "done" : paid ? "working" : "waiting",
    },
    {
      icon: "folder",
      label: "Laying out your folders",
      state: state.storageReady ? "working" : "waiting",
    },
  ];

  return (
    <>
      <FlowGroup testID="managed-settling-steps">
        {steps.map((step) => (
          <SettingsRow
            key={step.label}
            icon={step.icon}
            title={step.label}
            control={
              step.state === "waiting" ? null : (
                <StatusWords tone={step.state === "done" ? "ok" : "waiting"}>{step.state === "done" ? "Done" : "Working"}</StatusWords>
              )
            }
          />
        ))}
      </FlowGroup>
      <FlowNote testID={state.slow && !uncharged ? "managed-settling-slow" : undefined}>
        {state.slow
          ? `Still working. This can take up to 2 minutes, so keep this page open.${uncharged ? "" : " Your payment is safe."}`
          : `${contextName} opens in a few seconds.`}
      </FlowNote>
    </>
  );
}
