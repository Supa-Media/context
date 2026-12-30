import { useState } from "react";
import { NameStep } from "./steps/NameStep";
import { HeardFieldView, type Answer } from "./steps/HeardChips";
import { nameStatus } from "./name";
import type { OnboardingController } from "./useOnboarding";

/**
 * The handle screen with "How did you hear about us?" above Continue, in a real
 * browser, with no server behind it: `/welcome` needs a session and a
 * deployment. `heard=0` draws it without the question,
 * `heard=<answer>` with that one picked, `state=empty` and `state=taken` the other two states of the name. Gated by `EXPO_PUBLIC_E2E_FIXTURE` at the route, like every
 * fixture.
 */
export function HeardFixture({ heard, state }: { heard?: string; state?: string }) {
  const [name, setName] = useState(state === "empty" ? "" : state === "taken" ? "sam" : "harborsam");
  const status = nameStatus(name, { available: state !== "taken", normalized: name });
  const controller = {
    step: "name",
    shape: {},
    name,
    setName,
    nameStatus: status,
    claiming: false,
    claimFailure: null,
    claim: async () => {},
    canClaim: status.kind === "available",
  } as unknown as OnboardingController;
  return (
    <NameStep
      controller={controller}
      heard={heard === "0" ? null : <HeardFieldView answered={(heard as Answer | undefined) ?? null} onAnswer={async () => true} />}
    />
  );
}
