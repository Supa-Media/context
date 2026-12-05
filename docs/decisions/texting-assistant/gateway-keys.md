# Tex's Worker may hold the same keys (2026-11-29)

Decided by the owner, 2026-11-29: "Yes, allow Tex's Worker to hold the model keys as Cloudflare secrets." This is an exception to non-negotiable 1 in `CLAUDE.md`.

- **Allowed:** Tex's Worker, deployed from Tex's own repository, holds the gateway's five model settings, `AI_GATEWAY_ACCOUNT_ID`, `AI_GATEWAY_ID`, `AI_GATEWAY_TOKEN`, `AI_KEY_USE` and `ANTHROPIC_CREDIT_KEY`, as Cloudflare Worker secrets. Only that repository's deploy workflow sets them, through `wrangler secret bulk`. Each preview of the Worker gets the same five from the same secrets, set only by the preview workflow.
- **Bounds, the same as before this line:** Worker secrets only, encrypted at rest by Cloudflare and read into the Worker's environment at request time. Never in a Durable Object, a bucket, a note, a log, a URL or a device. They are the gateway's own keys from the same GitHub secrets: no new key, no new vendor, no wider scope.
- **Still with Context:** every model round is metered on the person over Context's door, and vault credentials stay in the gateway, decrypted only there.

## Tex's Worker may hold one read-only analytics token (2026-11-29)

Decided by the owner (Seyi, 2026-11-29 8:52 PM ET, via Grok Bot): "Yes, Tex can hold the read-only analytics key." This widens the exception above, which allowed only the five model settings and no new key.

- Allowed: Tex's Worker (`context-agent`) holds `CLOUDFLARE_ANALYTICS_TOKEN` as a Cloudflare Worker secret, so `texStats` and `texSpend` read Cloudflare analytics in Tex and the admin pages ask Tex for them. It is the existing token (Account Analytics: Read on the gateway's account), copied into the tex `production` environment. No new token, no new vendor, no cost.
- Only `.github/workflows/deploy-agent-worker.yml` sets it (the same `wrangler secret bulk` list). Previews don't get it unless the owner says so.
- Same bounds as the model keys: never in a Durable Object, a bucket, a note, a log, a URL or a device. It is read-only, so it can't change anything in the account.
- Rejected: B, where Context's gateway reads the numbers (Context would keep naming Tex's datasets after the split), and C, where they stay in Convex (the goal is off Convex).

## Tex holds its own search, maps, and transcription secrets (2026-11-29)

Decided by Architect (2026-11-29 10:30 PM ET), on a Reviewer finding that Tex's Worker held copies of Context's search, maps and transcription keys. Grok Bot asked Architect to decide; Product was fine with (b) if keys are named; Reviewer leaned (a). Architect picks (c).

- Allowed: Tex's Worker (`context-agent`) holds Tex-owned `BRAVE_SEARCH_API_KEY`, `GOOGLE_MAPS_KEY`, `TRANSCRIBE_WORKER_URL` and `TRANSCRIBE_WORKER_SECRET` as Cloudflare Worker secrets. Context keeps its own values of those names. The keys are not shared.
- Only `.github/workflows/deploy-agent-worker.yml` in Supa-Media/tex sets them (the same `wrangler secret bulk` list). Same bounds as the model keys: never in a Durable Object, a bucket, a note, a log, a URL or a device.
- Brave: a second API key on the existing Search plan (up to 10 keys per plan, credits and rate limits are shared). Docs: https://api-dashboard.search.brave.com/documentation/resources/help-feedback
- Google Maps: a second API key in the existing Google Cloud project, restricted to the Geocoding API and Maps Static API (what Tex calls in its visuals code). Creating a key is free; billing is by usage. Docs: https://developers.google.com/maps/api-security-best-practices
- Transcription: the provider is Cloudflare Workers AI Whisper (`@cf/openai/whisper-large-v3-turbo`, fallback `@cf/openai/whisper`), via `infra/transcribe-worker`. Tex gets its own transcribe Worker and a Tex-only Bearer secret. Do not share the gateway's `TRANSCRIBE_WORKER_SECRET`, and do not add Tex as a second caller of `context-transcribe` (that Worker is built for one caller, the control plane; `infra/transcribe-worker/src/auth.ts`). Tex meters its own voice-message transcription (today the ceiling is `consumeTranscribeBudget` in the control plane, which Tex bypasses when it holds the gateway secret; #4716).
- No new vendor, no new paid plan, no privacy change. Minting and setting the GitHub / Worker secrets is Grok Bot's (Seyi's rule); Tex's pull requests wire the names and wait for those values to be present.
- Rejected: (a), move the calls behind a Context endpoint (a Tex-to-Context runtime hop against the split). (b), widen the exception and keep sharing Context's keys (common blast radius; transcription stays unmetered).

## Tex's Worker may hold a TinyFish search key (2026-12-04)

Owner exception: Seyi, 2026-12-04 2:34 PM ET, relayed by Grok Bot: "Okay go ahead and do this. I think tiny fish free first sounds good... fall back to Cloudflare... allow people up to like a dollar a day of web searches... images go on Brave." TinyFish is a new vendor, which the bounds above otherwise rule out, so the owner's words are this exception.

- Allowed: Tex's Worker (`context-agent`) holds `TINYFISH_API_KEY`, a key on TinyFish's free Hobby plan, as a Cloudflare Worker secret. It is Tex's own; Context holds no TinyFish key and calls no TinyFish API.
- Set the same way as the keys above: from the 1Password vault through Tex's deploy workflow (`wrangler secret bulk`), never in a Durable Object, a bucket, a note, a log, a URL or a device. The key goes in the `X-API-Key` header, never in the address.
- What it is for: Tex's web search chain, behind `TEX_SEARCH_CHAIN` (off until a staging day and the replay gate): TinyFish first; Cloudflare Web Search (Ceramic) through the AI Gateway Tex already holds, on a TinyFish error, timeout or 429; Brave for picture searches only. Cloudflare Web Search adds no key: it is the existing AI binding and AI Gateway, billed to the same credits.
- Spend: Tex meters every search itself and fails closed: $1 per person per UTC day, 2,000 searches a UTC day across Tex, and $5 a UTC month across the organization, at list price (TinyFish $0 on Hobby, $0.005 if paid; Ceramic $0.00025; Brave $0.005). Context's own Brave searches share Brave's plan but stay outside Tex's cap; Finance watches the plan.
- No new paid plan and no privacy change: a search query goes to a search provider, as it did with Brave (`docs/decisions/texting-assistant.md`, "The agent searches the web on its own").
