import { useRef } from "react";
import type { StyleProp, TextStyle, View } from "react-native";
import { Text, useHoverTitle, type TextVariant } from "@context/sdk/screens";

/** One line its place may cut short: a pointer resting on it says all of it. */
export function CutWords({ children, style, variant }: { children: string; style: StyleProp<TextStyle>; variant?: TextVariant }) {
  const node = useRef<View | null>(null);
  useHoverTitle(node, children === "" ? null : children);
  return <Text {...(variant === undefined ? {} : { variant })} style={style} {...({ ref: node } as object)} numberOfLines={1}>{children}</Text>;
}
