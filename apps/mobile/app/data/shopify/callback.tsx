import { ShopifyCallbackScreen } from "../../../features/console/files/data/ShopifyCallbackScreen";

/**
 * `/data/shopify/callback?code=...&hmac=...&shop=...&state=...&timestamp=...`: where Shopify sends a store owner back
 * after approving Context's Shopify app as a data source, in the same tab (a full-page redirect, never a popup).
 *
 * Registered with Shopify as the app's redirect URL (`https://context.lc/data/shopify/callback`), so the path is not
 * ours to rename alone. Not under the `(app)` group: an install begun on Shopify arrives signed out, and this page
 * offers sign-in itself, after the gateway has checked Shopify's answer (`ShopifyCallbackScreen.tsx`).
 */
export default function ShopifyCallbackRoute() {
  return <ShopifyCallbackScreen />;
}
