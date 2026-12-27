# Observability

Context uses PostHog for errors on the web and on our servers, product analytics
and privacy-masked web session replay, and Sentry for native iOS and Android
crashes. Web and server errors go to both while they run side by side
([Moving errors to PostHog](#moving-errors-to-posthog-supa-256)). Telemetry is optional: a missing key
disables that pipeline, and an initialization failure never prevents the app
from rendering.

## Privacy contract

Context is a notes product. Telemetry may describe app behavior, never note
content.

- PostHog web replay masks every text input, rendered text node, image,
  video, canvas, and file input, and every DOM attribute except the ones a
  replay needs to draw the page (`replayAttributes.ts`). Comments are dropped,
  and a website page with its own design stops the recording for that visit.
- Campaign tags, click ids and search words never leave as event properties.
- Native replay is disabled. The native SDK cannot globally mask rendered text,
  so enabling it would expose context names and other private interface text.
- Replay does not capture console logs or network telemetry.
- Screen names replace context handles and invite/share capabilities with route
  parameters.
- The phone app's PostHog events never carry the address that opened the app or
  person fields. Events saved on the phone by an earlier version are cleaned
  before they are sent.
- Sentry does not send default PII. Its final event and breadcrumb processors
  redact authorization, cookie, secret, token, note-content, OAuth-code, and AWS
  access-key shaped values.
- A Sentry timing record is rebuilt from the few fields a timing needs
  (`timingRecord.ts`): routes, kinds, times and ids. It follows the crash report
  switch, like an error. An address in either is sent as its site and route.
- An error report keeps that something was pressed, as its kind and time, and
  no line from the browser console.
- User correlation uses the internal Convex user id only. Email, context slug,
  note path, storage provider credentials, and note body are forbidden event
  properties.

The executable privacy boundary is
`apps/mobile/features/observability/privacy.ts`; changes to it require tests.

PostHog's top-level `properties.token` is its public, write-only project routing
key, not a user credential. The web transport scrubs every ordinary property,
then restores only that one top-level field from `EXPO_PUBLIC_POSTHOG_KEY`.
Never preserve the event's incoming value, and never exempt nested `token`
fields from redaction: without the routing key PostHog silently drops the
event, while a broader exemption could leak a real credential.

The web transport builds each PostHog event from four top-level fields: `uuid`,
`event`, `properties` and `timestamp`. The SDK's person fields (`$set`,
`$set_once`, `$unset`) are never sent, and neither is the browser tab's title.
The SDK's feature flag requests are off: we use no flags, and those requests do
not pass through the event filter.

## Feedback reports and the Privacy & feedback switches

Signed-in people can send a report from the bug button in the desktop top bar
(beside Search), the account card's "Send feedback" row (the phone's way in),
Settings → Privacy & feedback, and "Report this problem" on the broken page.
The design was approved on the private-beta artboard (2026-09-29).

- A report goes to the control plane, never straight to a vendor: the app calls
  `submitFeedback` (`apps/convex/functions/feedback.ts`), which checks it and
  sends it on (`lib/feedback/route.ts`). It becomes a private note beside the
  bug reports filed by text (`functions/bugNotes.ts`), which the team reads and
  nobody reaching that workspace through its pin does, with the masked picture
  embedded. During the side-by-side run the same report also goes to Sentry as
  one user-feedback envelope; either one landing counts as sent.
