import type { VisitCounter } from "./siteVisits";

/** The bindings and variables context-router reads (wrangler.jsonc). */
export interface Env {
  /** Optional legacy upstream for self-hosted configurations without Static Assets. */
  EXPO_ORIGIN?: string;
  /** Cloudflare Static Assets binding. Staging uses it before production cuts over. */
  ASSETS?: Fetcher;
  /** Convex HTTP-actions origin, i.e. `https://<deployment>.convex.site`. */
  CONVEX_ORIGIN?: string;
  HOME_SITE_HANDLE?: string; // whose website/ is the homepage (`homeSite.ts`)
  TEXTS_SIMULATOR?: Fetcher; // staging only (`textsSimulator.ts`)
  DEV_SIGN_IN?: string; // "on" on staging and previews only (`devSignIn.ts`)
  TEXTS?: Fetcher; // the texting Worker, for a chat's live view of its jobs (`messagesThreads.ts`)
  GATEWAY?: Fetcher; // the MCP gateway, for a published page's stored pictures (`storedPicture.ts`); Convex is asked without it
  CLEAN_URLS?: string; // "on" to enable Clean URLs (SUPA-233 Option A); off by default
  NOTE_READER?: string; // "off" to stop offering the note reader on note addresses (`noteReader.ts`); on by default
  APPLE_APP_ID?: string; // Universal links stay off until configured.
  BING_SITE_VERIFICATION?: string; // Bing Webmaster Tools' code for the homepage (`bingVerification.ts`); none when unset
  SITE_VISITS?: VisitCounter; // counts hosted pages opened (`siteVisits.ts`); nothing is counted without it
  MCP_ENDPOINT?: string; // the gateway's MCP endpoint the note reader reads through; the app's default when unset
}
