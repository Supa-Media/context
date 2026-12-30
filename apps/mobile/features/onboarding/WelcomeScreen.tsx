import { useEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useLocalSearchParams, Redirect, useRouter } from "expo-router";
import { checkoutOutcomeFrom } from "@context/shared";
import { FlowPage } from "../flow/Flow";
import { useThemedStyles, type Colors } from "../design/theme";
import { browseHref } from "../console/nav";
import { headerLabel, stepTitle, type FlowShape, type StepKey } from "./flow";
import { resolveWelcomeRoute, welcomeNextFrom } from "./route";
import { useOnboarding } from "./useOnboarding";
import { NameStep } from "./steps/NameStep";
import { StorageStep } from "./steps/StorageStep";
import { ForkStep } from "./redesign/ForkStep";
import { ManagedSettling } from "./steps/ManagedSettling";
import { DryRunStep } from "./redesign/DryRunStep";
import { ResumeNotice } from "./ResumeNotice";
import { WelcomeEnd } from "./WelcomeEnd";
import { markResumeAsked } from "./resume";
import { useMessages } from "../messages/MessagesProvider";
import { useMessageSlot } from "../messages/useInAppMessage";

/**
 * `/welcome` — the thirty seconds between "you're signed in" and "your context
 * is connected".
 *
 * Signing in creates an account, not a context. Until a name is claimed there
 * is nothing in the rail, no workspace for a bucket to hang off, and no way to
 * make either from inside the console — so without this screen a new account
 * lands on a dead end that does not look like one.
 *
 * ## The gate
 *
 * `resolveWelcomeRoute` decides whether this screen should run at all, and the
 * `claimed` argument is the part that is easy to get wrong: the instant step 1
 * succeeds, `listMyWorkspaces` reports one context, and a naive "you have a
 * context, go to the console" rule would throw somebody out of step 2 into a
 * console with no bucket. See `route.ts`.
 */
export function WelcomeScreen() {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const params = useLocalSearchParams<{
    resume?: string | string[];
    checkout?: string | string[];
    next?: string | string[];
  }>();
  /*
    Where to go back to at the end, when a link that needs a workspace sent
    somebody here: Tex's texted link (`/texts/<token>`) for a person who
    texted first and has just signed up. See `welcomeHref`.
  */
  const next = welcomeNextFrom(params.next);
  const resumeParam = Array.isArray(params.resume) ? params.resume[0] : params.resume;
  /*
    Back from Stripe. The payment page returns to `/welcome?checkout=…` —
    built by `@context/shared` from the origin recorded on the session row —
    and that has to re-enter the flow rather than be treated as a fresh visit:
    the person has a claimed name and no storage, so the gate below would
    otherwise send them to a console with nothing in it. It is a resume signal
    as much as a result, and it resumes the step it left from.
  */
  const rawCheckout = Array.isArray(params.checkout) ? params.checkout[0] : params.checkout;
  const checkout = checkoutOutcomeFrom(rawCheckout);
  /*
    `resume=storage` is the sign-in gate's (`resume.ts`): an owner whose
    personal workspace never got storage. It re-enters at the fork — the step
    that asks where notes live — rather than at a storage step whose route
    they never chose. `resume=new` enters there too, for somebody who has just
    picked their name on the sign-in page (`afterNamePickedHref`).
  */
  const fromLogin = resumeParam === "storage" && checkout === null;
  const fresh = resumeParam === "new" && checkout === null;
  const resume =
    resumeParam === "structure"
      ? "structure"
      : checkout !== null
        ? "storage"
        : fromLogin || fresh
          ? "fork"
          : undefined;
  const resuming = resume !== undefined;
  const controller = useOnboarding({ resume, checkout });
  /*
    Asked, now that it is on screen — see `resume.ts` and the `(app)` gate —
    on this sign-in and on the account, so another device does not ask again
    within the week.
  */
  const { mark } = useMessages();
  useEffect(() => {
    if (!fromLogin) return;
    markResumeAsked();
    mark({ message: "resume-storage" });
  }, [fromLogin, mark]);
  /*
    These steps are a message in their own right: while somebody is in them,
    nothing else asks for their attention (`features/messages/`). The early-beta
    notice waits for the console.
  */
  useMessageSlot({ id: "first-run", eligible: true, seen: false });

  const decision = resolveWelcomeRoute({
    owned: controller.owned,
    claimed: controller.claimed !== null,
    resuming,
    next,
  });

  if (decision.action === "wait") return <View style={styles.ground} />;
  if (decision.action === "redirect") return <Redirect href={decision.href} />;
  /*
    The end of the run is the console — the canvas's "Take me to the console →"
    — opened on the workspace just made. Or the link that sent somebody here, when one did.
  */
  if (controller.finished) {
    if (next !== null) return <Redirect href={next} />;
    const slug = controller.claimed?.slug;
    const done = slug === undefined ? "/console" : browseHref(slug);
    /*
      A fresh run on the web ends in a first text to Tex when its flag is on
      (`textTex.ts`, `onboarding.text-tex`); a resumed run goes straight back.
      A name picked at sign-in is still a fresh run.
    */
    if (!resuming || fresh) return <WelcomeEnd next={next} done={done} />;
    return <Redirect href={done} />;
  }

  // The username page is the sign-in's own page, with no bar or title of the flow's (Dev2, 2026-12-30).
  if (controller.step === "name") return <NameStep controller={controller} />;

  /*
    No storage question (SUPA-199 step 2): while the fork answers itself, the
    page is the setting-up screen the free start leads to anyway, with its
    title, so nothing flashes a question that is not being asked.
  */
  const quietFork = controller.step === "fork" && controller.forkStage !== "ask";

  return (
    <WelcomeChrome
      step={quietFork ? "storage" : controller.step}
      shape={quietFork ? { route: "managed" } : controller.shape}
      notice={
        fromLogin && (controller.step === "fork" || controller.step === "storage") ? (
          <ResumeNotice
            slug={controller.claimed?.slug ?? null}
            onLater={() => router.replace("/console")}
          />
        ) : null
      }
    >
      <StepBody controller={controller} />
    </WelcomeChrome>
  );
}

