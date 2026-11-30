# Search Console: one Google sign-in, read-only, on a data client of its own

Part of [data and metrics](../data-and-metrics.md), beside "Apps connect with
read-only keys".

*Built 2026-11-29, asked for by the owner for the Growth areas (SEO and AEO):
"the Google Search Console. That's huge. Let's get that."*

- **Connected by signing in with Google once**, for any workspace, by one of
  its owners: no key to paste. It uses the shared sign-in ops Meta brought
  (`oauth_start`, `oauth_finish`, the state signed for workspace, owner,
  source and app in `connect/oauthState.js`), so there is one sign-in path
  for every "Connect with …" source. The consent page asks for
  `webmasters.readonly` only, with `access_type=offline` and `prompt=consent`
  (so a reconnect is handed a refresh token too) and never
  `include_granted_scopes`, so an older grant is never folded in. Google sends
  the owner back to the app's `/data/google/callback`.
- **`oauthOnly`.** Search Console has no paste route, so a plain `connect`
  naming it is refused and a code never binds without the signed state. No
  PKCE: the client is confidential (the secret never leaves the gateway), and
  the state already ties the return to the owner's session.
- **A data client of its own** (`GOOGLE_DATA_CLIENT_ID`,
  `GOOGLE_DATA_CLIENT_SECRET`), never the control plane's Gmail and Calendar
  clients. Adding a scope to those would change the consent screen and the
  verification under review there
  ([google-clients](../communications/google-clients.md)).
  `webmasters.readonly` is a sensitive scope, not a restricted one: it needs
  Google's sensitive-scope review (a justification and a short video), not a
  CASA assessment. The client is meant to live in a Google Cloud project of its
  own so that review never touches the other. Until it is verified, the
  consent page warns that the app is unverified and serves at most 100
  people, and in Testing mode a refresh token lasts 7 days, so a source would
  stop weekly: publish the project to production (unverified) before people
  use it. Submitting the review is the owner's to do.
- **Read-only, checked twice.** A grant whose scopes hold anything beyond
  `webmasters.readonly` (and the identity scopes) is refused at connect and
  stops the source on a run: the full `webmasters` scope can add and remove
  sites. Nothing asks for the person's email.
- **What is kept**, sealed in the workspace's sync object
  (`connect/seal.js`): the refresh token and the sites it could read at
  connect, at most three, sorted, verified ones only. Each run mints an
  hour-long access token. A grant the person removed at Google stops the
  source; a site the account lost is skipped and the run says so.
  Disconnect forgets the token without calling Google's revoke, which ends a
  Google account's grants to the whole client and so would also end that
  account's connection in another workspace.
- **Three sheets**, one row per site and day: `days.csv` (clicks,
  impressions, CTR, average position; the 400 kept days), and `queries.csv`
  and `pages.csv` (the day's top 100 by clicks, plus one `(other)` row with
  the rest of the day's clicks and impressions, so a sum over queries still
  adds up to the site's total; kept 90 days, so three sites fit a sheet). A
  period's CTR is `sum(clicks) / sum(impressions)`, and its average position
  is weighted by impressions: `sum(position × impressions) / sum(impressions)`,
  never an average of daily positions. A query is data, written as it is,
  never read as an instruction.
- **Each run** reads the last four days again (Google finalises a day two or
  three days late) and fills up to seven older days the query and page sheets
  lack, newest first, but only days `days.csv` says had impressions, so a
  quiet site's history ends rather than being asked for every hour. The first
  run goes behind Connect (`firstRunBehind`).
- **`source:`** in `about.md` may be written `search-console`,
  `google-search-console` or `searchconsole` (`appNamed`).

Tests: `apps/mcp/test/dataSyncSearchConsole.test.mjs` (with its sabotage
record).
