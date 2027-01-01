# A meeting keeps its own language

The cloud model hears every piece of a meeting alone and guesses its language alone, so one unclear moment could come
back in Spanish or Russian in the middle of an English meeting. Longer pieces made that rarer
([why](./local-speech.md#a-phones-pieces-end-in-a-pause)). This stops most of what is left, with no new app version
(Jan 1, 2027).

1. The worker lets the model guess, as before. When it was sure, the language goes back with the words.
2. The app counts those per recording, in memory (`features/recordings/meetingLanguage.ts`). Two sure pieces, and more
   than half of all sure pieces, make the meeting's language, which then goes with each piece as `usualLanguage`.
3. When the model is under 70% sure **and** guessed another language, the worker asks once more in the meeting's own
   and uses that. If that fails, is slow (10 seconds), hears nothing
   or refuses more of the sound as silence, the first words stay.

A sure guess always stands, so somebody who changes language is written down in the new one. Nothing is locked to
English, nobody sets a language, and none is stored or logged.

Measured with Whisper large v3 turbo on a computer: read speech (LibriSpeech, FLEURS) in English, Spanish, Portuguese and German,
pieces of 1.5 to 6 seconds, in simulated room noise, some with other people talking. Not the hosted model, and not a real iPhone:

| | How sure the model was |
|---|---|
| Wrong language, 5 pieces | 32% to 57% |
| Right language, clear pieces | 92% or more |
| Right language, pieces close to lost in noise | 30% to 99% |

Asked again in the right language, the three wrong pieces tried came back in it ("Gracias." became "Thank you."). The model's score for
its words can't choose between the two answers: for one Portuguese piece the Russian guess scored better.

- **The first pieces have no language to fall back on**, nor has a meeting split evenly between two.
- **A real change of language that is also unclear** is heard in the meeting's language, and may come back translated.
- **The second ask costs one more piece of audio**, only when the guess is unsure and different. The worker's log says
  `heardAgain`, never which language.
- Older apps send no language and older servers name none, so each keeps working with the other.

Tests: `infra/transcribe-worker/src/worker/language.test.ts`, `apps/mobile/__tests__/meetingLanguage.test.ts` and
`apps/convex/__tests__/meetingTranscribe/`.
