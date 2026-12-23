# Dev sign-in on previews and staging: Cloudflare Access, then a persona code (2026-12-01)

Requested by Billy (product) for Sayo; design reviewed with Architect.

**Decision.** A supa.media developer signs in to a preview or staging as one of
the fictional personas (`alpha` to `epsilon`) at `/dev-sign-in`, any time, with
no mailed code and no workflow to run. Production sign-in is untouched.

**How.**

1. Cloudflare Access (Zero Trust) sits in front of `/dev-sign-in` on
   `staging.context.lc` and `*.preview.context.lc`: two Access applications,
   so `DEV_SIGN_IN_ACCESS_AUD` lists both audience tags, comma-separated. Each
   preview's router gets `pr<N>.preview.context.lc` beside its workers.dev
   address (`deploy-preview.yml`, never fatal), because workers.dev hosts vary
   per pull request and one wildcard application covers the new name. The
   workers.dev address stays the preview's `APP_ORIGIN`, so `isIsolatedPreview`
   is unchanged. The policy lets in supa.media addresses, with a 12-hour
   session (Grok Bot, 2026-12-01). Access adds a signed token,
   `Cf-Access-Jwt-Assertion`, to every request it lets through.
2. The page (`apps/mobile/app/(auth)/dev-sign-in.tsx`) asks its own router for
   a code: `POST /dev-sign-in/code`. The router forwards only that token and the
   body to the control plane, and only when `DEV_SIGN_IN` is `on`, which only
   the staging and preview wrangler environments set
   (`infra/router/src/devSignIn.ts`).
3. The control plane's `POST /dev-sign-in/code`
   (`apps/convex/functions/lib/devSignIn.ts`, `devSignInRoute.ts`) answers only
   when `isIsolatedStaging` or `isIsolatedPreview` holds and both
   `DEV_SIGN_IN_ACCESS_TEAM_DOMAIN` and `DEV_SIGN_IN_ACCESS_AUD` are set; else 404.
   It verifies the token: RS256 under a key from the team's
   `/cdn-cgi/access/certs`, issuer the team domain, audience one of the listed
   tags, in date, and an `email` claim whose domain is exactly `supa.media`.
   Then it issues one persona code through `signInCodes.issue`, the path
   staging's scripts already use, and returns it once to that browser, which
   signs in through the ordinary `auth:signIn`. Nothing is mailed. Logs carry
   the persona and the email domain, never the address, token or code.

**Bots (2026-12-22).** Seyi decided, at 5:12 PM ET on Dec 22, that bots may sign
in to test copies (staging and pull request previews) as the made-up personas,
"from now on" ([Seyi’s decision](https://context.lc/console/supa/projects/context-managed-cto/about.md)): test copies only, never production, a real workspace or a real
person's account. A bot holds a Cloudflare Access service token; Access adds
the same signed `Cf-Access-Jwt-Assertion`, with a `common_name` client id and
no email. The control plane accepts it only when that client id is listed in
`DEV_SIGN_IN_BOT_CLIENT_IDS` (ids are not secrets; the token's secret half
never reaches this code, notes or logs; unset means no bot may), after the same
signature, issuer, audience and date checks, on the same deployments. The log
says `bot-service-token`, never the client id. Everything below applies unchanged.

**Production is refused three ways**: the deployment check, the two values
production is never given (`scripts/staging-env.mjs` names them for staging,
which previews copy), and `issueTarget`, which issues a persona nowhere else.
The router's `DEV_SIGN_IN` flag is a fourth, on the way in.

**What a simplification would cost.** Dropping the signature or audience check
makes the route a persona sign-in for anyone who can reach a `.convex.site`
host. Dropping the domain check lets any identity Access admits, including a
personal GitHub address, sign in. Moving the check to the router alone leaves
the control plane trusting a header.

**Note on GitHub sign-ins.** The control plane requires a supa.media address in
the token. A Supa-Media org member signing in to Access through GitHub passes
only when GitHub hands Access a supa.media email.

**Tests.** `apps/convex/__tests__/devSignIn.test.ts` (production, staging and
previews without the values, every token refusal, the log contents) and
`infra/router/src/devSignIn.test.ts` (what is forwarded, and that production's
config has no flag).
