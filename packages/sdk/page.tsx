/**
 * The one way an app draws a page: `<Page>` is told what the page needs and runs its drawing only when all of it is in.
 * The rules of when are in `pageNeeds.ts`.
 *
 * Until then the page that was there stays, not to be pressed. After a second it gives way to the #, which is the only
 * loading state a page has (UI guide, section 7). `drawing` cannot tell that anything was ever missing, so it has no
 * half-loaded state to draw.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Loading } from "@context/sdk/screens";
import { createPageMemory, PageArrival, turn, type Drawn, type Needs, type PageMemory, type Values } from "./pageNeeds";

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
  const kept = memory.read(key) ?? held;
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
      memory.keep(key, keeps);
      mine.current = { key, round: memory.round(), drawn: keeps };
      before.current = { page: drawn, round: memory.round(), key };
    } else if (now.draw === "refused") {
      memory.forget(key);
      mine.current = null;
      before.current = null;
    } else if (stayed === key) before.current = null;
  });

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
      <View ref={place} style={[styles.page, empty && styles.stays]} accessibilityElementsHidden={empty} importantForAccessibility={empty ? "no-hide-descendants" : "auto"}>
        {empty ? stays : drawn}
      </View>
      {empty ? <Loading key={key} words={words} place="pane" style={styles.over} testID={`${name}-page-loading`} /> : null}
    </>
  );
}

const styles = StyleSheet.create({ page: { flexGrow: 1 }, stays: { pointerEvents: "none" }, over: { ...StyleSheet.absoluteFillObject, pointerEvents: "none" } });
