/**
 * What each kind of link Tex and Context send unfurls with, in place of one
 * product card for all of them (Dev, 2026-12-22: "i don't like the fact that
 * each preview looks the same").
 *
 * **The card is chosen from the address's shape and nothing else.** A token or
 * a handle in the path is matched and never used: a live link, a spent one and
 * a guess of the same shape are the same frozen object, so no card says whether
 * an invite, a vault link or a person exists. The one part of a query that is
 * read is which settings page a console link opens, and it only picks between
 * two constants.
 *
 * A link that asks for something gets a picture; one that just opens a page
 * gets its title alone (`imageUrl: null`), which Messages draws as a short row.
 * The pictures carry no words, because Messages prints the title under them.
 */

import { GENERIC_PREVIEW, normalisePath, ORIGIN, PREVIEW_ROUTES, type PreviewMeta } from "./meta";

/** The guide Tex texts beside a Google connect link: Google's warning and consent screens, what to tap (`og-google-connect.source.html`). */
export const GOOGLE_CONNECT_GUIDE_PATH = "/og/google-connect.png";

/** The apps whose Connect link has a card with their logo (`og-connect-app.source.html`), by provider id. */
const APP_NAMES = {
  airtable: "Airtable",
  atlassian: "Atlassian",
  calendly: "Calendly",
  clickup: "ClickUp",
  linear: "Linear",
  microsoft: "Microsoft",
  monday: "monday.com",
  notion: "Notion",
  slack: "Slack",
  todoist: "Todoist",
} as const;

type ConnectApp = keyof typeof APP_NAMES;

/** Every picture a link can show, served at `/og/<name>.png` (`../linkCardImages.ts`). */
export type LinkCardName =
  | "connect-gmail"
  | `connect-${ConnectApp}`
  | "invite"
  | "vault"
  | "tex-page"
  | "group-page"
  | "approve-computer";

const APPS = Object.keys(APP_NAMES) as ConnectApp[];

export const LINK_CARD_NAMES: readonly LinkCardName[] = [
  "connect-gmail",
  ...APPS.map((app) => `connect-${app}` as const),
  "invite",
  "vault",
  "tex-page",
  "group-page",
  "approve-computer",
];

/** The picture a `/og/<name>.png` path asks for, or null when it names none. */
export function linkCardFrom(pathname: string): LinkCardName | null {
  return LINK_CARD_NAMES.find((name) => pathname === `/og/${name}.png`) ?? null;
}

/** One frozen card. No picture means a title-only preview. */
function linkPreview(title: string, description: string, picture?: { name: LinkCardName; alt: string }): PreviewMeta {
  return Object.freeze({
    title,
    description,
    canonical: `${ORIGIN}/`,
    imageAlt: picture?.alt ?? "",
    imageUrl: picture === undefined ? null : `${ORIGIN}/og/${picture.name}.png`,
    robots: "noindex, nofollow",
  });
}

const connectPreviews = new Map<string, PreviewMeta>(
  APPS.map((app) => [
    app,
    linkPreview(`Connect ${APP_NAMES[app]} to Tex`, `Tap to approve in ${APP_NAMES[app]}. Tex can then use it for you.`, {
      name: `connect-${app}`,
      alt: `The ${APP_NAMES[app]} logo, an arrow, and Tex.`,
    }),
  ]),
);
/** An app with no logo here, and any other word in its place: the title names none. */
const CONNECT_APP = linkPreview("Connect an app to Tex", "Tap to approve. Tex can then use it for you.");

const CONSOLE = linkPreview("Open in Context", "Sign in to open this link.");
const CONSOLE_SETTINGS = linkPreview("Open settings", "Sign in to open your settings in Context.");
const CONSOLE_APPS = linkPreview("Open your connected apps", "Sign in to see and connect the apps Tex can use for you.");

/** A link's token: matched for its shape, never read. */
const TOKEN = "[A-Za-z0-9_-]{16,128}";

/** The links with one card each. The first pattern that matches wins, and no two match the same path. */
const LINKS: readonly (readonly [RegExp, PreviewMeta])[] = [
  [
    // The two links Tex texts to connect Gmail: at sign-up, the one that signs them in, and later `/add-gmail`.
    new RegExp(`^/(?:signin/${TOKEN}|add-gmail)$`),
    linkPreview("Connect your Gmail to Tex", "Tap to sign in and connect your Gmail. Tex is who you text; Context is where your notes live.", {
      name: "connect-gmail",
      alt: "The Google logo, an arrow, and Tex.",
    }),
  ],
  [
    new RegExp(`^/invite/${TOKEN}$`),
    linkPreview("You’re invited to a workspace", "Open it to see who invited you and join in Context.", { name: "invite", alt: "Tex waving." }),
  ],
  [
    new RegExp(`^/vault/${TOKEN}$`),
    linkPreview("Open your vault", "Save or share a password with Tex. Only you can open this link.", { name: "vault", alt: "A drawing of a padlock." }),
  ],
  [
    /^\/tex\/@[^/]+(?:\/.*)?$/,
    linkPreview("Your Tex page", "What Tex knows and is doing for you.", { name: "tex-page", alt: "Tex reading a book." }),
  ],
  [
    /^\/tex\/group\/[^/]+(?:\/.*)?$/,
    linkPreview("Your group’s page", "What Tex is doing for your group chat.", { name: "group-page", alt: "Tex waving beside two speech bubbles." }),
  ],
  [
    // `/tex?view=machines&code=…`, the link a computer prints when it asks to be paired.
    /^\/tex$/,
    linkPreview("Approve this computer", "Let Tex use this computer for you.", { name: "approve-computer", alt: "Tex waving from a laptop screen." }),
  ],
];

const CONNECT_LINK = new RegExp(`^/connect/([a-z-]{1,40})/${TOKEN}$`);

function consolePreview(path: string, settings: string | null): PreviewMeta {
  if (settings === "integrations" || settings === "apps") return CONSOLE_APPS;
  return settings !== null || /^\/console\/[^/]+\/settings$/.test(path) ? CONSOLE_SETTINGS : CONSOLE;
}

/**
 * Resolve a path to the metadata a crawler should be told.
 *
 * Note what it does NOT take: the headers, the host, or the query beyond a
 * console link's `settings`, which picks a constant and is never echoed. A miss
 * is not an error and not a 404 — an unknown path is simply the product, which
 * is also what makes "this name exists" unobservable.
 */
export function previewFor(pathname: string, settings: string | null = null): PreviewMeta {
  const path = normalisePath(pathname);
  const link = LINKS.find(([shape]) => shape.test(path));
  if (link !== undefined) return link[1];
  const connect = CONNECT_LINK.exec(path);
  if (connect !== null) return connectPreviews.get(connect[1] ?? "") ?? CONNECT_APP;
  if (path === "/console" || path.startsWith("/console/")) return consolePreview(path, settings);
  return PREVIEW_ROUTES.get(path) ?? GENERIC_PREVIEW;
}
