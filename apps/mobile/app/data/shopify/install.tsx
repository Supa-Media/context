import { ShopifyInstallScreen } from "../../../features/console/files/data/ShopifyInstallScreen";

/**
 * `/data/shopify/install?shop=...&timestamp=...&host=...&hmac=...`: the Shopify app's URL (`application_url` in
 * `shopify.app.toml`), where Shopify opens Context after an install from the App Store or a store's admin.
 *
 * Not under the `(app)` group: a signed-out merchant arriving from Shopify must reach Shopify's approve page and the
 * callback's sign-in, not be bounced to a bare `/login` that drops Shopify's query.
 */
export default function ShopifyInstallRoute() {
  return <ShopifyInstallScreen />;
}
