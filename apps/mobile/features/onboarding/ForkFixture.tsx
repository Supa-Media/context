import { WelcomeChrome } from "./WelcomeScreen";
import { ForkStep } from "./redesign/ForkStep";
import { ManagedSettling } from "./steps/ManagedSettling";

/**
 * The screen after the handle, in a real browser, with no server behind it:
 * `/welcome` needs a session and a deployment. `fork=asked` draws "Where
 * should we start you?" as it still draws where nothing can be started for
 * the person (and as everyone saw it before SUPA-199 step 2); the default is
 * what a new person sees now, the free start taken for them. Gated by
 * `EXPO_PUBLIC_E2E_FIXTURE` at the route, like every fixture.
 */
export function ForkFixture({ asked }: { asked: boolean }) {
  if (asked) {
    return (
      <WelcomeChrome step="fork" shape={{}} slug="maya">
        <ForkStep offer={{ kind: "free" }} onPickManaged={() => {}} onPickBYO={() => {}} />
      </WelcomeChrome>
    );
  }
  return (
    <WelcomeChrome step="storage" shape={{ route: "managed" }} slug="maya">
      <ManagedSettling
        state={{ paid: false, free: true, storageReady: false, slow: false }}
        contextName="@maya"
        onUseOwnStorage={() => {}}
        onRetry={() => {}}
      />
    </WelcomeChrome>
  );
}
