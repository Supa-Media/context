/**
 * The one way an app draws a page: `<Page>` is told what the page needs and runs its drawing only when all of it is in.
 * The rules of when are in `pageNeeds.ts`.
 *
 * Until then the page that was there stays, not to be pressed. After a second it gives way to the #, which is the only
 * loading state a page has (UI guide, section 7). `drawing` cannot tell that anything was ever missing, so it has no
 * half-loaded state to draw.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { layout, Loading } from "@context/sdk/screens";
import { answered, createPageMemory, PageArrival, turn, unanswered, type Drawn, type Needs, type PageMemory, type Values } from "./pageNeeds";

export { answered, createPageMemory, refused, unanswered, type Need, type Needs, type PageMemory, type Values } from "./pageNeeds";

const Memory = createContext<PageMemory | null>(null);
/** Put around an app's pages by the host, with a new memory for each person and session. */
export const PageMemoryProvider = Memory.Provider;

/** How long the page before stays while the next one is read. */
export const STAY_MS = 1_000;
/** How long a page waits for an answer before it draws without the ones that say what to draw then. */
export const LATE_MS = 2_500;

export function Page<const N extends Needs>({
  name,
  of,
  as = "",
  needs,
  words,
  refused = null,
  remembered = true,
  fills = false,
  head = null,
  children,
}: {
  /** What page this is: "home". */
  name: string;
  /** Whose: everything that makes this page's answers its own, as the workspace and the folder. */
  of: string;
  /** The reader's clearance there. What was drawn for another one is not drawn again, and not left standing. */
  as?: string;
  needs: N;
  /** What is happening, for a screen reader: "Opening Home". */
  words: string;
  /** What to draw when the reader may not see it. */
  refused?: ReactNode;
  /** False for a page whose answers are of no use to another mount, as one drawn from elements is. */
  remembered?: boolean;
  /** For a page that scrolls inside itself: it is as tall as its place, never as its contents. */
  fills?: boolean;
  /** What the page has whatever its answers are, as its title and the way out: drawn over the # until it draws its own. */
  head?: ReactNode;
  children: (values: Values<N>) => ReactElement | null;
}): ReactElement {
  const own = useRef<PageMemory | null>(null);
  const shared = useContext(Memory);
  const memory = shared ?? (own.current ??= createPageMemory());
  const key = JSON.stringify([name, of]);

  // Both are for one page: another one starts its own wait.
  const [late, setLate] = useState<string | null>(null);
  const [stayed, setStayed] = useState<string | null>(null);
  // What it drew is its own as well as the memory's, which keeps nothing once a session is over: without it a page that
  // drew late would be put back to waiting, over and over.
  const mine = useRef<{ key: string; round: number; drawn: Drawn } | null>(null);
  const held = mine.current?.key === key && mine.current.round === memory.round() ? mine.current.drawn : null;
  const kept = (remembered ? memory.read(key) : null) ?? held;
  const last = (kept?.as === as ? kept : null) as Drawn<Values<N>> | null;
  const now = turn(needs, last, late === key);
  const waits = now.draw === "waiting" || (now.draw === "page" && now.held);
  useEffect(() => {
    if (!waits) return setLate((was) => (was === key ? null : was));
    const timer = setTimeout(() => setLate(key), LATE_MS);
    return () => clearTimeout(timer);
  }, [waits, key]);
  const empty = now.draw === "waiting";
  useEffect(() => {
    if (!empty) return setStayed(null);
    const timer = setTimeout(() => setStayed(key), STAY_MS);
    return () => clearTimeout(timer);
  }, [empty, key]);

  // The page as it was last drawn. The element, not its values: drawn again, it would be under the next one's name.
  const before = useRef<{ page: ReactElement | null; round: number; key: string } | null>(null);
  const drawn = now.draw === "page" ? children(now.drawn.values) : null;
  useLayoutEffect(() => {
    if (now.draw === "page") {
      const keeps = { ...now.drawn, as };
      if (remembered) memory.keep(key, keeps);
      mine.current = { key, round: memory.round(), drawn: keeps };
      before.current = { page: drawn, round: memory.round(), key };
    } else if (now.draw === "refused") {
      memory.forget(key);
      mine.current = null;
      before.current = null;
      // Waiting again after it drew is for another clearance: what it drew for the last one stands under no page.
    } else if (stayed === key || before.current?.key === key) before.current = null;
  });

  const tall = useScrolledHeight();
  const arrival = useContext(PageArrival);
  useLayoutEffect(() => {
    if (!empty) return undefined;
    const over = [memory.waits(), arrival?.waits()];
    return () => over.forEach((each) => each?.());
  }, [empty, memory, arrival]);
  // React Native Web passes on neither of the two below, and only `inert` keeps the Tab key out.
  const place = useRef<View | null>(null);
  useLayoutEffect(() => {
    if (Platform.OS === "web") (place.current as unknown as HTMLElement | null)?.toggleAttribute("inert", empty);
  }, [empty]);

  if (now.draw === "refused") return <>{refused}</>;
  const stays = empty && stayed !== key && before.current?.round === memory.round() && before.current.key !== key ? before.current.page : null;
  return (
    <>
      {/* One place for the page and the one that stays, so staying is not drawing it again. */}
      <View ref={place} style={[fills ? styles.fills : styles.page, empty && styles.stays, empty && !fills && { minHeight: tall }]} accessibilityElementsHidden={empty} importantForAccessibility={empty ? "no-hide-descendants" : "auto"}>
        {empty ? stays : drawn}
      </View>
      {empty && stays === null && head !== null ? <View style={styles.head}>{head}</View> : null}
      {empty ? <Loading key={key} words={words} place="pane" style={styles.over} testID={`${name}-page-loading`} /> : null}
    </>
  );
}

