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
 * Two web cases the native `Modal` answers for itself:
 * - **Back.** The browser's Back and the phone's back swipe close the page, as Android's back does (`onRequestClose`),
 *   instead of leaving the Bots folder. A history entry is pushed while the page is open and taken back when it closes.
 * - **The keyboard.** Safari on an iPhone draws the keyboard over the page without shrinking it, so a box pinned to the
 *   foot of a full-height page would sit behind it. On the web the page takes the visual viewport's height and place,
 *   so the chat's box rides on top of the keyboard.
 */

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, type ViewStyle } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { useColors } from "../theme";
import { useReducedMotion } from "../useReducedMotion";

export function PushedPage({ name, children, onBack, testID }: { /** What a screen reader calls the page. */ name: string; children: ReactNode; onBack: () => void; testID?: string }) {
  const colors = useColors();
  // The notch and home bar, which a `Modal` (its own root view) pays itself; none where no provider is mounted.
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0 };
  const reduced = useReducedMotion();
  const viewport = useVisualViewport();
  useBrowserBack(onBack);
  return (
    <Modal aria-label={name} visible animationType={reduced ? "none" : "slide"} onRequestClose={onBack} testID={testID}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        enabled={Platform.OS !== "web"}
        style={[styles.page, { backgroundColor: colors.noteSheet, paddingTop: insets.top, paddingBottom: insets.bottom }, viewport]}
      >
        {children}
      </KeyboardAvoidingView>
    </Modal>
  );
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
 * The browser's Back closes the page. One entry is pushed when the page opens; Back pops it and calls `onBack`. When
 * that `onBack` only steps within the page (a bot's settings back to its chat), the page is still open, so the entry
 * is pushed again for the next Back. Closed any other way, the page takes its entry back, so history holds no stray
 * step to the same screen.
 */
function useBrowserBack(onBack: () => void) {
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
