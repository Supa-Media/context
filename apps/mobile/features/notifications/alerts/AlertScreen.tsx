import { useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { CONSOLE_ROUTE } from "../../auth/redirect";
import { FlowEnd, FlowWait } from "../../flow/FlowEnd";
import { alertIdFrom, placeOfAlert } from "./alertPlace";
import { useAskPhones } from "./useAskPhones";

/** How long the person's workspaces may take to load before the page says it didn't open, and gives a way on. */
export const LOADS_WITHIN_MS = 10_000;

/**
 * A tapped alert, on its way to its thread: `/alert/<id>`, left for the thread's own address once the gateway says which
 * it is. Where it can't be opened the page says only that, never whose message it was or where.
 */
export function AlertScreen({ id: given }: { id: unknown }) {
  const router = useRouter();
  const ask = useAskPhones();
  const id = alertIdFrom(given);
  const [state, setState] = useState<"waiting" | "gone" | "unsure">(id === null ? "gone" : "waiting");
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (id === null) return setState("gone");
    setState("waiting");
    if (ask === null) {
      const late = setTimeout(() => setState("unsure"), LOADS_WITHIN_MS);
      return () => clearTimeout(late);
    }
    let live = true;
    void placeOfAlert(id, ask).then((place) => {
      if (!live) return;
      // Back to the console underneath, where there is one. `replace` would draw a second over it, and each has its own
      // sender of waiting mail (SUPA-490).
      if (place.to === "thread") router.dismissTo(place.href as never);
      else setState(place.to);
    });
    return () => {
      live = false;
    };
  }, [ask, id, router, tries]);

  const again = useCallback(() => setTries((count) => count + 1), []);
  const home = { label: "Open Context", onPress: () => router.dismissTo(CONSOLE_ROUTE), testID: "alert-home" };
  if (state === "waiting") return <FlowWait words="Opening your message" testID="alert-opening" />;
  if (state === "gone") return <FlowEnd title="You don't have access to this any more" testID="alert-gone" action={home} />;
  return <FlowEnd title="Your message didn't open" testID="alert-unsure" action={{ label: "Try again", onPress: again, testID: "alert-again" }} second={home} />;
}
