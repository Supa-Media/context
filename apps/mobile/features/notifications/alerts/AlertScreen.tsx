import { useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { CONSOLE_ROUTE } from "../../auth/redirect";
import { FlowEnd, FlowWait } from "../../flow/FlowEnd";
import { alertIdFrom, placeOfAlert } from "./alertPlace";
import { useAskPhones } from "./useAskPhones";

/**
 * A tapped alert, on its way to its thread: `/alert/<id>`, replaced by the thread's own address once the gateway says
 * which it is. Where it can't be opened the page says only that, never whose message it was or where.
 */
export function AlertScreen({ id: given }: { id: unknown }) {
  const router = useRouter();
  const ask = useAskPhones();
  const id = alertIdFrom(given);
  const [state, setState] = useState<"waiting" | "gone" | "unsure">(id === null ? "gone" : "waiting");
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (id === null) return setState("gone");
    if (ask === null) return;
    let live = true;
    setState("waiting");
    void placeOfAlert(id, ask).then((place) => {
      if (!live) return;
      if (place.to === "thread") router.replace(place.href as never);
      else setState(place.to);
    });
    return () => {
      live = false;
    };
  }, [ask, id, router, tries]);

  const again = useCallback(() => setTries((count) => count + 1), []);
  const home = { label: "Open Context", onPress: () => router.replace(CONSOLE_ROUTE), testID: "alert-home" };
  if (state === "waiting") return <FlowWait words="Opening your message" testID="alert-opening" />;
  if (state === "gone") return <FlowEnd title="You don't have access to this any more" testID="alert-gone" action={home} />;
  return <FlowEnd title="Your message didn't open" testID="alert-unsure" action={{ label: "Try again", onPress: again, testID: "alert-again" }} second={home} />;
}
