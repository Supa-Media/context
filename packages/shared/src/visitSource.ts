/**
 * Where one visit to context.lc or tex.lc came from, as the Usage page counts it (Dev, 2026-12-22): one word from a
 * fixed list, worked out in the browser. The referrer's address, the link's own query and anything else in them never
 * leave the page: a site this list does not name is `other`, never its address. The server checks the word against the
 * same list, so whatever a client sends, nothing else reaches the screen.
 *
 * A sign-up's channel is a separate, coarser thing kept on the account (`signupChannel.ts`).
 */

/** The event a page load sends once, with `{ source }`. */
export const VISIT_EVENT = "visit_started";
/** The event a page load sends once, the first time somebody scrolls, taps or types. It carries nothing. */
export const TOUCH_EVENT = "visit_touched";
/** What PostHog's SDK calls a page opened by a crawler or an automated browser it recognizes. */
export const BOT_EVENT = "$bot_pageview";

export const VISIT_SOURCES = {
  direct: "Direct or unknown",
  google: "Google",
  bing: "Bing",
  duckduckgo: "DuckDuckGo",
  other_search: "Other search",
  instagram: "Instagram",
  facebook: "Facebook",
  threads: "Threads",
  x: "X",
  linkedin: "LinkedIn",
  tiktok: "TikTok",
  youtube: "YouTube",
  reddit: "Reddit",
  chatgpt: "ChatGPT",
  claude: "Claude",
  perplexity: "Perplexity",
  gemini: "Gemini",
  own_site: "Our other site",
  other: "Other",
} as const;

export type VisitSource = keyof typeof VISIT_SOURCES;

export function isVisitSource(value: unknown): value is VisitSource {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(VISIT_SOURCES, value);
}

/** Checked in order, so Gemini is not Google. */
const HOSTS: readonly [VisitSource, readonly string[]][] = [
  ["gemini", ["gemini.google.com"]],
  ["bing", ["bing.com"]],
  ["duckduckgo", ["duckduckgo.com"]],
  ["other_search", ["search.brave.com", "yahoo.com", "ecosia.org", "kagi.com", "yandex.com", "yandex.ru", "baidu.com"]],
  ["instagram", ["instagram.com"]],
  ["facebook", ["facebook.com", "fb.com", "messenger.com"]],
  ["threads", ["threads.net", "threads.com"]],
  ["x", ["x.com", "t.co", "twitter.com"]],
  ["linkedin", ["linkedin.com", "lnkd.in"]],
  ["tiktok", ["tiktok.com"]],
  ["youtube", ["youtube.com", "youtu.be"]],
  ["reddit", ["reddit.com", "redd.it"]],
  ["chatgpt", ["chatgpt.com", "chat.openai.com"]],
  ["claude", ["claude.ai"]],
  ["perplexity", ["perplexity.ai"]],
];

/** Android apps name themselves instead of a site: `android-app://com.linkedin.android/`. */
const ANDROID_APPS: Readonly<Record<string, VisitSource>> = {
  "com.google.android.googlequicksearchbox": "google",
  "com.instagram.android": "instagram",
  "com.facebook.katana": "facebook",
  "com.twitter.android": "x",
  "com.linkedin.android": "linkedin",
  "com.reddit.frontpage": "reddit",
  "com.openai.chatgpt": "chatgpt",
};

/** The words a link's `utm_source` or `ref` starts with: `instagram`, `ig_bio`, `x-contextdotlc`, `chatgpt.com`. */
const LABELS: Readonly<Record<string, VisitSource>> = {
  google: "google", bing: "bing", duckduckgo: "duckduckgo",
  instagram: "instagram", ig: "instagram", facebook: "facebook", fb: "facebook", threads: "threads",
  x: "x", twitter: "x", linkedin: "linkedin", tiktok: "tiktok", youtube: "youtube", reddit: "reddit",
  chatgpt: "chatgpt", openai: "chatgpt", claude: "claude", perplexity: "perplexity", gemini: "gemini",
};

const PRODUCT_HOSTS: Readonly<Record<string, string>> = {
  "context.lc": "context", "www.context.lc": "context", "staging.context.lc": "context",
  "tex.lc": "tex", "www.tex.lc": "tex", "tex-staging.context.lc": "tex",
};

const own = (map: Readonly<Record<string, VisitSource>>, key: string): VisitSource | undefined =>
  Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;

function parsed(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function labelled(raw: string | null): VisitSource | undefined {
  return raw === null ? undefined : own(LABELS, raw.trim().toLowerCase().split(/[^a-z0-9]/, 1)[0] ?? "");
}

function sourceOfReferrer(url: URL, page: URL | null): VisitSource {
  const host = url.hostname.toLowerCase();
  if (url.protocol === "android-app:") return own(ANDROID_APPS, host) ?? "other";
  if (url.protocol !== "https:" && url.protocol !== "http:") return "direct";
  const here = page?.hostname.toLowerCase();
  if (host === here) return "direct";
  const product = PRODUCT_HOSTS[host];
  // Moving between our own pages is not an arrival; coming from the other product is.
  if (product !== undefined) return here !== undefined && PRODUCT_HOSTS[here] === product ? "direct" : "own_site";
  const named = HOSTS.find(([, domains]) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`)));
  if (named !== undefined) return named[0];
  return /^(www\.)?google(\.[a-z]{2,3}){1,2}$/.test(host) ? "google" : "other";
}

/**
 * The source of a page load: `href` is `location.href`, `referrer` is `document.referrer`. A label the link carries
 * wins over the referrer, because in-app browsers often send none.
 */
export function visitSourceOf(href: string, referrer: string): VisitSource {
  const page = parsed(href);
  const utm = page?.searchParams.get("utm_source") ?? null;
  const ref = page?.searchParams.get("ref") ?? null;
  const label = labelled(utm) ?? labelled(ref);
  if (label !== undefined) return label;
  const from = parsed(referrer);
  const source = from === null ? "direct" : sourceOfReferrer(from, page);
  return source === "direct" && ((utm ?? "").trim() !== "" || (ref ?? "").trim() !== "") ? "other" : source;
}
