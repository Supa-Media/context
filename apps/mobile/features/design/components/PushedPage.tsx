/**
 * A full page pushed over the page on a phone, with no bar of its own. First use: the Bots folder's bot chat, its
 * settings, Add a bot and an environment.
 *
 * Each of these used to draw in the folder page's own column, under its header (the folder's name, about and counts)
 * and over its bottom bar ("Search in bots"), so the chat's box sat behind that bar and a chat read as a scrap of a
 * folder (Dev, 2026-12-20: "bot page looks awful"). The chat spec already said it: on a phone a bot's chat opens full
 * screen, pushed, with a back chevron (chat-ui-spec section 1), and guide section 5 says a side panel on a phone is a
 * full page with Back.
 *
 * It draws no bar of its own: what it holds already carries its one way back (the chat's chevron, a panel's "‹ Bots"),
 * so there is never a second. It is a `Modal`, as `Overlay` and `Palette` are, so it covers the folder's chrome on all
 * three platforms; the page under it stays mounted, so its list and scroll are where they were on the way back.
 *
 * In a browser it arrives the way any page does (`PageSlide`; UI guide, section 6): its ground covers the page under it
 * at once and what is on it comes from the right. Going back it is gone at once and the page under it comes from the
 * left (`usePushedOver`). On iOS and Android the platform still slides it up.
 *
 * Two web cases the native `Modal` answers for itself:
 * - **Back.** The browser's Back and the phone's back swipe close the page, as Android's back does (`onRequestClose`),
 *   instead of leaving the Bots folder. A history entry is pushed while the page is open and taken back when it closes.
 * - **The keyboard.** Safari on an iPhone draws the keyboard over the page without shrinking it, so a box pinned to the
 *   foot of a full-height page would sit behind it. On the web the page takes the visual viewport's height and place,
 *   so the chat's box rides on top of the keyboard.
 */

import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { useColors } from "../theme";
import { useReducedMotion } from "../useReducedMotion";
import { modalMotion } from "./ArrivingPage";
import { arriveFrom, pageArrival, PageSlide, SlidingPage, type SlideDirection } from "./PageSlide";
import { useSharedReducedMotion } from "./Reveal";

/** The page under a pushed one, as `PageSlide` is told it. */
const UNDER = "under";

export function PushedPage({
  name,
  children,
  onBack,
  arrives = true,
  level = 0,
  paper = false,
  testID,
}: {
  /** What a screen reader calls the page. */
  name: string;
  children: ReactNode;
  onBack: () => void;
  /** Whether it was opened from the page under it, which `usePushedOver` knows. One that was simply there does not move. */
  arrives?: boolean;
  /** How deep this page is among the ones that take each other's place here: a bot's settings are 1 to its chat's 0. */
  level?: number;
  /** On the note's paper, as a chat is and a bot's panel beside it, so stepping between them never changes shade; else the app's ground. */
  paper?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  // The notch and home bar, which a `Modal` (its own root view) pays itself; none where no provider is mounted.
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0 };
  const reduced = useReducedMotion();
  const viewport = useVisualViewport();
  useBrowserBack(onBack);
  return (
    <Modal aria-label={name} visible {...modalMotion("slide", reduced)} onRequestClose={onBack} testID={testID}>
      {/* The page's own colour, still, under what moves: a page sliding over another shade shows its edge. */}
      <View style={[styles.page, { backgroundColor: paper ? colors.noteSheet : colors.ground }]}>
        {/* Around the page, not on it: the page's own transform is where the keyboard has scrolled it (`viewport`). */}
        <PageSlide
          pageKey={String(level)}
          directionOf={levelDirection}
          after={arrives && Platform.OS === "web" ? UNDER : undefined}
          testID="page-pushed"
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            enabled={Platform.OS !== "web"}
            style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom }, viewport]}
          >
            {children}
          </KeyboardAvoidingView>
        </PageSlide>
      </View>
    </Modal>
  );
}

function levelDirection(from: string, to: string): SlideDirection {
  return from === UNDER || Number(to) > Number(from) ? "forward" : "back";
}