- `FEEDBACK_DESTINATION`, set by hand on the deployment, decides: unset files
  both, `notes` ends the Sentry copy, `sentry` goes back to Sentry alone. A
  deployment with no pinned workspace always uses Sentry.
  `FEEDBACK_SENTRY_DSN` (synced from the app's public DSN) is Sentry's address,
  and `FEEDBACK_INTAKE=disabled` stops intake without a deploy. With nowhere to
  send, `feedbackAvailable` is false and the app draws no report button.
- A report about somebody's content (`functions/reports.ts`) is never a note: it
  stays in the staff Reports tab and the support mail.
- Each delivered report also sends one `feedback_report` event to PostHog
  (`lib/observability/posthog.ts`), linked to the error by
  `$exception_event_id`. It carries only fixed-list values (source, channel,
  platform, whether a picture was attached) and the report id: never the
  message, screen, activity log, picture, account or build.
- The server checks every limit the report screen promises, whatever client
  sent it (`lib/feedback/report.ts`, shapes shared with the app in
  `packages/shared/src/feedbackReport.ts`): signed in; a message of at most
  4,000 characters; a screen and every log line made only of static route
  names, placeholders and error class names; an error id of 32 hex; a JPEG or
  PNG screenshot of at most 2 MiB whose first bytes say so; a platform, a
  short build and a browser or system family with its major version. A
  refusal names the field and never repeats its value.
- Ten reports per person in any 24 hours, counted on the server across every
  device, reports still being sent included. A retry carries the report's own
  id, so a report is sent once however often it is retried; a send that died
  half way is resumed under the same Sentry event id, so Sentry keeps one
  copy. A failed send does not count.
- The control plane keeps no report. `feedbackReceipts` holds the account id,
  the report's id, the Sentry event id, a state and times; it goes with the
  account and after 30 days (hourly cron). Sentry's user is the account id,
  never the email.
- What leaves the app is exactly what the report screen lists: the message,
  the app's platform and build, the browser or system family and major
  version (never the user agent), and, if left ticked, a log of the last ten
  minutes (cleaned routes and error class names from
  `features/observability/activity.ts`) and a web screenshot whose words are
  covered in html2canvas's copy of the page unless the person pressed Show
  text. `__tests__/feedbackTransport.test.ts` runs what the app sends through
  the server's own check.
- Offline, over the day's limit (held until the time the server names), or
  after a failed send, a report is saved in the device store at once, without
  the person choosing to, and is sent when the app opens, when the device
  reconnects, or on a retry every fifteen minutes while the app is open. It
  keeps the account it was written in and is sent while that account is signed
  in; until then it waits. The send names that account and the server refuses it
  under any other, and joining two accounts moves waiting reports to the one
  that remains. Where the browser has Web Locks its tabs take turns editing the
  queue, so one cannot drop what another has just saved. Signing out deletes what is
  waiting. With the `feedback.keep-others-on-sign-out` flag on (off by
  default), it deletes only the signed-out account's reports: another account's
  wait for its own sign-in, and one naming no account stays unsent. With it on,
  signing out also takes its turn with the other tabs, so another tab's edit
  is less likely to drop what a sign-out keeps; a browser without Web Locks, or
  a tab holding its turn over a second, leaves that gap open. A sign-out notes
  on the device whose reports it deleted, so it does not depend on its tab
  staying open: a write that lands afterwards takes them out again, and so does
  the app as it next starts (`feedback/queueSession.ts`). A tab still running
  an older version does neither. Where the flag has not answered yet, the
  sign-out goes by its last answer on this device. If the app
  cannot tell who is signing out, or the device cannot save the others' even
  without their pictures, every waiting report is deleted. A full device drops
  waiting pictures to note a sign-out. A cleanup at start-up that cannot write
  leaves the queue for the next one. The dialog offers to
  delete it. A report the server refuses on shape is not
  kept: it would fail every time.
- The switches (crash reports, screen counts, web recordings) follow the
  account: `telemetryPreferences` in the control plane holds three booleans
  and a time per person (`functions/telemetry.ts`), and each device keeps a
  copy so the choice applies before sign-in and offline. The later change
  wins; a choice another person made on a shared device never reaches the
  next person's account (`features/observability/accountPreferences.ts`,
  `__tests__/telemetryAccountSync.test.ts`). Crash reports off drops error
  events in `beforeSend`; reports still go, being an explicit act that does
  not pass through the app's Sentry client at all.
- Not yet: screenshots and shake-to-report in the native apps (both need a
  native module and a new build).

## Collection audit, 2026-09-29

The current clients collect the following data when their public ingest key is
present, each governed by a Privacy & feedback switch (above).

| Pipeline | Web | Native |
| --- | --- | --- |
| Sentry | Unhandled and reported errors, auto session tracking, sampled traces, sanitized route breadcrumbs, and the internal Convex user id. | The same data, but only in a binary that includes the gated native module. |
| PostHog | Sanitized screen views, named button presses, a thirty-second "in use" tick, two error-boundary recovery actions, the deployment (`app_env`), the internal Convex user id, and sampled replay with text and media masking. Autocapture, page views, console capture, and network bodies are off. Sent through `/ingest` on our own hosts (see below). | Sanitized screen views, named button presses, the "in use" tick, the two recovery actions, lifecycle events, `app_env`, and the internal Convex user id. Replay and automatic error tracking are off. |
| Servers | Convex exceptions through Convex's own integration; an unhandled gateway or incident-inbox error as its class name, where it was caught and our own function, line and column for each stack frame, to PostHog. | The same control-plane pipeline serves every client. |

