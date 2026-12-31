# Cloud transcription consent

## Speaking a message in the phone app is its own question (2026-12-24, SUPA-388)

The owner asked for the microphone in Agent Mail on the phone, and that it use
the recording meetings already have instead of waiting for a new App Store
build ("we already support meeting notes, this is the same thing").
So the phone app records with `expo-audio` and sends the recording through
`transcribeChunk`, both already in every build.

**A yes to meetings is not a yes to this, or the reverse.** The purpose is
different, so it is asked separately, once: *Use AI to type what you say?*. The
answer is `dictation` on the account's `transcriptionConsents` row, with its own
version (`DICTATION_CONSENT_VERSION`); the meetings version stays at 3. No table
was added. A row made for this answer alone has `version` 0, which every reader
treats as no answer about meetings. The app names what it is sending
(`about: "dictation"`) and the server checks that answer. Settings › Meetings ›
AI typing from your voice turns it off.

**A no holds on this phone until the account has it**
(`features/voice/dictationAnswer.ts`). The yes and the no go over the live
connection, so either can land late or, if the app closes first, never. A no is
therefore kept on the device under the account, as a meetings Turn off is, before
it is sent. It is kept when the switch goes off, on Not now while a yes is
saving, and when the person is told their yes didn't save. While it is kept, a
press asks the question whatever the account says, and the no is sent again when
the app next opens. It is cleared only when that no has landed, which the
connection's order puts after every earlier yes, or when a new Allow has saved. A
device that can't read what it kept opens no microphone. **Limits:** sign-out
empties the device's store, so a no that never reached the account is lost with
it, as for meetings. If the device refuses to store the no, it holds only until
the app closes. A no still waiting on the connection goes out as whoever is
signed in when it reconnects, so the next person there may be asked again.

**What we claim.** We don't keep the recording: the phone's copy is read into
memory and deleted as the recording ends, sent once, and never queued, so a
failure means saying it again. It goes as one request of its own, not over the live Convex connection, which keeps
what it could not send and sends it on reconnect. The request is stopped when the app gives up after a minute, when the
message is put away, and when the switch goes off. The policy adds what Cloudflare states about its
side, that inputs are not kept after the answer; that is Cloudflare's statement,
not something we measured.

**Known limit.** The iPhone's own microphone prompt in the installed build
speaks of meetings only, and its words change only with a new build. The next
build's prompt should cover both. Until then the app's own question is what says
what the recording is for.

**Reversing it:** leave `speech` out of `useLivePorts.tsx`; the button goes with
the next update. `apps/convex/__tests__/meetingTranscribe/dictationConsent.test.ts`
and `apps/mobile/__tests__/agentMail/phoneVoice.test.ts` hold the rules above.

## A voice message texted to Tex is its own yes (2026-10-28)

The owner texted Tex a 44-second iMessage voice memo and got back "I couldn't
open that voice message... type it out": the gate below had put Tex voice
messages behind the meeting question, and the owner's account had no yes to
the current version. The owner decided that sending Tex a voice message is
the request to hear it, exactly as texting words is the request to read them,
and that Tex never asks somebody to type out what it can listen to.
The owner added: Tex's AI use is a different entry point from the app App
Review looked at, and is not in the same category; consent questions written
for the app do not gate what people text Tex.

So `hearVoiceMessages` asks no consent and the control plane's consent route
no longer takes a `voiceMessage` kind. The meeting question still covers what it was
written for: the app recording a room, where the microphone permission was the
only signal. The privacy policy's transcription section says a voice message
sent to the assistant is transcribed without the question. A failed
transcription is tried once more; the sentences Tex gets for an unheard
message never ask for it typed.

