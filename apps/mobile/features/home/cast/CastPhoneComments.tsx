import { StyleSheet, View, type ViewStyle } from "react-native";
import { space } from "../../design/tokens";
import { motion } from "../../design/tokens/motion";
import type { CastComments } from "./castComments";
import { pressedKey } from "./castComments";
import { CastCommentCard } from "./CastCommentCard";
import { CastKeyboard, keyboardHeight } from "./CastKeyboard";

/**
 * A phone's comments, at the foot of Context's window: the latest as a card,
 * the one before it faded behind (`CastCommentCard`), and while a person
 * types one, the keyboard they type it on, coming up from the bottom and
 * pushing the cards up with it (Dev2, 2026-10-01). `keyboard: off` in the
 * script leaves it down.
 *
 * Below the page rather than over it: the window gives up the cards' height
 * while they show, so no card sits on the page's words (Dec 1 UI audit: a
 * card over the pricing page's plan list).
 */
export function CastPhoneComments({
  comments,
  keyboard,
  colors,
  scale = 1,
}: {
  comments: CastComments;
  keyboard: boolean;
  colors?: ReadonlyMap<string, string>;
  scale?: number;
}) {
  const { current, ghost } = comments;
  const typing = keyboard && current?.draft === true;
  const room = typing ? keyboardHeight(scale) : current === null ? 0 : space.x3;
  return (
    <View style={styles.foot} pointerEvents="none">
      {current === null ? null : (
        <View style={styles.cards}>
          {ghost !== null ? <CastCommentCard said={ghost} badge={colors?.get(ghost.who)} ghost /> : null}
          <CastCommentCard said={current} badge={colors?.get(current.who)} />
        </View>
      )}
      <View style={{ height: room, transition: `height ${motion.layoutMs}ms ${motion.ease}` } as ViewStyle} />
      {keyboard ? (
        // Below the window until somebody types, then up from the bottom edge.
        <View
          style={[
            styles.keyboard,
            { transform: typing ? "translateY(0)" : "translateY(100%)", transition: `transform ${motion.layoutMs}ms ${motion.ease}` } as ViewStyle,
          ]}
        >
          <CastKeyboard pressed={typing ? pressedKey(current.text) : null} scale={scale} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // In the window's column, after the page: the page is what gives up the height.
  foot: { position: "relative", flexShrink: 0, overflow: "hidden" },
  // Room above for the cards' shadow, which the foot would otherwise clip.
  cards: { gap: space.x2, paddingHorizontal: space.x3, paddingTop: space.x5, paddingBottom: space.x2 },
  keyboard: { position: "absolute", left: 0, right: 0, bottom: 0 },
});