The application does not set a retention period. Sentry and PostHog retain data
according to their own settings. Read on 2026-12-24, PostHog keeps session
recordings 30 days and events 12 months; its first cleanup is due on
2027-04-03, so older events are still there until then. Sentry's plan could not
be read: its [published table](https://docs.sentry.io/security-legal-pii/security/data-retention-periods/)
keeps errors and feedback 30 days on the Developer plan and 90 on the others,
performance timings at most 90 days in full and, on Business and Enterprise,
13 months as a sample, and an issue's summary outlasts
its events. The privacy policy names both, and replay, under "Diagnostics and
feedback", and the periods under "Retention and deletion"
(`apps/mobile/features/legal/content.ts`): change a setting and that text
together, then run `node scripts/build-public-privacy.mjs`.

The quiet incident inbox now derives its note from bounded metadata only: the
configured project, a restricted issue id, a restricted short id, a closed
severity and environment value, and the issue's own page on the verified
`sentry.io` host. It does
not copy the Sentry title, exception type, message, culprit, stack, tags, or
request fields into the team workspace. Redacting known secret shapes was not
enough because arbitrary exception text can contain a note body or note path.

## The staff Usage tab

`/admin/usage` shows visits to context.lc and tex.lc, time in the app, and the
most viewed pages, most pressed buttons, ordered conversion funnels and failed
attempts, for the console's 7 / 30 / 90 day
window. Asked for by the owner on 2026-10-21; the approach (read PostHog rather
than count in Convex) and the artboard were approved the same day.

- **Where the figures come from.** `functions/usageAnalytics.ts` (staff only)
  asks PostHog's query API eight HogQL questions
  (`functions/lib/adminFns/usageAnalytics.ts`, `usageAudience.ts`) and returns hosts, days, cleaned
  routes, fixed button names and counts. PostHog's own error text never reaches
  the screen, and a route that is not a cleaned route or a button that is not
  in the list is dropped on the server whatever PostHog holds.
- **Production only.** Configure the private read key and project ID to the
  existing production project. A web event counts when its `$host` is
  context.lc or tex.lc, and a native one
  when it says `app_env = production`. Visits are sessions; visitors are
  PostHog's merged people.
- **Who, when and from where** (Dev, 2026-12-22). Every web page load sends
  `visit_started { source }`, one word from `VISIT_SOURCES` in
  `@context/shared`, and `visit_touched` the first time somebody scrolls, taps
  or types. A visit is signed in when it came signed in or opened
  `/admin` (tex.lc tells PostHog no account); likely a person when
  it was not and was touched; and unclear otherwise. Crawlers and automated
  browsers the SDK recognizes arrive as `$bot_pageview` and nothing else, and
  are in no other figure. The graphs and sources count likely people only, in
  Eastern Time. Visits from before these events count as people when they
  pressed something or sent five `app_active` ticks, which an untouched page
  cannot. If this question fails, only these sections say so.
- **Buttons are named, never read.** A press is `button_tapped` with
  `{ button }`, from the fixed list `USAGE_BUTTONS` in `@context/shared`, which
  the app's `trackButton` takes as its type and the server filters by. Element
  text is never sent. The table also counts the fixed semantic landing and Tex
  handoff events from `USAGE_ACTIONS`. A button is counted
  once somebody names it there and calls `trackButton` where it is pressed.
- **Ordered journeys.** Context and Tex each have waitlist and sign-in funnels;
  workspace setup and Tex's Messages handoff have their own cards. Each counts
  merged people reaching steps in timestamp order within 24 hours (sign-in:
  30 minutes), using `windowFunnel` on `toDateTime(timestamp)`. Percentages use
  the first step as denominator; gaps count people not yet at the next step.
  Recent visits may still progress. Only `app_analytics_version >= 2` events
  qualify, so historical traffic without the new instrumentation cannot look
  like abandonment. An empty funnel says unmeasured, not zero conversion.
  Definitions are fixed in `packages/shared/src/usageJourneys.ts`.
- **Friction.** Failed or refused signups, code verification failures, save
  timeouts and queued offline saves show attempt counts and unique people.
  Successes and unknown result strings are excluded from that panel. A queued
  save is pending; a Messages click is a handoff, not proof of a sent text.
- **Time in app is active time.** `features/observability/activeTime.ts` sends
  `app_active` every thirty seconds while the tab is in front and somebody
  touched, typed, scrolled or moved the pointer in the last two minutes (a
  native app: while it is in the foreground). A session's time is its number of
  thirty-second stretches with any event in them, so a tab left open does not
  count and the last screen is not lost.
- **First-party ingest.** On context.lc, tex.lc and their staging hosts the
  web SDK sends to `<origin>/ingest`, which the router forwards to PostHog
  (`infra/router/src/analyticsIngest.ts`), so blockers that drop PostHog's own
  address do not hide visits. The router forwards an allowlist of headers:
  never the session cookie, an `Authorization` header or the visitor's IP, and
  it drops any `Set-Cookie` in PostHog's answer.
- **Who is not counted.** People who turned off Screen counts, and visits from
  before the tick and the button names shipped (their time is the gap between
  screens, a floor).
- **Setup.** A PostHog personal API key with the `query:read` scope, in
  1Password as `POSTHOG_PERSONAL_API_KEY`, and the project's numeric id as
  `POSTHOG_PROJECT_ID`, both synced to the GitHub environments and pushed to
  Convex by `deploy-convex.yml`. Without the key the tab says PostHog isn't
  connected; nothing else depends on it. Use the private `production` and
  `staging` vault fields. The staff report reads production metrics in both
  deployments, with project access restricted to that production project.
  Retry/Refresh asks again without reloading the app. Never put this private
  key in an `EXPO_PUBLIC_` variable.

## Sign-up channels

Each new account gets one sign-up channel (Dev2, 2026-11-28), read by the team's sign-up tally (`data/usage/sign-ups.csv` in the team workspace) and the
Growth metrics. The flow:

1. **First touch, web only, before sign-in.** `apps/mobile/features/auth/firstTouch.ts` keeps, in local storage, the
   referrer's origin (never its path or query, and none for our own hosts), `utm_source`, `utm_medium`, `ref`, and the
   landing path's first segment from a fixed list (`/other` for anything else, so no share token or handle). No other
   query key is read.
2. **Sent with the sign-up.** `waitlist.enter` and `phoneSignIn.start` store it on a new waitlist row; after sign-in
   the app sends it once to `signupChannels.fromApp`, which counts it only for an account made in the last hour.
3. **One channel on the account.** `signupChannelOf` (`packages/shared/src/signupChannel.ts`) turns the touch, and
   what the server knows (an invitation or referral waiting for the address, a guest pass, an account set up by
   texting Tex), into one of `ai`, `search`, `social`, `invite`, `direct`, `other`, `tex`, `agent`. Only the word is
   kept, in `signupChannels`, written once and deleted with the account.
4. **Into the sheet.** `usagePeople.exportRows` adds `channel` to each sign-up; `runUsage.js` writes a real exported
   channel over a held `unknown` or empty one, and keeps the held value when the export has none, so a hand
   correction survives. Accounts made before this shipped have no channel and stay `unknown`: nothing is backfilled.
5. **"How did you hear about us?"** (Dev2, 2026-11-28). The handle screen shows five optional chips under Claim
   (`HeardChips.tsx`) only when the browser saw no referrer, utm or ref and the account's channel is `direct` or not
   yet written. One answer (`signupChannels.heard`, within a day of sign-up) replaces `direct` with search, ai,
   social, invite or other; a channel anything else named is never replaced, and a second answer changes nothing.

## Configuration

Set these in the EAS environment used by each build/update. The sample rates
accept numbers from `0` to `1` and default to `0.1` in production.

```text
EXPO_PUBLIC_SENTRY_DSN
EXPO_PUBLIC_SENTRY_TRACES_SAMPLE_RATE
SENTRY_AUTH_TOKEN
SENTRY_ORG
SENTRY_PROJECT

EXPO_PUBLIC_POSTHOG_KEY
EXPO_PUBLIC_POSTHOG_HOST
EXPO_PUBLIC_POSTHOG_REPLAY_SAMPLE_RATE
```

The `EXPO_PUBLIC_*` values are public ingest configuration, not administrative
credentials. `SENTRY_AUTH_TOKEN` is private and is used only by the build to
upload source maps.

Sentry adds native code. It is deliberately listed as `gated` in
`apps/mobile/native-deps.json`, and the runtime check disables native capture on
older binaries that receive a newer OTA bundle. A fresh EAS build is required
before native crashes become available. PostHog analytics is cross-platform;
masked replay is web-only and does not need a native bridge.

Convex backend exceptions use Convex's own exception-reporting integrations rather
than the mobile SDK: Sentry today, and PostHog Error Tracking for the move
(below). Configure it independently for every Convex deployment in
Deployment Settings → Integrations, using the same Sentry DSN and a static
`service=context-control-plane` tag. The production integration is expected to
be Active; mobile/EAS environment variables do not configure it.

In PostHog, keep **Record user sessions** enabled, remove stale authorized-domain
allowlists, select total-privacy masking, and leave console-log, canvas, network,
header, and payload capture disabled. SDK masking remains the primary boundary;
the project settings are defense in depth.

## Moving errors to PostHog (SUPA-256)

Asked for by the owner (2026-12-18): PostHog holds every error except native
crashes, inside its free 100,000 exceptions a month. Capture is on for everyone;
each switch is the way back. Both tools run for a day, then Sentry's copy ends.

| Part | What reaches PostHog | Back to Sentry alone | Ends the Sentry copy |
| --- | --- | --- | --- |
| Web | Error class, first-party frames, deployment, build, Sentry's id for the same error (`runtime.web.ts`) | repository variable `POSTHOG_ERRORS_ENABLED=false`, next deploy | repository variable `SENTRY_WEB=off`, next deploy |
| Gateway, incident inbox | Error class, which door caught it, and our own file, function, line and column for each stack frame (`packages/shared/src/stackFrames.cjs`); the gateway sends each class and door once a minute at most (`apps/mcp/src/observability/errorCapture.js`) | the same variable | never sent to Sentry |
| Convex | What Convex's integration sends: message, stack, function, request id and the caller's token identifier | turn off the PostHog card | turn off the Sentry card |
| Feedback | That a report was sent; the report itself is a private note | `FEEDBACK_DESTINATION=sentry` on the deployment | `FEEDBACK_DESTINATION=notes` |
| Incident notes | nothing; PostHog's alert files the note | delete the alert | delete Sentry's webhook |

A message is never sent from the web or a Worker: it can hold a note's words.
Nor is a web function's name: each frame says `?`, because PostHog's reader
rejects the whole event, and so files no issue or alert, when the field is absent.
Convex's integrations send it as Convex always has to Sentry, and nothing in
this repository can scrub that, so turning on its PostHog card is a choice made
in the dashboard: Deployment Settings → Integrations → PostHog Error Tracking,
with the project's public token.

**Source maps.** `build-web.yml` exports maps, uploads them with
`posthog-cli` and deletes them before the site is packaged, whether or not the
upload worked. A failed upload leaves that build's stacks unreadable and never
holds a release. Repository variable `POSTHOG_WEB_SOURCEMAPS=0` turns it off.

The gateway and the incident inbox each run as one bundled file, so a frame's
line is a line of that file. A job of its own (`upload-server-source-map.yml`),
with PostHog's key and no other secret, builds the bundle once more and uploads its
map (`scripts/server-source-map.mjs`). The deploy builds what it is about to ship
and, only when that is the bundle whose map was uploaded, hands the Worker
`ERROR_SOURCE_MAP`: the file, the map's id and which lines are ours. The Worker leaves out every
frame outside those lines, a dependency's included, and PostHog reads the rest
back as our files. The stack's text is never read, because it starts with the
error's message; frames come from V8's call sites. When the upload fails, that
deploy's errors carry no frames and the deploy goes on. Repository variable
`SERVER_SOURCE_MAPS=0` turns it off.

**Alerts.** In PostHog, Error tracking → Alerting → HTTP Webhook, for issue
created and issue reopened: the inbox Worker's address with the path
`/posthog`, signature format *HMAC-SHA256 of the body*, the signing secret
stored as `POSTHOG_WEBHOOK_SECRET` (at least 24 characters), and this body:

```json
{
  "event": "{event.event}",
  "issue_id": "{event.distinct_id}",
  "environment": "{event.properties.app_env}",
  "severity": "{event.properties.level}"
}
```

Until that secret is set, `/posthog` answers 404.

## Release verification

**PostHog source maps (SUPA-256, moving web errors from Sentry to PostHog).**
Before web errors go to PostHog, the `PostHog source map check` workflow
(`.github/workflows/posthog-sourcemap-check.yml`, manual, from `main`) proves
that `POSTHOG_PERSONAL_API_KEY` can upload source maps: it bundles a made-up
script, uploads its map with `posthog-cli`, sends one made-up `$exception`
tagged `app_env: ci-check`, and reads it back until PostHog resolves the frame
to the made-up file and line. A refusal at `inject` or `upload` means the key
lacks error tracking scopes; the slice waits for a key that has them.

**Error volume (SUPA-256).** The `Error volume check` workflow
(`.github/workflows/error-volume-check.yml`, manual, from `main`) reads 30 days
of errors from Sentry and PostHog and says whether they fit PostHog's free
100,000 a month, and whether production web errors, and server errors, read back with our source. Its
log is public, so it prints bands and yes or no, never a count.

For staging first:

1. Produce a new EAS build so the Sentry native module is linked.
2. Confirm the build uploaded Hermes source maps to Sentry.
3. Launch the app, sign in, move through two screens, and trigger a controlled
   render error in a non-production build.
4. In Sentry, confirm the issue has readable application frames, an internal
   user id, environment/release data, and a `posthog.session_id` tag.
5. Trigger one controlled, non-mutating Convex authorization error and confirm
   it arrives in the same Sentry project with `service=context-control-plane`,
   the Convex function name/type, deployment, environment, and request id.
6. In PostHog web, confirm the matching session has screen events and a replay
   in which text and images are masked. On native, confirm analytics only and no
   replay.
7. Inspect both payloads and verify there is no email, context handle, note path,
   note body, OAuth code, share token, or storage credential.

## Quiet incident inbox and alerts

A signed webhook from Sentry, or a signed alert from PostHog, files each newly created issue as one compact note under the configured
Context incident prefix. The note contains a generic `What is happening`
sentence, bounded Sentry identifiers, closed severity and environment values,
and a link back to the issue. Vendor-supplied error text, raw events, stack traces,
note content, and request payloads are not copied. A stable issue id produces a
stable note path, so retries and recurrences do not create a stream of duplicate
files.

`infra/sentry-worker` owns this adapter. Its request cannot choose a workspace
or path, and a foreign Sentry project is ignored. A singleton Durable Object
serializes Context OAuth refresh-token rotation. A failed Context write returns
`503`, allowing Sentry to retry.

Routine per-issue email notifications for the production Context project are
disabled. The Context incident folder is the quiet review queue; urgent
notifications should be reserved for an explicit outage or sustained-impact
monitor, not every new exception.

## Product analytics and drop-off

Keep the existing project's ingest key. Every event has `app_env` (production,
staging, development), `app_product` (context, tex), `app_platform` and
`app_build`. Filter dashboards to `app_env = production`, then break down by
product and platform. Internal Convex ids stitch signed-in sessions to the
same person; no email, phone, workspace name or note title is sent.

