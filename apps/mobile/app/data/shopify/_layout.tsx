import { Stack } from "expo-router";
import { useColors } from "../../../features/design/theme";

/**
 * The Shopify app's pages' navigator (`/data/shopify/install`, the app's URL, and `/data/shopify/callback`), and
 * deliberately not a gate: a merchant arriving from Shopify may be signed out, and a bounce to sign-in would drop
 * Shopify's query before the gateway checked it. The callback offers sign-in itself. Same shape as
 * `app/connect/_layout.tsx`.
 */
export default function DataShopifyLayout() {
  const colors = useColors();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.ground } }} />;
}
