import { useEffect, useState } from "react";
import { Keyboard } from "react-native";

/** Somebody is writing: a sideways drag is the text's then. */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const heard = [Keyboard.addListener("keyboardDidShow", () => setUp(true)), Keyboard.addListener("keyboardDidHide", () => setUp(false))];
    return () => heard.forEach((each) => each.remove());
  }, []);
  return up;
}