Web navigation sends `$pageview` for Web Analytics and `$screen` for the
cross-platform screen path. Use one of these in an insight; adding them counts
a visit twice. Expo Router owns pageviews; SDK automatic pageviews remain off.
Pageleave events enable exit and scroll-depth analysis. Early screen and
product events share a bounded ordered queue while the SDK loads. Signing out
or switching analytics off discards that queue.

### Event catalog

| Event | When it happens | Safe properties |
| --- | --- | --- |
| `signup_started` | First nonempty phone/email edit in a form | method |
| `signup_submitted` | Number/address is submitted or a code is requested again | method, source (email), resend |
| `signup_result` | Server accepts the waitlist entry or answers the code request | method, result, source (email), resend |
| `signin_code_submitted` | A complete code is submitted | method, source (email) |
| `signin_code_result` | Auth explicitly succeeds or refuses the code | method, result, source (email) |
| `onboarding_step_viewed` | A visible wizard step changes | step, resumed |
| `workspace_created` | Workspace creation succeeds | kind |
| `onboarding_completed` | The wizard hands off to the console | step, resumed |
| `note_opened` | The main editor displays a loaded note or cached copy | cached |
| `note_save_started` | The editor starts its bucket write | none |
| `note_save_result` | That write succeeds, fails, times out, or is queued offline | result |
| `visit_started` | A web page loads | source, from `VISIT_SOURCES` |
| `visit_touched` | The first tap, key, wheel or touch after a web page loads | none |
| `$bot_pageview` | The SDK recognizes a crawler or automated browser | the pageview's own |
| `button_tapped` | A named console action is pressed | button, from `USAGE_BUTTONS` |
| `landing_cta_clicked` | Tex header navigation is pressed | action, placement |
| `tex_messages_opened` | Open Messages is pressed | first_text |
| `tex_contact_downloaded` | Save Tex's contact is pressed | none |
| `tex_console_opened` | Open console on the Text Tex page is pressed | none |

