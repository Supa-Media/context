/**
 * The apps an owner connects once for the whole workspace, each with the read-only key it takes, the one dataset it
 * keeps in its source folder (GitHub, Meta and Search Console keep three, Shopify two and PostHog four, their `sets`), and how a run reads it
 * (`docs/decisions/data-and-metrics.md`). GitHub is connected by installing the deployment's App, not with a pasted key.
 */

import { GITHUB_SOURCE, readGithub } from "./github.js";
import { checkGithubInstall } from "./githubApp.js";
import { CLOUDFLARE_DAYS, CLOUDFLARE_SOURCE, checkCloudflareToken, fetchCloudflareRows } from "./cloudflare.js";
import { POSTHOG_SOURCE, checkPosthogKey, readPosthog } from "./posthog.js";
import { SHOPIFY_SOURCE, checkShopifyApp, readShopify } from "./shopify.js";
import { checkMeta, metaAppOf, metaAuthorizeUrl } from "./meta.js";
import { META_SOURCE, readMeta } from "./metaRead.js";
import { SEARCH_CONSOLE_SOURCE, checkSearchConsole, googleConsentUrl, googleDataClientOf, readSearchConsole } from "./searchConsole.js";
import { STRIPE_MAX_PAGES, STRIPE_SOURCE, checkStripeKey, fetchStripeRows } from "./stripe.js";

const DAY_MS = 86_400_000;
/** A run reads back this far past the newest row it already has, so a late change to a recent row is caught. */
const OVERLAP_MS = 3 * DAY_MS;

/**
 * Stripe lists newest first, so a run reads two windows, each under half the page cap: from the newest kept row
 * (less the overlap) to now, and the history still missing, from 400 days back to the oldest kept row. A new sheet
 * is all history. Each run then carries the history further back until a run finds none left.
 */
async function readStripe({ kept, newestMs, oldestMs, now, keepDays, fetcher }) {
  const floor = now - keepDays * DAY_MS;
  const pages = Math.floor(STRIPE_MAX_PAGES / 2);
  if (!Number.isFinite(newestMs)) return fetchStripeRows({ kept, fetcher, sinceMs: floor, pages: STRIPE_MAX_PAGES });
  const recent = await fetchStripeRows({ kept, fetcher, sinceMs: Math.max(newestMs - OVERLAP_MS, floor), pages });
  if (!recent.ok) return recent;
  if (!(oldestMs > floor)) return recent;
  const history = await fetchStripeRows({ kept, fetcher, sinceMs: floor, beforeMs: oldestMs, pages });
  if (!history.ok) return history;
  return { ok: true, rows: [...recent.rows, ...history.rows], more: recent.more || history.more };
}

export const APPS = Object.freeze({
  github: Object.freeze({
    ...GITHUB_SOURCE,
    installed: true,
    check: checkGithubInstall,
    read: readGithub,
  }),
  stripe: Object.freeze({
    ...STRIPE_SOURCE,
    check: checkStripeKey,
    read: readStripe,
  }),
  shopify: Object.freeze({
    ...SHOPIFY_SOURCE,
    check: checkShopifyApp,
    read: readShopify,
    // Connected with one click through Context's own Shopify app (`shopifyApp.js`), or a store's own app's keys.
    approved: true,
    // A first run can read a year of orders, longer than the app waits for an answer: it runs behind Connect.
    firstRunBehind: true,
  }),
  posthog: Object.freeze({
    ...POSTHOG_SOURCE,
    check: checkPosthogKey,
    read: readPosthog,
    // A first run reads 90 days of events in several queries: it runs behind Connect.
    firstRunBehind: true,
  }),
  meta: Object.freeze({
    ...META_SOURCE,
    check: checkMeta,
    read: readMeta,
    // Connected through Meta's own sign-in page, or with a pasted system user token.
    oauth: Object.freeze({ available: (env) => metaAppOf(env) !== null, authorizeUrl: (env, state) => metaAuthorizeUrl(metaAppOf(env), state, env) }),
    // A first run reads 90 days of Pages, Instagram and ads: it runs behind Connect.
    firstRunBehind: true,
  }),
  searchconsole: Object.freeze({
    ...SEARCH_CONSOLE_SOURCE,
    check: checkSearchConsole,
    read: readSearchConsole,
    // Connected through Google's own sign-in page only: a plain connect with a pasted code is refused.
    oauth: Object.freeze({ available: (env) => googleDataClientOf(env) !== null, authorizeUrl: (env, state) => googleConsentUrl(googleDataClientOf(env), state, env) }),
    oauthOnly: true,
    // A first run reads 90 days of queries and pages a week at a time: it runs behind Connect.
    firstRunBehind: true,
  }),
  cloudflare: Object.freeze({
    ...CLOUDFLARE_SOURCE,
    check: checkCloudflareToken,
    read: ({ kept, now, fetcher }) => fetchCloudflareRows({ kept, now, fetcher }),
    days: CLOUDFLARE_DAYS,
  }),
});

/** Other ways an about.md may name an app. */
const ALIASES = Object.freeze({ "search-console": "searchconsole", "google-search-console": "searchconsole" });

/** The app a `source:` line names, or null. */
export function appNamed(word) {
  let key = String(word ?? "").trim().toLowerCase();
  if (Object.hasOwn(ALIASES, key)) key = ALIASES[key];
  return Object.hasOwn(APPS, key) ? key : null;
}
