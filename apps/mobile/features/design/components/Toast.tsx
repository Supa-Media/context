import { useEffect, useLayoutEffect, useRef, useState, type JSX } from "react";
import { Animated, Easing, Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { arriveAlone, leaveBehind } from "../leaving";
import { motion, space } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { useSeen } from "../useSeen";
import type { QuietIconName } from "./quietIcons";
import { useSharedReducedMotion } from "./Reveal";
import { UndoLine } from "./UndoLine";

/**
 * Transient notices, and the place a completed action goes to be undone.
 *
 * ## What this is not
 *
 * Not how a move is confirmed: the row has already gone from the tree on the
 * press, and comes back if the bucket refuses (`useOnlineMoves`).
 *
 * The toast itself is a line of text, not a card: no surface, border, shadow or
 * radius. Its action is a bold word (`UndoLine`), so a notice does not read as a dialog.
 *
 * A move, a rename and an archive all succeed silently, and "move it back"
 * means finding the file again in a tree it has just left. So the undo is here,
 * on the operations that have an exact inverse. Refusals and failures are the
 * same line (`console/files/quietLines.ts`): nothing is drawn above a note.
 */

export interface ToastSpec {
  id: string;
  message: string;
  tone?: "neutral" | "warn" | "crit";
  /** What pressing the word after the message does: the way back, or another try. */
  undo?: () => void;
  /** That word, when it is not "Undo". */
  action?: string;
  /** The brush drawing in front of the words. */
  icon?: QuietIconName;
  /** Up until whoever put it there takes it down: neither the clock nor its own press does. */
  stays?: boolean;
}

/**
 * How long a toast stays.
 *
 * Eight seconds, deliberately, and it is the undo that sets the number. The
 * usual two-second toast is tuned for a notice nobody has to act on; as an undo
 * window it is theatre. The sequence after a file move is: notice the row moved,
 * read the toast, decide it was wrong, move the pointer, click. Two seconds does
 * not cover *reading it*, so an undo nobody can catch is the same as no undo,
 * except that we told them there was one.
 *
 * Eight is long enough to read, decide and reach, and short enough that a stack
 * of them does not become furniture. Hovering pauses it, so "I am still reading
 * this" is honoured rather than raced. So does a window nobody can see: a line
 * said while somebody is in another tab has its eight seconds when they return.
 */
export const TOAST_MS = 8000;

export function ToastHost({
  toasts,
  onDismiss,
  bottomInset = 0,
  strip = false,
}: {
  toasts: readonly ToastSpec[];
  onDismiss: (id: string) => void;
  /**
   * Chrome the toasts must clear, measured from the bottom of whatever this is
   * mounted inside. Passed in rather than read from the layout tokens here,
   * because which regions exist at a given width is `features/app/frame.ts`'s
   * decision, and a component that guessed would be wrong in exactly the
   * layouts nobody resizes into.
   *
   * **The safe area is not added here.** It is the frame's, the same rule
   * `BottomBar` follows and for the same reason: `AppFrame` pads the toolbar's
   * bottom edge by `max(inset, floatingInset)`, so a host mounted in the editor
   * region is already above both. Adding the inset a second time would float
   * the toasts a home indicator's height clear of the chrome they are meant to
   * sit on.
   */
  bottomInset?: number;
  /**
   * A phone: the line is as wide as the glass and reaches the toolbar, so the
   * list behind ends cleanly at it instead of losing a hole out of a row.
   */
  strip?: boolean;
}): JSX.Element {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  // A narrow desktop still has its explorer. The remaining pane can be too thin for even a short notice.
  const narrow = Platform.OS === "web" && !strip && width > 0 && width < 640;
  return (
    <View
      // `box-none`: the host spans the width, so it must not swallow clicks
      // aimed at the editor underneath. Only the toasts themselves are targets.
      pointerEvents="box-none"
      style={[styles.host, { bottom: strip ? Math.max(0, bottomInset - space.x4) : bottomInset + space.x4 }, narrow && styles.windowLine]}
      testID="toast-host"
    >
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onDismiss={onDismiss} strip={strip} />
      ))}
    </View>
  );
}