`signup_result = joined` is a waitlist conversion, **not** an activated account.
`already` is an existing waitlist entry, `sent` is an accepted code request,
and failure values identify which step needs attention. `tex_messages_opened`
means the Messages handoff was clicked, not that a text was sent or received.
Save events cover the main editor's conditional bucket-write path; a queued
write is not a successful remote save, and collaboration sync is separate.
No event contains the form's value, OTP, optional waitlist answer, backend
error text, file path, contact card, or Messages URL.

### Dashboard recipes

Build these in the existing PostHog project, with a 30-day reporting window:

1. **Acquisition:** daily unique people with `$pageview`, broken down by
   `app_product`. The homepage step filters `$screen_name = /`.
2. **Waitlist conversion:** homepage `$pageview` → `signup_started` →
   `signup_submitted` (`resend = false`) → `signup_result` (`result = joined`).
   Use an ordered funnel with a one-day conversion window; show drop-off and
   median time between steps. Break down by product and method.
3. **Code verification:** `signup_result` (`result = sent`, `resend = false`)
   → `signin_code_submitted` → `signin_code_result` (`result = success`).
   Use a 30-minute window. Keep admitted sign-ins separate from waitlist joins.
4. **Context activation:** `signin_code_result` (`result = success`) →
   `onboarding_completed` → `note_opened`, filtered to Context. A separate
   wizard funnel uses `onboarding_step_viewed` steps `name` → `fork` →
   `onboarding_completed`, filtered to `resumed = false`; the BYO path has
   optional `storage` and `dryrun` steps rather than mandatory funnel steps.
