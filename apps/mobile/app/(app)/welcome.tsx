import { WelcomeScreen } from "../../features/onboarding/WelcomeEntry";
import { useMessageSlot } from "../../features/messages/useInAppMessage";

/**
 * `/welcome` — the first run.
 *
 * Under `(app)` because it needs a session, and so a signed-out visitor is sent
 * to `/login` by the group's existing gate rather than by a second copy of that
 * rule here. It is deliberately *not* under `console/`: the console's layout
 * owns the rail, the context switcher, and the storage subscriptions, all of
 * which are about contexts you already have.
 */
export default function WelcomeRoute() {
  /*
    These steps are a message in their own right: while somebody is in them,
    nothing else asks for their attention (`features/messages/`). The early-beta
    notice waits for the console. Claimed here and not in the screen, which
    arrives in its own chunk: a message that got there first would stay on top.
  */
  useMessageSlot({ id: "first-run", eligible: true, seen: false });
  return <WelcomeScreen />;
}
