import { useRouter } from "expo-router";
import { CONSOLE_ROUTE } from "../auth/redirect";
import { FlowEnd } from "../flow/FlowEnd";

/**
 * A URL that named nothing.
 *
 * ## What it replaces
 *
 * Expo Router's built-in **Unmatched Route** screen, which is a development
 * aid that ships: it prints the path, offers "Go back", and says nothing a
 * person who followed a link from a chat could act on. On 2026-09-03 that is
 * what a `context://note/…` link from ChatGPT rendered on iOS — the app opened,
 * and the first thing the product ever said to somebody arriving from another
 * tool was a routing error.
 *
 * A `+not-found.tsx` at the root replaces it wholesale (`getNavigationConfig`
 * uses the built-in only when the app has not declared one), so this covers
 * every unmatched URL and not only note links: a typo'd path, a link from a
 * version of the app that had a route this one does not, an `https://` link
 * from a self-hoster's domain.
 *
 * ## Why it is a screen and not a redirect
 *
 * Because "we do not know what you asked for" and "here is your console" are
 * different sentences, and silently swapping the second for the first is how
 * somebody concludes their note is gone. The route above this one recovers
 * every URL that *is* a note address; anything reaching here has already failed
 * that, so the honest answer is to say so and offer the one destination that is
 * always meaningful.
 *
 * The path is **not** printed back. It is somebody's note name, it came from
 * outside, and echoing untrusted text into the UI buys nothing here — the
 * person can see their own address bar, and on a phone there is nothing they
 * could do with it.
 */
export function DeadLinkScreen({
  title = "Link not found",
  detail = "It may have been mistyped, or shortened by whatever you followed it from. Nothing has happened to your notes.",
}: {
  /** Three words at most: the headline. */
  title?: string;
  /** One muted line, for the person to act on. */
  detail?: string;
}) {
  const router = useRouter();
  return (
    <FlowEnd icon="link" title={title} testID="dead-link" action={{ label: "Go to your notes", onPress: () => router.replace(CONSOLE_ROUTE), testID: "dead-link-console" }}>
      {detail}
    </FlowEnd>
  );
}
