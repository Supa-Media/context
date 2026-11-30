# Meta: Pages, Instagram and ads, through Meta's own sign-in or a pasted token

Part of [data and metrics](../data-and-metrics.md), beside "Apps connect with
read-only keys".

*Built 2026-11-29, asked for by Dev2 for every workspace (reach, engagement,
followers and ad spend), not one customer.*

- **Two ways in, one source.** "Connect with Meta" sends the owner to Meta's
  own sign-in page for Context's Meta app (`META_DATA_APP_ID`,
  `META_DATA_APP_SECRET`, and `META_DATA_CONFIG_ID` when the app uses Facebook
  Login for Business, which names a configuration instead of a scope list).
  Meta's code is traded for a 60-day token, kept sealed with when it runs out.
  Until Meta's App Review approves the app, only its admins, developers and
  testers can sign in, so the stopgap is a pasted token: a Business system
  user's token (it does not run out) or any read-only user token, through the
  same `connect` op as Stripe. A deployment without the app answers 501 to
  `oauth_start` and says to paste one.
- **A generic sign-in return.** `oauth_start` and `oauth_finish` are not
  Meta's: an app in `APPS` with an `oauth` entry (`available(env)`,
  `authorizeUrl(env, state)`) and a `check` that takes `{code}` gets them.
  The state (`connect/oauthState.js`) is signed for the workspace, the owner,
  the source's `about.md` note and the app, for 30 minutes, under its own HMAC
  label, so a GitHub install state, another app's state or someone else's
  link binds nothing. The object's `connect` takes `grant: "code"` only for
  such an app. Shopify's one-click app and Google Search Console are meant to
  reuse it.
- **Read-only by allowlist, checked twice.** A token may hold only
  `public_profile`, `pages_show_list`, `pages_read_engagement`,
  `read_insights`, `instagram_basic`, `instagram_manage_insights` and
  `ads_read` (`instagram_manage_insights` reads despite its name). Any other
  granted permission (posting, messaging, `ads_management`,
  `business_management`) is refused at connect and stops the source on a run.
  An allowlist, not a denylist, so a write permission Meta adds later is
  refused too.
- **No secret in a URL.** Every Graph call carries the token in an
  `Authorization` header, never `access_token=`; the code trade is a POST
  form. A token made by Context's app also sends `appsecret_proof`. Every call
  goes to `graph.facebook.com`.
- **Three sheets.** `accounts.csv`, one row per day per Page or Instagram
  account (`platform`, `account_id`, `account`, `reach`, `views`, `engaged`,
  `interactions`, `followers`, `new_followers`); `posts.csv`, each account's
  latest 12 posts with their counts and public link, read again every run
  because a post's numbers keep moving, **never a caption** (a caption is free
  text from anyone and would be an instruction surface in a sheet); `ads.csv`,
  one row per day per campaign with `spend` in the account's currency and
  `usd` repeating it for US dollars, re-read for 28 days each run since Meta
  attributes late.
- **Meta's current metric names, and best-effort when it retires one.**
  Facebook Page insights retired `page_impressions*` and `page_fans` (Nov
  2025 and June 2026): views are `page_media_view`, reach is
  `page_total_media_view_unique` (Meta calls it unique viewers), followers
  `page_follows`, new follows `page_daily_follows_unique`. Instagram retired
  `impressions` for `views`; `views`, `accounts_engaged` and
  `total_interactions` are `total_value` only, so they are asked one day at a
  time (28 days on a new sheet, three after). A batch Meta refuses (code 100)
  is asked again metric by metric, so a retired metric empties its column and
  the rest still land. Graph API `v25.0`.
- **What stops it.** Only the sign-in itself: Meta no longer taking it (code
  190), a write permission appearing, or the 60 days passing (each run warns in
  its last week). A Page or Instagram account Meta won't answer for is skipped
  and counted in the run's line; a sign-in without `ads_read` gets Pages and
  Instagram and an empty ads sheet. At most five Pages and five ad accounts a
  run, so a run stays inside its call budget.
- **First run behind Connect** (`firstRunBehind`), since 90 days of three
  sheets can take longer than the app waits.

Tests: `apps/mcp/test/dataSyncMeta.test.mjs` (with its sabotage record).