/**
 * A page in a scroller has no height while it is empty, and its # would sit at the top. This is the screen less a bar at
 * each end of it, so the # is in the middle, where a page that fills its place has it.
 */
const useScrolledHeight = () => Math.max(240, useWindowDimensions().height - 2 * layout.phoneTopBar);

/**
 * A page that was written before `Page`, with reads of its own all through its drawing: it says when everything is in
 * (`whole`), and is drawn then. What it drew is not kept for the next mount, as its buttons would do nothing there.
 *
 * Only the first draw waits. What a person does after it, as picking another view, answers at once.
 *
 * `enough` is that what there is can stand for the page once it has waited a while, as with no connection. Without it
 * the # stays, rather than give way to a page with the same # in the middle of it.
 */
export function WholePage({ name, of, as = "", whole, enough = true, words, fills = false, head = null, children }: { name: string; of: string; as?: string; whole: boolean; enough?: boolean; words: string; fills?: boolean; head?: ReactNode; children: ReactElement | null }): ReactElement {
  const key = JSON.stringify([name, of, as]);
  // Whole once, or drawn late with what there was: from then on it is the page's own, and never an older drawing of it.
  const begun = useRef<string | null>(null);
  if (whole) begun.current = key;
  const page = begun.current === key ? answered(children) : enough ? unanswered(children) : unanswered<ReactElement | null>();
  return <Page name={name} of={of} as={as} needs={{ page }} words={words} remembered={false} fills={fills} head={head}>{(values) => ((begun.current = key), values.page)}</Page>;
}

/**
 * Where a page will be, while something other than `<Page>` is bringing it: its code, or a note's words into the editor.
 * Quiet, then the #, and what would slide it in waits for it (`PageSlide` in the host).
 */
export function PageWaiting({ words, scrolled = false, testID }: { words: string; /** Drawn in a scroller, which gives it no height. */ scrolled?: boolean; testID?: string }): ReactElement {
  const tall = useScrolledHeight();
  const memory = useContext(Memory);
  const arrival = useContext(PageArrival);
  useLayoutEffect(() => {
    const over = [memory?.waits(), arrival?.waits()];
    return () => over.forEach((each) => each?.());
  }, [memory, arrival]);
  return <Loading words={words} place="pane" {...(scrolled ? { style: { minHeight: tall } } : {})} {...(testID === undefined ? {} : { testID })} />;
}

const styles = StyleSheet.create({ page: { flexGrow: 1 }, fills: { flex: 1, minHeight: 0 }, head: { position: "absolute", top: 0, left: 0, right: 0 }, stays: { pointerEvents: "none" }, over: { ...StyleSheet.absoluteFillObject, pointerEvents: "none" } });
