# Setting somebody up by text: name first, and an SMS proves itself with a code (2026-12-01)

**Decided** by Sayo (through Billy, 10:52 PM ET Nov 30, Tex onboarding decision 1): Tex asks a new person for their
name, suggests a handle made from it, and takes their own handle instead if they send one. A name the account already has
skips the question. Since 2026-12-21 Tex's model reads each text ([below](#tex-reads-the-text-code-checks-the-step-dev-2026-12-21)).
Built in `apps/convex/functions/textSetup.ts` and
`functions/lib/textSetup/nameFirst.ts`; the texts themselves are Tex's (its `worker/onboarding.ts`).

## What holds

- **Code decides every step.** Tex's onboarding turn reads the text and sends one thing: a name, a username or six
  digits. `/agent-texts/setup` holds each to its shape, and the rules below decide.
- **The name lands on the account** (`users.name`, and the personal workspace's display name) only when the account
  has none.
- **An SMS's words alone never make an account.** Anyone can send an SMS showing somebody else's number. Over SMS, a
  picked handle waits as `pending` and Tex texts the number a six-digit code; texting it back sets the account up.
  The code reaches only the real number, so this is the proof phone sign-in takes, no more. It is kept as a keyed
  hash (`lib/oneTimeCodes.ts`, purpose `text-setup`), bound to that one pick, replaced by a new pick, and dropped
  after five wrong tries, under the same twenty-texts-an-hour limit. Before this, an SMS-only phone could not get
  past the handle step at all.

## After the name, the about-you comes before Gmail (2026-12-01)

Tex onboarding A2 step 4 (same approval). On staging and previews, and where `TEX_NAME_FIRST_SETUP=on`,
`POST /agent-texts/ready` answers a Worker that asks with `steps: ["about_you"]` with `next: "about_you"` beside the link: Tex asks the short about-you from facts first and
sends the Gmail link later, when he offers Gmail (Tex's `worker/ready.ts`). The link is still minted per call,
kept only as a hash, and signs in only the phone it was texted to. Elsewhere, and for a Worker that doesn't ask, the
answer is unchanged. `apps/convex/__tests__/textSignIn.test.ts` fails if `next` is said where the switch is off.

## A Gmail connected from Tex's link ends back in Messages (Dev, 2026-12-21)

Dev: "after a user connects to gmail after coming from tex they are redirected to context workspace. it should redirect
them to their messages instead". The pages Tex's links open (`/signin/<token>`, `/add-gmail`) mark the tab for an hour
(`features/auth/gmailFirst/fromTex.ts`). Once Google returns, a marked tab offers "I'm done, back to Messages" and
"Add another Gmail", whichever page the connect was started from; a computer with no Messages is told to go back to
its phone. Nothing on it leads into a workspace. A connect started inside Context is unmarked and ends as before.

The page waits for the tap. Its first version opened Messages by itself once the Gmail landed, and Dev turned that
down the same evening: "they still need an opportunity to add their other gmails". It also told Tex they were done
before they were. `apps/mobile/__tests__/gmailBackToMessages.test.ts` fails if either is reversed.

## What reversing it costs

Taking an SMS's handle without the code lets anyone who fakes a number create an account and a workspace on it under
a handle they chose. `apps/convex/__tests__/textSetupNameFirst.test.ts` fails if a pick is set up without its code,
if any code is accepted, or if wrong tries never drop the pick.

## Tex reads the text, code checks the step (Dev, 2026-12-21)

A new person was offered @keianna and said "Yes that is good", "Yes I like the username" and "YES I DO". Each was
asked again: the Worker's yes was a fixed word list, and none of those texts was on it. Then "Bye", one word, became
her username. Dev: "We should fully just rely on the model/harness, and just give it signals if someone is or isn't
done with onboarding, and also give the onboarding skill."

So `flow: "model"` (`lib/textSetup/nameFirst.ts` `modelStep`): Tex's onboarding turn reads what they meant and calls a
tool that sends exactly one thing, the name they gave (`said.name`) or the username they chose or accepted
(`said.word`), or the code. No word list judges them here: not the filler around a name, not the greetings, not
"accepts the offer". `peek: true` (no `said`) answers where setup stands, the turn's signal, without taking a step,
counting against the hour or minting a code. Everything code decided before it still decides: who may be set up, the
username's format, the reserved list and whether it is taken, twenty steps an hour, and over SMS the code texted to
the number. `apps/convex/__tests__/textSetupModel.test.ts` fails if a word list judges what Tex sends, if a peek counts
or acts, or if an SMS pick is set up without its code.

**The old flows are gone (Seyi, 2026-12-22: "lets drop the old onboarding path").** Handle first (`candidate`, no
`flow`) and name first (`flow: "name"`, `said.yes`, `said.introduced`) were removed with their yes and greeting lists,
once Tex stopped calling them (tex#1071). The route refuses anything but `flow: "model"`, so a Tex Worker rolled back
to before tex#1071 can set nobody up. `cleanName`'s filler list stays, only for the name an account already has.
`TEX_NAME_FIRST_SETUP` stays for the ready answer above; setup no longer reads it. `textSetup.test.ts` fails if either
old flow is answered.

## Where they found Tex is the account's `ref` (SUPA-326, 2026-12-24)

An account made by text was only ever `tex`: the link the person came from was lost between tex.lc and their first
text. So tex.lc types it for them ("Hey Tex, found you on X. My name is ", wording approved by Sayo), Tex's Worker reads
the exact phrase, and the setup call names it as `source`, one of `TEXTED_SOURCES` (`packages/shared/src/signupChannel.ts`).
It waits on the unfinished setup and becomes the account's `ref` in `signupChannels`. The channel stays `tex`, so past
counts compare; a `ref` the waitlist row kept wins; the first source named stands.

It is for counting only (Torvalds as CTO, 2026-12-24). It never names a person, a device or a click, and never lets
anybody in or gives them anything. A source not on the list is dropped, never refused: refusing one would let an edited
text stop a sign-up. Nothing is backfilled. `apps/convex/__tests__/textSetupModel.test.ts` fails if any of this is reversed.

## A developer's test account on staging can be wiped by its phone (Dev, 2026-12-21)

`tex:fresh` puts a developer's own chat on staging's Context to try onboarding, and a number set up there once was never
new again. Dev chose to wipe the staging account each time. `POST /agent-texts/unlink` with `wipe: true` deletes the
number's account as `deleteAccount` does (`apps/convex/functions/lib/account/stagingWipe.ts`). It refuses before reading
a row unless this is the isolated staging deployment (`isIsolatedStaging`), and refuses the reviewer's and the
production test account and any account that alone owns a workspace somebody else is in. Dropping the deployment check
would let one leaked secret delete customers' accounts by phone number. Test: `apps/convex/__tests__/account/stagingWipe.test.ts`.