5. **Tex handoff:** `signin_code_result` (`result = success`) →
   `$pageview` (`$screen_name = /text`) → `tex_messages_opened`, filtered to Tex.
6. **Friction:** trend failed sign-up/code/save results and save timeouts;
   break down `button_tapped` by `button`; use `$screen` in Paths and inspect
   the masked recordings behind a failed funnel step.

### Clicks, heatmaps and recordings

Only `/` enables heatmaps and DOM autocapture, and autocapture accepts clicks
on explicitly tagged `[data-analytics-action]` controls only. The SDK masks
all text and attributes. The final outbound filter also drops element chains,
classes, hrefs, element text, document titles, and arbitrary DOM-added
properties. Semantic product events identify the actions without these fields.
Private screens retain named console actions and masked recordings; they never
enable DOM autocapture or heatmaps. Heatmap buffers are checked again before
sending because the SDK keys them by raw URLs: only homepage coordinates are
kept, under a URL with no query or fragment. Navigating in the SPA switches
heatmaps and autocapture with the visible screen.

Web replay remains sampled at 10% in production and globally masks text and
sensitive media. Native replay remains disabled. The existing Privacy &
feedback switches govern the new events and heatmaps too. No project migration,
new key, increased replay sample rate, or billing change is needed.

Allowed property classes remain boolean capability/state, coarse role,
provider name, result enum, duration/count, release/build, and sanitized route.
Never add a free-form string from a user or backend error response.

## Incident loop

Start with Sentry to identify the release and failure. Use its
`posthog.session_id` tag to find the masked replay, reproduce against staging,
and record the root cause and repair in the active `1-projects/context-lc`
notes. If a privacy-sensitive value reaches either vendor, pause that pipeline,
delete the affected event/replay in the vendor, update the redaction rule and
regression test, then resume collection.