function Toast({
  toast,
  onDismiss,
  strip,
}: {
  toast: ToastSpec;
  onDismiss: (id: string) => void;
  strip: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const reduced = useSharedReducedMotion();
  const [paused, setPaused] = useState(false);
  const seen = useSeen();

  /**
   * The timer is budget-based rather than restarted, so hovering *pauses* the
   * dismissal instead of extending or resetting it: an undo window that grew
   * every time the pointer crossed it would keep stale toasts on screen, and
   * one that reset would make a careful reader wait longer than a careless one.
   */
  const remaining = useRef(TOAST_MS);
  const startedAt = useRef(0);

  // New words in the same line (a download getting on) are read from the start.
  useEffect(() => {
    remaining.current = TOAST_MS;
  }, [toast.message]);

  useEffect(() => {
    if (paused || !seen || toast.stays === true) return;
    startedAt.current = Date.now();
    const timer = setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt.current));
    };
  }, [paused, seen, toast.id, toast.message, toast.stays, onDismiss]);

  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      // No fade, no travel: the toast is simply there. The answer is the one
      // the whole app shares, known before a toast is ever shown. Asked per
      // toast it began at "reduced", which drew every toast whole on its
      // first frame, so the arrival below never showed.
      opacity.setValue(1);
      return;
    }
    Animated.timing(opacity, {
      toValue: 1,
      duration: motion.layoutMs,
      easing: Easing.bezier(...motion.easeBezier),
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [reduced, opacity]);

  // It leaves at the quick speed, in a browser, sinking the 8 it rose, while the app carries on (`leaveBehind`).
  // A line arriving where one is still fading takes its place at once, so two are never drawn over each other.
  const line = useRef<View>(null);
  useLayoutEffect(() => {
    arriveAlone("line");
    return () => leaveBehind(line.current, { layer: "line", to: "translateY(8px)" });
  }, []);

  const tone = toast.tone ?? "neutral";

  return (
    <Animated.View
      ref={line}
      style={[
        styles.toast,
        strip && styles.strip,
        { opacity },
        !reduced && {
          transform: [
            { translateY: opacity.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
          ],
        },
      ]}
      // Pointer events cover mouse and pen on web and are inert on a
      // touch-only surface, which is the right split: there is no hover to
      // honour on a phone, and the full eight seconds runs there.
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      // Undo does not go from under the keyboard while it is on it.
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      accessibilityLiveRegion="polite"
      role="status"
      testID={`toast-${toast.id}`}
    >
      <UndoLine
        announce={false}
        whole={!toast.undo && toast.message.length <= 240}
        message={toast.message}
        tone={tone}
        touch={strip}
        {...(toast.icon === undefined ? {} : { icon: toast.icon })}
        {...(toast.action === undefined ? {} : { undoLabel: toast.action })}
        {...(toast.undo
          ? {
              onUndo: () => {
                toast.undo?.();
                if (toast.stays !== true) onDismiss(toast.id);
              },
            }
          : {})}
        undoTestID={`toast-undo-${toast.id}`}
      />
    </Animated.View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  windowLine: { position: "fixed" as never, bottom: space.x4 * 3, zIndex: 100 },
  host: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    gap: space.x2,
  },
  // A line of text, not a card. The page's own colour is the only fill, and it is there so
  // the words stay legible over whatever the editor is showing beneath them;
  // it is sized to the line (the host centres it), so it never becomes a bar.
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.x2,
    maxWidth: 460,
    marginHorizontal: space.x4,
    paddingVertical: space.x2,
    paddingHorizontal: space.x3,
    backgroundColor: colors.noteSheet,
  },
  // Its foot runs under the toolbar, which is drawn over it.
  strip: {
    alignSelf: "stretch",
    justifyContent: "center",
    maxWidth: undefined,
    marginHorizontal: 0,
    paddingHorizontal: space.x4,
    paddingTop: space.x1,
    paddingBottom: space.x1 + space.x4,
  },
});