/**
 * The page around a step: the bar, the title, the step, which ends with its
 * own buttons (`FlowFoot`).
 *
 * Separated from the screen so the chrome can be rendered — and looked at —
 * without a session or a Convex deployment behind it. The gate above is a pure
 * decision; this is pure presentation; the controller is the only part that
 * needs a backend.
 */
export function WelcomeChrome({
  step,
  shape,
  notice = null,
  children,
}: {
  step: StepKey;
  shape: FlowShape;
  /** Drawn under the title — the resume line, when there is one. */
  notice?: ReactNode;
  children: ReactNode;
}) {
  return (
    <FlowPage title={stepTitle(step, shape)} bar={{ progress: headerLabel(step), progressTestID: "welcome-progress" }}>
      {notice}
      {children}
    </FlowPage>
  );
}

function StepBody({ controller }: { controller: ReturnType<typeof useOnboarding> }) {
  switch (controller.step) {
    // Drawn above, on a page of its own.
    case "name":
      return null;
    case "fork":
      if (controller.forkStage !== "ask") {
        return (
          <ManagedSettling
            state={{ paid: false, free: true, storageReady: false, slow: false }}
            contextName={controller.claimed === null ? "your workspace" : `@${controller.claimed.slug}`}
            onUseOwnStorage={controller.pickOwn}
            onRetry={controller.pickManaged}
          />
        );
      }
      return (
        <ForkStep
          offer={controller.forkOffer}
          starting={controller.startingFree}
          failure={controller.forkFailure}
          onPickManaged={controller.pickManaged}
          onPickBYO={controller.pickOwn}
          onLater={controller.skipStorage}
        />
      );
    case "storage":
      return <StorageStep controller={controller} />;
    case "dryrun":
      // The binding is already `connected` — that is what moved the flow here —
      // so the report has its facts; `null` is only ever a render between
      // subscription ticks, and continuing past it loses nothing.
      return controller.dryRun === null ? null : (
        <DryRunStep {...controller.dryRun} onContinue={controller.finishDryRun} />
      );
  }
}

const makeStyles = (colors: Colors) => StyleSheet.create({ ground: { flex: 1, backgroundColor: colors.noteSheet } });
