# Incident inbox

This Worker turns each newly created Sentry issue (`/sentry`) or PostHog error
issue (`/posthog`) into one short, team-visible
note at a fixed path in Context. Repeated deliveries for the same issue
leave that note as it is instead of flooding the folder.

The adapter verifies Sentry's HMAC signature before parsing the body, accepts
only the configured Sentry project, and never stores vendor-supplied error
text, a raw event, or a stack trace. The generated note uses bounded issue
identifiers, closed severity and environment values, and a link rebuilt as the
issue's own page on the verified `sentry.io` host. The request cannot select a Context
workspace or destination folder.

PostHog's alerts follow the same rules with a secret of their own: the body's
HMAC-SHA256 in `X-Hub-Signature-256`, and only the issue id, environment and
severity are read. The alert's settings and body are in
[observability](../../docs/observability.md#moving-errors-to-posthog-supa-256).

## Authentication

The dedicated journey-test user is an editor of the destination workspace. Its
OAuth grant is stored as a refresh token plus public client id. Context access
tokens are short-lived and refresh tokens rotate, so a singleton Durable Object
serializes refreshes and persists the latest token pair. This prevents two
concurrent Sentry deliveries from replaying the same refresh token and revoking
the grant.

The grant has `context:read context:write` because the MCP transport currently
requires read scope before dispatching `tools/call`; the Worker itself exposes
only a fixed `write_note` operation. The service account is not a member of the
owner's personal context.

## Configuration

All values are Worker secrets and GitHub environment secrets sourced from the
matching 1Password items:

```text
SENTRY_WEBHOOK_CLIENT_SECRET
CONTEXT_MCP_REFRESH_TOKEN
CONTEXT_MCP_CLIENT_ID
CONTEXT_MCP_ENDPOINT
SENTRY_PROJECT_SLUG
SENTRY_INCIDENT_PREFIX
SENTRY_INBOX_URL
```

PostHog's two are optional: `POSTHOG_WEBHOOK_SECRET` turns `/posthog` on, and
`POSTHOG_PROJECT_ID` adds the issue's link.

`SENTRY_INBOX_URL` is used only by the deployment smoke check. The other six
values are synchronized to the Worker after deployment.

## Failure behavior

Invalid signatures are rejected without a write. Foreign projects are quietly
ignored. If token refresh or the Context write fails, the Worker returns `503`
so the sender retries instead of losing the issue, and logs Context's own code for
the refusal (`context_write_refused_FORBIDDEN`).

A second delivery of an alert whose note is already there is accepted and
changes nothing. An issue PostHog reopened rewrites its note.

Run `pnpm --filter @context/sentry-worker test` from the repository root.
