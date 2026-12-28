import { useRef, type ComponentProps } from "react";
import type { View } from "react-native";
import { useHoverTitle } from "../useHoverTitle";
import { Text } from "./Text";

/** One line of words its row may cut short: a pointer resting on it says all of them. */
export function CutText({ children, ...props }: Omit<ComponentProps<typeof Text>, "children" | "numberOfLines"> & { children: string }) {
  const node = useRef<View | null>(null);
  useHoverTitle(node, children === "" ? null : children);
  return (
    <Text {...props} {...({ ref: node } as object)} numberOfLines={1}>
      {children}
    </Text>
  );
}
