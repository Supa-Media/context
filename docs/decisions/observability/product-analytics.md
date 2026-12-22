# Product analytics records outcomes and named interactions

Decided 2026-10-21 when the owner asked to understand Context/Tex drop-off and
clicks. Keep the existing PostHog destination. Context and Tex share the
pipeline and are distinguished by `app_product`, with production separated
from staging and development by `app_env`.

A submit is an attempt. A server reply or successful domain operation is its
outcome. Waitlist joins, existing waitlist entries, code requests, verified
sign-ins and the Messages handoff are separate events. A Messages click never
claims that a text was actually sent. Early analytics events must survive SDK
startup in order; opt-out and sign-out discard queued events.

Private content stays out of DOM analytics. The public homepage may record
heatmap coordinates and clicks on explicitly tagged static controls with all
text and attributes masked, followed by a final allowlist for autocapture
properties. Element chains are discarded because PostHog can include hrefs
and classes even with attribute masks enabled. Private screens retain named
console button events, safe domain outcomes and globally masked web replay.
Heatmap dictionary keys are sanitized separately: the SDK uses raw
`location.href`, bypassing `get_current_url`.

`observabilityJourneys.test.ts` holds the URL/DOM boundary,
`observabilityStartup.test.ts` holds startup order and opt-out/sign-out,
and `authJourneyEvents.test.ts` proves server refusals do not become successful
conversions or leak entered contact details. Native replay remains disabled.
The event catalog and dashboard recipes live in `docs/observability.md`.

The staff Usage tab reads aggregate funnels and failed-attempt counts directly
from the same production PostHog project, through the existing staff guard.
The backend returns fixed labels and numbers, never individual events or
persons. Query access uses a separate project-restricted `query:read` key held
only in deployment secrets and 1Password. The public ingest key cannot read.

Funnels use ordered merged-person sequences with explicit conversion windows,
not ratios of unrelated event totals. Only instrumentation version 2 and newer
counts toward the new funnels: otherwise old homepage views with no tracked
signup events would falsely imply abandonment. New instrumentation gets a new
version when a change would invalidate a funnel's denominator. Empty funnels
say unmeasured, and recent visitors may still complete. The timestamp must be
converted from PostHog's DateTime64 to DateTime for `windowFunnel`.

## Visits are sorted into people, signed in, unclear and known bots (2026-12-22)

Dev asked where visits come from, when people come, and how we know they are
people. Bots cannot be ruled out, so the page says what it saw instead of
claiming a clean count: somebody scrolled, tapped or typed (likely a person),
nothing happened (unclear), or the SDK recognized a bot. Only likely people are
in the graphs and sources. Somebody who signs in during a visit still counts as
the visitor they arrived as, or sign-ups would vanish from the sources.

The source is worked out in the browser and sent as one word from a fixed list
(`VISIT_SOURCES`); a site the list does not name is `other`. Sending the
referrer itself would tell PostHog which private page linked here. The server
checks the word against the same list.

`visitSource.test.ts`, `visitEvents.test.ts` and `usageAudience.test.ts` hold
these.

The SDK's setting that sends `$bot_pageview` also stops it dropping a bot's other
events, which its name does not say. `before_send` drops them, and
`visitBots.test.ts` runs the real SDK as a bot to hold that across upgrades.

Auth answering "nobody is signed in" is not a sign-out. It happens on every
signed-out page load, usually before the SDK is ready, and treating it as one
dropped the visitor's first screen and source, or gave them a new id and made
one visitor look like many. `noteNobodySignedIn` forgets only an account that a
past session left behind (2026-12-22).
