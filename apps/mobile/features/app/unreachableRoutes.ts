import type { RouteReachability } from "./reachability";

/**
 * Routes that are deliberately not reachable from any control in the app, and
 * why. Part of `ROUTE_REACHABILITY` (spread into it there); kept in its own
 * file so the registry stays under the size limit. Each is a URL something
 * outside the app hands a person — a typed address, a provider's redirect, a
 * link in an email — so a control leading here would have nothing to put in it.
 */
export const DELIBERATELY_UNREACHABLE: readonly RouteReachability[] = [
  {
    route: "/admin",
    file: "app/(app)/admin/index.tsx",
    reachable: false,
    reason:
      "The staff console. It is platform-wide rather than about any one context, " +
      "so it is in no switcher and no strip — putting it there would imply it " +
      "belongs to whichever workspace is selected — and everyone gets the same URL " +
      "while `requireAdmin` on the server decides what it renders. It is reached " +
      "by typing the address, on purpose.",
    marker: "Reached by typing the address",
  },
  {
    route: "/admin/[...section]",
    file: "app/(app)/admin/[...section].tsx",
    reachable: false,
    reason:
      "The staff console at one of its tabs (`/admin/search/speed`). The same " +
      "page as `/admin`, which redirects here, and reached the same way: by the " +
      "address, or by the console's own tabs once there.",
    marker: "Reached by typing the address",
  },
  {
    route: "/console/[slug]/[...note]",
    file: "app/(app)/(workspace)/console/[slug]/[...note].tsx",
    reachable: false,
    reason:
      "Clean URLs (SUPA-233 Option A) editor path `/console/<workspace>/<note-path>`, " +
      "behind the off-by-default `urls.clean-urls` feature flag. Reached via clean note " +
      "links, router redirects, and `useNoteUrl` when the flag is enabled.",
    marker: "Clean URLs (SUPA-233 Option A)",
  },
  {
    route: "/authorize",
    file: "app/authorize.tsx",
    reachable: false,
    reason:
      "The OAuth consent screen, arrived at from an AI client's own browser " +
      "redirect carrying a `request_id` that exists for about a minute and " +
      "nowhere else. There is nothing in the app that could reproduce one, so a " +
      "control leading here would lead to a screen with nothing to consent to.",
    marker: "the OAuth consent screen",
  },
  {
    route: "/e2e-fixture",
    file: "app/e2e-fixture.tsx",
    reachable: false,
    reason:
      "The editable demo console `apps/mobile/e2e/webkit`'s Playwright suite drives. " +
      "It renders only when a build set EXPO_PUBLIC_E2E_FIXTURE at export time, which " +
      "no real export does — every ordinary build redirects it to `/` — so there is " +
      "nothing in the product for a control to lead to.",
    marker: "Only the `Editor in WebKit` CI job",
  },
  {
    route: "/dev-sign-in",
    file: "app/(auth)/dev-sign-in.tsx",
    reachable: false,
    reason:
      "Persona sign-in for supa.media developers on previews and staging, behind " +
      "Cloudflare Access. It is reached by typing the address on those hosts; " +
      "production refuses it, so no control anywhere leads here " +
      "(`docs/decisions/identity-and-access/dev-sign-in.md`).",
    marker: "reached by typing the address on a preview or staging",
  },
  {
    route: "/not-me",
    file: "app/not-me.tsx",
    reachable: false,
    reason:
      "The \"This wasn't me\" page, opened only from the link in a new-sign-in email. " +
      "The link carries a single-use token made for that one sign-in, so a control " +
      "in the app would have no token to put in it (`functions/signInAlerts.ts`).",
    marker: "from a new-sign-in email",
  },
  {
    route: "/stop-new-email",
    file: "app/stop-new-email.tsx",
    reachable: false,
    reason:
      "Stops a new email's seven-day wait, opened only from the link mailed to the " +
      "account's current emails. Its token exists only in that mail; inside the app " +
      "the same thing is Settings › Account's Stop it (`AccountSafetyCard`).",
    marker: "stop a new email's seven-day wait",
  },
  {
    route: "/connect/[provider]",
    file: "app/connect/[provider]/index.tsx",
    reachable: false,
    reason:
      "The URL a connector's provider (Slack, and later others) redirects back to, " +
      "registered with that provider. The app sends people out to the provider and " +
      "the provider sends them here with a code and a state; opening it from inside " +
      "the app would land on a callback without the browser-kept completion secret " +
      "that started the connection.",
    marker: "the URL a connector's provider",
  },
  {
    route: "/connect/[provider]/[token]",
    file: "app/connect/[provider]/[token].tsx",
    reachable: false,
    reason:
      "The private link Tex texts when it needs a provider connected for the person. " +
      "The token exists in that one text message, and the page opens only for the " +
      "signed-in person who asked for it.",
    marker: "the private link Tex texts when it needs a provider connected",
  },
  {
    route: "/connect/google",
    file: "app/connect/google.tsx",
    reachable: false,
    reason:
      "The URL Google redirects back to, registered with Google Cloud and matched " +
      "exactly. The app sends people out to Google and Google sends them here with " +
      "a code and a state; opening it from inside the app would land on a callback " +
      "without the browser-kept completion secret that started the flow.",
    marker: "the URL Google redirects back to",
  },
  {
    route: "/data/github/callback",
    file: "app/data/github/callback.tsx",
    reachable: false,
    reason:
      "Where GitHub sends an owner back after installing Context's read-only " +
      "GitHub App, registered with GitHub as the App's callback URL. It only hands " +
      "GitHub's answer to the console tab that opened the install window; opened " +
      "from inside the app it would have nothing to hand.",
    marker: "where GitHub sends an owner back",
  },
  {
    route: "/data/shopify/callback",
    file: "app/data/shopify/callback.tsx",
    reachable: false,
    reason:
      "Where Shopify sends a store owner back after approving Context's Shopify " +
      "app, registered with Shopify as the app's redirect URL. It finishes the " +
      "approval Shopify's page just gave, in the same tab; opened from inside the " +
      "app it would have nothing to finish.",
    marker: "where Shopify sends a store owner back",
  },
  {
    route: "/data/shopify/install",
    file: "app/data/shopify/install.tsx",
    reachable: false,
    reason:
      "The Shopify app's URL, where Shopify opens Context after an install from " +
      "the App Store or a store's admin, with a query Shopify signs. Opened from " +
      "inside the app it would carry no such query, and says so.",
    marker: "the Shopify app's URL",
  },
  {
    route: "/connect/cli",
    file: "app/connect/cli.tsx",
    reachable: false,
    reason:
      "Where the CLI's loopback sign-in page sends the browser once a sign-in is " +
      "approved or refused. Nothing in the app leads here; opening it directly " +
      "shows a result for a sign-in that is not happening.",
    marker: "sends the browser",
  },
  {
    route: "/join/[token]",
    file: "app/(auth)/join/[token].tsx",
    reachable: false,
    reason:
      "The link in a friend's invite email. The token exists in that email and " +
      "nowhere else, so nothing in the app could reproduce one. Somebody without " +
      "a link signs in or joins the waitlist at `/login`, which is reachable.",
    marker: "the link in a friend's invite email",
  },
  {
    route: "/login/google",
    file: "app/(auth)/login/google.tsx",
    reachable: false,
    reason:
      "Where Google's sign-in callback sends the browser (sign-in step 3). The Convex site's " +
      "`/auth/google/callback` lands here with the attempt's id; it signs nobody in without the key " +
      "the starting browser kept, so a control in the app would have no attempt to open. The way in " +
      "is Continue with Google on `/login`.",
    marker: "where Google's sign-in callback sends the browser",
  },
  {
    route: "/render",
    file: "app/render.tsx",
    reachable: false,
    reason:
      "Where the page-picture browser signs in with a one-time pass the gateway " +
      "minted for an AI connection's picture of a page. The pass exists only in " +
      "that browser; anyone else who opens it is sent home.",
    marker: "page-picture browser signs in",
  },
  {
    route: "/signin/[token]",
    file: "app/signin/[token].tsx",
    reachable: false,
    reason:
      "The sign-in link Tex texts once the notes of somebody set up by text " +
      "are ready. The token exists in that one text message and nowhere in " +
      "the app, and it signs in only the phone it was texted to.",
    marker: "the link Tex texts once a texted setup's notes are ready",
  },
  {
    route: "/texts/[token]",
    file: "app/texts/[token].tsx",
    reachable: false,
    reason:
      "The link the texting assistant sends a phone nobody has linked. The " +
      "token exists in that one text message and nowhere in the app, and the " +
      "page only means something to the person holding that phone.",
    marker: "the link the texting assistant sends a phone nobody has",
  },
  {
    route: "/add-gmail",
    file: "app/(app)/add-gmail.tsx",
    reachable: false,
    reason:
      "The link Tex texts for another Gmail. It exists in that text message; in the app the same " +
      "connect is Settings › Connected apps.",
    marker: "the link Tex texts for another Gmail",
  },
  {
    route: "/alert/[id]",
    file: "app/(app)/alert/[id].tsx",
    reachable: false,
    reason:
      "Where a tapped alert on an iPhone lands on its way to the message. The id exists in that alert " +
      "and nowhere in the app, where the same message is under Notifications.",
    marker: "the id exists in that alert alone",
  },
  {
    route: "/vault/[token]",
    file: "app/vault/[token].tsx",
    reachable: false,
    reason:
      "The private link Tex texts when it needs a login saved or shared. The " +
      "token exists in that one text message, and the page opens only for the " +
      "signed-in person who asked for it.",
    marker: "the private link Tex texts when it needs a login",
  },
  {
    route: "/tex/ask",
    file: "app/tex/ask.tsx",
    reachable: false,
    reason:
      "Tex's \"Go ahead?\" card's own address, opened when a tap in Messages " +
      "lands in a browser instead of the Messages extension; only the signed-in " +
      "person can answer the ask waiting in their own chat.",
    marker: "Tex's \"Go ahead?\" card, answered on the web",
  },
  {
    route: "/tex/[handle]",
    file: "app/tex/[handle]/index.tsx",
    reachable: false,
    reason:
      "The person's Tex page: what Tex is doing for them and their groups, " +
      "and the browser it drives. Tex texts the address when they must sign " +
      "in somewhere, and the page opens only for the signed-in owner of that handle.",
    marker: "the page Tex texts when they have to sign in somewhere",
  },
  {
    route: "/tex/[handle]/[...rest]",
    file: "app/tex/[handle]/[...rest].tsx",
    reachable: false,
    reason:
      "A sub-page of the person's Tex page, or one job's steps, at its own " +
      "address so Tex can text a link straight to it. Inside the app it is " +
      "reached from the Tex page itself, which the app does not link to either.",
    marker: "so Tex can text a link straight to it",
  },
  {
    route: "/tex/group/[words]",
    file: "app/tex/group/[words]/index.tsx",
    reachable: false,
    reason:
      "A group chat's Tex page, addressed by its home's words: the link Tex " +
      "texts a group asking what it is working on. It opens only for a " +
      "signed-in person in that chat, so nothing in the app could list it.",
    marker: "the link Tex texts a group asking what it is working",
  },
  {
    route: "/tex/group/[words]/[...rest]",
    file: "app/tex/group/[words]/[...rest].tsx",
    reachable: false,
    reason:
      "A sub-page of a group chat's Tex page, or one job's steps, reached " +
      "from a link Tex texts the group or from that group's Tex page itself, " +
      "which only the people in the chat can open.",
    marker: "`/tex/group/<words>/<view>` and",
  },
  {
    route: "/tex",
    file: "app/tex/index.tsx",
    reachable: false,
    reason:
      "Sends the signed-in person on to their own Tex page with the query kept. " +
      "A runner's pairing link points here because it is made before the " +
      "gateway knows whose computer is asking, so it cannot name the handle.",
    marker: "A runner's pairing link",
  },
];
