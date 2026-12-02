# Setting somebody up by text: name first, and an SMS proves itself with a code (2026-12-01)

**Decided** by Sayo (through Billy, 10:52 PM ET Nov 30, Tex onboarding decision 1): Tex asks a new person for their
name, suggests a handle made from it, and takes their own handle instead if they send one. A name Tex already has, or
one the first text introduced ("I'm Ada"), skips the question. Built in `apps/convex/functions/textSetup.ts` and
`functions/lib/textSetup/nameFirst.ts`; the texts themselves are Tex's (its `worker/setup.ts`).

## What holds

- **Still a fixed exchange.** No model runs before the phone is linked. The Worker cuts a short name, one word, a yes
  or six digits out of the text and sends only those; `/agent-texts/setup` holds each to its shape.
- **A courtesy is never the pick.** The Worker's yes is the strict send-it yes, so "good" or "great" arrives as one
  word. With a handle on offer, `nameFirst.ts` `acceptsOffer` takes it as accepting the offer; with none on offer it
  is refused like a greeting, so nobody becomes @good or @hi (staging, 2026-12-02). `textSetupNameFirst.test.ts`
  fails if it is reversed.
- **The name lands on the account** (`users.name`, and the personal workspace's display name) only when the account
  has none.
- **An SMS's words alone never make an account.** Anyone can send an SMS showing somebody else's number. Over SMS, a
  picked handle waits as `pending` and Tex texts the number a six-digit code; texting it back sets the account up.
  The code reaches only the real number, so this is the proof phone sign-in takes, no more. It is kept as a keyed
  hash (`lib/oneTimeCodes.ts`, purpose `text-setup`), bound to that one pick, replaced by a new pick, and dropped
  after five wrong tries, under the same twenty-texts-an-hour limit. Before this, an SMS-only phone could not get
  past the handle step at all.
- **Switched on per deployment.** The copy waits on Sayo's sign-off, so the flow runs on staging and previews only,
  and where `TEX_NAME_FIRST_SETUP=on`. A Worker must also ask for it (`flow: "name"`), so an older Worker keeps the
  handle-first exchange, where an SMS's word is still never taken.

## After the name, the about-you comes before Gmail (2026-12-01)

Tex onboarding A2 step 4 (same approval). Where this flow runs, `POST /agent-texts/ready` answers a Worker that asks
with `steps: ["about_you"]` with `next: "about_you"` beside the link: Tex asks the short about-you from facts first and
sends the Gmail link later, when he offers Gmail (Tex's `worker/setupSteps.ts`). The link is still minted per call,
kept only as a hash, and signs in only the phone it was texted to. Elsewhere, and for a Worker that doesn't ask, the
answer is unchanged. `apps/convex/__tests__/textSignIn.test.ts` fails if `next` is said where the flow is off.

## What reversing it costs

Taking an SMS's handle without the code lets anyone who fakes a number create an account and a workspace on it under
a handle they chose. `apps/convex/__tests__/textSetupNameFirst.test.ts` fails if a pick is set up without its code,
if any code is accepted, if wrong tries never drop the pick, or if the flow runs where it is not switched on.
