# Sign-in codes come from Tex's line, and a chat link never signs in by itself (2026-12-01)

**Decided** by Sayo and Billy (Q14 of the Tex onboarding doc, 2026-11-30: "no auto-login from a chat link; the link
opens sign-in, and Tex sends a code to the same number; email login stays"), and requirement 8 of the Sayo and Seyi
meeting ("if the person has Tex, send the code from Tex over text, and keep the email login too"). Built on Billy's
conditions of 2026-12-01: the person types the code back, a link never logs anyone in, codes are short-lived and
single-use, and attempts are rate-limited.

## What holds

- **A phone that texts Tex gets its code in that thread.** `phoneCodes.textCode` mints the six-digit code, keeps only
  its keyed hash, and asks Tex's Worker (`POST <TEX_AGENT_ORIGIN>/sign-in-code`, behind `AGENT_WORKER_SECRET`) to
  text it into that phone's own 1:1 chat (`functions/lib/texLineCodes.ts`). "Texts Tex" means a `phoneLinks` row.
  Tex records that a code went, never the code, so the model never sees it.
- **Anything else goes by SMS, as before.** No `phoneLinks` row, no `TEX_AGENT_ORIGIN`, or any answer from Tex but
  `sent` (no chat, a refusal, a timeout after eight seconds): the code goes through Context's SMS sender, and the code
  Tex was handed is withdrawn so it signs nobody in.
- **The code is the same code.** Six digits, typed back, good once, for ten minutes, five wrong tries, and the
  sign-in page's limits (five sends a phone an hour, three hundred an hour in all, ten checks a phone an hour). Email
  sign-in is unchanged.
- **The link Tex texts opens sign-in.** `/signin/<token>` is a page with one button, "Text me a code". Opening the page
  sends nothing (Dev, 2026-12-21: "it's weird getting a code the user didn't explicitly ask for"). The button texts
  that phone a code and the page asks for it; it is handed the phone's last four digits and where to go, nothing that
  signs in. A press that sends nothing says so and leaves the button there, never the email sign-in, and a link past
  its day says it expired. Before this it minted a ten-digit code the page signed
  in with at once, so a forwarded link signed in whoever opened it first.
- **The link opens as often as it is tapped, for a day** (Dev, 2026-12-21: "why can't it work for multiple clicks but
  just remain gated on the code sent"). It opened once until then. A browser that loaded the page twice, a
  millisecond apart, spent the link on the first load and sent the person to the email sign-in on the second. Opening
  it once added nothing the code does not already hold: a link signs nobody in. A later opening asks for the code
  already texted, and texts another only when none is live (used, expired, or out of tries), because a new code ends
  the one before it. Two openings at once text one code. The same hourly limits hold however often it is opened.
  The button also tries again by itself, for about eight seconds, when its connection drops under it
  (`apps/mobile/__tests__/signInLink.test.ts`).
- **Where `TEX_AGENT_ORIGIN` comes from.** Production and staging read Tex's Worker's workers.dev host from
  Cloudflare at deploy time (`deploy-convex.yml`, `deploy-staging.yml`); a preview uses its own Tex Worker
  (`packages/sandbox/src/convex-env.mjs`), where a code for a simulator number lands in its simulator thread.

## What reversing it costs

Letting a link sign in again means a forwarded or leaked link is a session for whoever opens it.
`apps/convex/__tests__/textSignIn.test.ts` fails if opening a link hands back anything that signs in,
if a second opening is turned away or texts a second code while one is live, or if a link outlives its day.
`apps/convex/__tests__/texLineCodes.test.ts` fails if a phone that does not text Tex reaches Tex's Worker, if a code
Tex did not send still signs in, or if any answer but `sent` counts as sent.
