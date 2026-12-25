import type { ViewStyle } from "react-native";

/** What a piece of glass is told: how round it is, and how much it blurs. */
export interface GlassProps {
  radius: number;
  /** The bar over a list blurs more than a key over a corner. */
  deep?: boolean;
  /** The fall under it, from the theme's shadows. */
  shadow?: string;
}

/** It lies behind what it carries and takes no press. */
export const GLASS_FILL: ViewStyle = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 };
