# PostHog: a personal API key, read-only queries, US or EU cloud

Part of [data and metrics](../data-and-metrics.md), beside "Apps connect with
read-only keys".

*Built 2026-11-29, so any workspace can count its product's events, page views
and unique users in its areas' metrics.*

- **Connected with the owner's own personal API key** (`phx_…`, PostHog
  Settings → Personal API keys, scoped to the one project, with Query Read and,
  for picked insights, Insight Read), plus the project: its ID, `eu/<id>`, or
  its address from PostHog. PostHog also offers OAuth (a client ID metadata
  document, no registration), which would spare the owner a key; it needs a
  public metadata page, a sign-in popup and refresh tokens, so it is a later
  step, and getting the app verified by PostHog is a listing that waits for
  the owner. The connect body carries the project as `account`.
- **Only PostHog's two clouds.** The project resolves to `us.posthog.com` or
  `eu.posthog.com`, bound at connect beside the key; a self-hosted address is
  refused, so no pasted address and no edit of `about.md` sends the key
  anywhere else. A project's public key (`phc_…`) is refused with a word on
  why.
- **Read-only by what is sent.** PostHog does not let a key read its own
  scopes, so Context cannot refuse a key that could also write, as it does for
  Shopify. Instead the only calls are fixed HogQL `SELECT`s built here from
  dates (never from anything read) to the query endpoint, and GETs of saved
  insights. The form asks for read scopes only.
- **Four sheets, by UTC day.** `events.csv` (each day's events by name, the 200
  most frequent: count and people), `pageviews.csv` (`$pageview` by host and
  path, the 200 most viewed a day), `people.csv` (one row per person per active
  day, kept 90 days) and `insights.csv` (the saved insights `about.md` names in
  `insights:`, by short id or address, at most ten: a trend per day and series,
  a funnel per step on the day it was read). A day's `people` column in the
  first two is that day's unique people and does not add across days; unique
  users over any period is `count(distinct posthog/people.person)`. The person
  is the first 16 hex of SHA-256 over the cloud, the project and PostHog's
  person id: a pseudonym, never the id, a name or an email.
- **Incremental by day.** A new sheet reads 90 days, a month a query (behind
  Connect, `firstRunBehind`); later runs read from two days before the newest
  day kept, since late events still arrive. A month that fills PostHog's
  50,000-row answer is asked again a day at a time, and a single day that still
  fills it is named in the run's line rather than cut silently.
- **An insight the key can't read is named**, and the other sheets still land.

Tests: `apps/mcp/test/dataSyncPosthog.test.mjs` (with its sabotage record).