**Reversing it** puts every voice memo from a person who never opened the app's
meeting screen back behind a question they were never shown.
`apps/mcp/test/agentAttachments.test.mjs` ("a texted voice message is heard
without the meeting-transcription question") fails.

## Name the current recipients before Allow, without a new binary (2026-10-28)

The owner subsequently approved naming the current providers in the short
question. Apple explicitly requested the recipient before sharing and said a
privacy policy alone is insufficient. Disclosure version 3 now names Cloudflare
for recording audio and Anthropic for transcripts and typed notes, with the
purpose next to each. The same question still covers transcripts and summaries.
A recipient or purpose change requires a version bump and a fresh affirmative
answer. Earlier generic version-2 answers do not authorize this disclosure.

The app and backend share the version. The existing stale-version refusal test
and the recipient/version pin prove old answers cannot send data; the short-copy
test checks both recipients and their data categories before the Allow button.
This is JavaScript/backend work only. The submitted build 12, native microphone
permission text, native dependencies and runtime stay unchanged. Historical
choices below are superseded where they conflict with this section.

## One short question covers transcripts and summaries, and names no provider (2026-10-28)

The owner reviewed the first dialog and asked for one consent screen, far
less wordy (no more than a line of text), because the provider for
transcription and for summaries may change at any time. So the dialog is now
*Use AI for meeting notes?*, one line saying meeting audio and notes go to our
AI providers to write transcripts and summaries, the privacy policy link, and
*Not now* / *Allow*. The privacy policy names the providers in use and is
updated when they change. The disclosure moved to `version: 2` because its
purpose grew (summaries); a provider change alone no longer bumps it.

Meeting summaries are gated by the same yes: the gateway's
`POST /meetings/summary` asks the control plane for the caller's own current
yes before any model call and answers `not_allowed` without it
(`apps/mcp/test/meetingSummary.test.mjs`), and the app does not start an
automatic summary without it. **Trade-off, stated plainly:** a new provider is
not asked about again, so the dialog alone does not tell somebody which
company receives their audio; the linked policy does. If App Review asks for
the provider on the dialog itself, that is the one line to add back.

## No audio goes to cloud transcription without the account's current yes (2026-10-28)

App Review rejected the iOS build under guidelines 5.1.1(i) and 5.1.2(i): the
app sent meeting audio to a third-party AI service with only the microphone
permission in front of it. The owner decided that a microphone permission is
not permission to send a recording to an AI provider, and asked for an
explicit question before the first upload, a way to take it back, and a
backend that refuses on its own.

**What is asked.** Before a recording that would be transcribed in the cloud
starts, the app shows *Allow cloud transcription?*, naming Cloudflare Workers
AI, what the audio may contain (the person's voice, other speakers, anything
personal said), a link to the privacy policy, and two buttons, *Not now* and
*Allow transcription*. The words live in `packages/shared/src/transcriptionConsent.ts`
so every surface and every test reads the same ones. *Not now* saves nothing
and starts a notes-only meeting: the recorder finds no yes and never opens the
microphone. There is no silent fallback to the cloud.

**Where the answer lives.** One `transcriptionConsents` row per account
(`apps/convex/functions/transcriptionConsent.ts`), holding the disclosure
`version` and `provider` it answered, `grantedAt`, and `withdrawnAt`. A yes
counts only when its version is the current `CLOUD_TRANSCRIPTION_DISCLOSURE.version`
and it has not been withdrawn. No row is a no, so existing accounts were not
opted in. The row is per account, never per workspace: one member's yes never
covers another member's voice. It is deleted with the account.

**Asked again.** Changing the purpose means bumping `version` (since 2026-10-28 the provider is not on the dialog, see above).
Every boundary then refuses old yeses and the app asks again, and Settings says
*Off until you allow it again*. `transcriptionConsent.test.ts` pins the
version/provider pair so a provider edited without a bump fails.

**Every boundary refuses, before any audio is read or any budget spent**, with
`TRANSCRIPTION_CONSENT_REQUIRED` (or the gateway's `meeting_forbidden`):

| Entry point | Who calls it | Check |
| --- | --- | --- |
| Convex `meetings/transcribe:transcribeChunk` | phone and web recorders, spool retries | the signed-in account's row |
| Gateway `POST /meetings/sessions/:id/transcribe` | the Mac app | `/gateway/transcription/consent` for the grant's own person; fails closed |
| Convex `demoTranscribe:transcribeDemoChunk` | the signed-out homepage demo | the press of *Allow transcription* in that tab sends the current version; any other value is refused |

**In the app.** `features/recordings/transcriber.ts` holds this device's view of the
answer. `useTranscriptionConsentSync` (signed-in layout) sets it from the live
query; loading, signed out and unmounted are all no. `resolveTranscriber()`
answers nothing for a cloud transcriber without a yes, the recorders refuse at
start before the permission prompt, and they read the answer again before every
chunk, so a withdrawal during a recording stops it with the next chunk and the
chunk is deleted, not queued. A definite no also empties the on-device spool
(`forgetSpooledAudio`), so nothing is sent after a relaunch either.

**Withdrawing.** Settings › Meetings › AI transcripts and summaries shows the answer
for every account, including one that said no. *Turn off* stops this device
first and empties its spool, then tells the account, so it holds even when the
save fails, and a local latch keeps this device off against a later answer from
the account that still says yes (a failed or pending save, a reconnect) until
the account is seen saying no or Allow is pressed here again. The Turn off is
also kept in the device's store under the account it was for
(`features/recordings/transcriptionWithdrawal.ts`), so a restart does not undo it:
the account's yes is used on this device only after that store is read, a kept
Turn off holds the device off and is sent again, and another account's answer
never clears it. A store that cannot be read holds the device off too
("unknown" is never "nothing kept") without resending anything, until Allow is
pressed here. **Limit:** sign-out empties the device's store, this key with it,
so a Turn off that never reached the account and is followed by a sign-out is
lost; the server's answer then stands, and the Settings row shows it. The account's no
reaches other devices through the live query and every server boundary refuses
from the moment it is saved. A chunk already in flight when Turn off is pressed
is not recalled, and the policy says so rather than promising an instant stop
everywhere.

**What we claim.** Context does not store the audio: the transcription Worker
has no storage binding (`infra/transcribe-worker/src/wranglerConfig.test.ts`
pins it). Cloudflare's Workers AI privacy statement says content is not used to
train models. The model is Whisper, authored by OpenAI, run by Cloudflare: the
audio goes to Cloudflare, not OpenAI. Nothing else about Cloudflare's retention
is claimed.

**Reversing it** (treating the microphone permission as enough, or checking
only in the app) sends audio to an AI provider from a client that never asked.
`apps/convex/__tests__/meetingTranscribe/consent.test.ts`,
`apps/mcp/test/meetings/transcribing.test.mjs` ("without a yes to cloud
transcription, a chunk is refused as forbidden"), `apps/mcp/test/agentAttachments.test.mjs`,
and `apps/mobile/__tests__/recordingsLive/` ("no consent, no microphone") fail.

### Other AI processing, and its consent status

Cloud transcription is not the only AI use. Each of these is named in the
privacy policy's *AI built into Context.lc* section and is not covered by this
question:

- **Texting assistant (Tex)**: the person's messages and the notes it reads go
  to Anthropic (through Cloudflare AI Gateway) or a Workers AI model. No
  question names those providers; texting it is the only signal, which is not
  informed consent to the provider.
- **Meeting summaries**: a meeting note's transcript and typed notes go to
  Anthropic's Haiku (through Cloudflare AI Gateway). Since 2026-10-28 only
  with the caller's yes to the same question (see the top of this file).
- **Search by meaning**: note text is embedded with Workers AI `bge-m3`.
- **Organizing and routing decisions**: Workers AI `clef` reads note text.
- **Reading files**: Workers AI `toMarkdown` turns attached files into text.
- **Emoji and Jev lookups**: short phrases, not notes.

Whether these need their own question is a separate decision; this one does
not decide it.
