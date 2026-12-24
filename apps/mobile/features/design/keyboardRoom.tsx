/**
 * Room for the keyboard under a page that fills the window, the phone app's half; `keyboardRoom.web.tsx` is the web's.
 * iOS and Android draw the keyboard over the app, so a box at the foot of a page is under the keys.
 * This answers how much of the page they cover, as they start to move, and the page's next layout keeps their pace.
 */

import { useEffect, useState, type RefObject } from "react";
import { LayoutAnimation, Platform, useWindowDimensions, type View } from "react-native";
import { KeyboardEvents } from "react-native-keyboard-controller";

export { KeyboardRoomMade } from "./keyboardRoom.web";

export function useKeyboardRoom(page: RefObject<View | null>): number {
  const [covered, setCovered] = useState(0);
  const { height: windowHeight } = useWindowDimensions();
  useEffect(() => {
    let turn = 0;
    const move = (keyboard: number, duration: number) => {
      const mine = (turn += 1);
      const settle = (next: number) => {
        if (turn !== mine) return;
        if (Platform.OS === "ios" && duration > 0) LayoutAnimation.configureNext({ duration, update: { duration, type: LayoutAnimation.Types.keyboard } });
        setCovered(next);
      };
      if (keyboard <= 0 || page.current === null) return settle(0);
      // Measured, not taken as the keyboard's height: a tablet has a status bar under the page.
      page.current.measureInWindow((_x, top, _width, height) => settle(Math.max(0, Math.round(top + height - (windowHeight - keyboard)))));
    };
    const heard = [
      KeyboardEvents.addListener("keyboardWillShow", ({ height, duration }) => move(height, duration)),
      KeyboardEvents.addListener("keyboardWillHide", ({ duration }) => move(0, duration)),
    ];
    return () => {
      turn = -1;
      heard.forEach((each) => each.remove());
    };
  }, [page, windowHeight]);
  return covered;
}
