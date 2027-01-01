/** The sizes Agent Mail draws in, from the design tokens: a pointer's scale, and a phone's. */

import { useWindowDimensions } from "react-native";
import { densityFor } from "../../../../app/frame";
import { areasType, leading, pointerType, touchType } from "../../../../design/tokens";

export interface MailLook {
  compact: boolean;
  /** Names and one-line rows. */
  row: number;
  /** The quieter line under one. */
  sub: number;
  /** A message's words. */
  body: number;
  bodyLine: number;
  /** Times and section heads. */
  meta: number;
  /** A thread's subject over its messages. */
  title: number;
  /** A square key's side: 44 under a finger. */
  key: number;
  icon: number;
  /** A chat’s row in a list, and the face at its start. */
  chat: number;
  face: number;
  /** Someone’s position beside their name: the scale’s smallest, a clear step under it. */
  seat: number;
}

const POINTER: MailLook = {
  compact: false,
  row: areasType.value,
  sub: pointerType.ui,
  body: pointerType.lede,
  bodyLine: leading(pointerType.lede, 1.47),
  meta: pointerType.meta,
  title: touchType.lede,
  key: 32,
  icon: 16,
  chat: 36,
  face: 24,
  seat: pointerType.meta,
};
const TOUCH: MailLook = {
  compact: true,
  row: touchType.ui,
  sub: areasType.value,
  body: touchType.ui,
  bodyLine: leading(touchType.ui, 1.5),
  meta: pointerType.ui,
  title: touchType.lede,
  key: 44,
  icon: 20,
  chat: 48,
  face: 32,
  seat: pointerType.meta,
};

export function useMailLook(): MailLook {
  return densityFor(useWindowDimensions().width) === "compact" ? TOUCH : POINTER;
}