/**
 * For the page a phone pushes others over: it brings that page back from the
 * left when the pushed one closes, and answers whether the one opening now was
 * opened from it (`PushedPage`'s `arrives`). What moves is the whole page the
 * phone is showing (`SlidingPage`), as it is on any other way back.
 *
 * A pushed page closing is not always somebody going back: a window made wider
 * puts the same chat in a side panel, and a link followed from it opens another
 * note altogether. So it is the page under it that arrives, and only when it is
 * what a phone shows next. The same goes for one opening: a chat that was in
 * the side panel, or was open when the page was drawn, was not opened now.
 */
export function usePushedOver(pushed: boolean, phone: boolean): boolean {
  const page = useContext(SlidingPage);
  const { width } = useWindowDimensions();
  const reduced = useSharedReducedMotion();
  const now = !phone ? null : pushed ? "pushed" : "under";
  const was = useRef<typeof now>(null);
  const arrival = useRef(pageArrival(width));
  arrival.current = pageArrival(width);
  const arrives = was.current === "under";
  useLayoutEffect(() => {
    const back = was.current === "pushed" && now === "under";
    was.current = now;
    if (!back || reduced || Platform.OS !== "web") return;
    return arriveFrom(page?.current, -arrival.current.travel, arrival.current.ms);
  }, [now, reduced, page]);
  return arrives;
}

/** Where the visible part of a web page is: its height and how far it has scrolled, null off the web. */
export function visualViewportBox(view: { height: number; offsetTop: number } | null | undefined): ViewStyle | null {
  if (view === null || view === undefined || !(view.height > 0)) return null;
  // Not `flex: 0`: on the web that is a basis of 0%, which wins over the height and drew the page 0 tall.
  return { flexGrow: 0, flexShrink: 0, flexBasis: "auto", height: view.height, transform: [{ translateY: view.offsetTop }] };
}

function currentViewport() {
  return Platform.OS === "web" && typeof window !== "undefined" ? window.visualViewport : null;
}

function useVisualViewport(): ViewStyle | null {
  const [box, setBox] = useState(() => visualViewportBox(currentViewport()));
  useEffect(() => {
    const view = currentViewport();
    if (view === null || view === undefined) return;
    const follow = () => setBox(visualViewportBox(view));
    view.addEventListener("resize", follow);
    view.addEventListener("scroll", follow);
    return () => {
      view.removeEventListener("resize", follow);
      view.removeEventListener("scroll", follow);
    };
  }, []);
  return box;
}

let pageSeq = 0;

/**
 * Go somewhere from a page that is closing. Its own history entry is taken back a moment after it goes, and an address
 * written before that would be the one taken back. At once where no page holds an entry.
 */
export function afterPushedPage(go: () => void): void {
  const held = Platform.OS === "web" && typeof window !== "undefined" && (window.history?.state as { phonePage?: string } | null)?.phonePage;
  if (!held) return go();
  let gone = false;
  const once = () => {
    if (gone) return;
    gone = true;
    window.removeEventListener("popstate", once);
    clearTimeout(late);
    setTimeout(go, 0);
  };
  const late = setTimeout(once, 300);
  window.addEventListener("popstate", once);
}

/**
 * The browser's Back closes the page. One entry is pushed when the page opens; Back pops it and calls `onBack`. When
 * that `onBack` only steps within the page (a bot's settings back to its chat), the page is still open, so the entry
 * is pushed again for the next Back. Closed any other way, the page takes its entry back, so history holds no stray
 * step to the same screen.
 * The router hears of neither step (`features/app/browserSteps.ts`).
 */
export function useBrowserBack(onBack: () => void) {
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined" || typeof window.history?.pushState !== "function") return;
    pageSeq += 1;
    const mark = `pushed-page-${pageSeq}`;
    const ours = () => (window.history.state as { phonePage?: string } | null)?.phonePage === mark;
    const push = () => window.history.pushState({ ...((window.history.state as object | null) ?? {}), phonePage: mark }, "");
    let open = true;
    push();
    const onPop = () => {
      if (ours()) return;
      latest.current();
      setTimeout(() => {
        if (open && !ours()) push();
      }, 0);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      open = false;
      window.removeEventListener("popstate", onPop);
      if (ours()) window.history.back();
    };
  }, []);
}

const styles = StyleSheet.create({
  page: { flex: 1 },
});
