# Recording as a service apps are offered

Context records; an app asks it to. `recordingsFor(app)` (`apps/mobile/features/recordings`) makes what one app is
offered, and `AppRecordings` in `@context/sdk/recordings` says what that is (SUPA-543, 2026-12-31). Meetings is the
first app to use it.

- **An app reaches only its own recordings.** The host says which app it is; a caller never does. For counts, sending,
  forgetting, previews, other tabs and starting, another app's id answers as if there were no such recording.
- **Whose a recording is comes from its id.** Every recording made before apps had their own is Meetings', and its id
  already starts with `mtg_`. So nothing new is stored beside the audio, and audio an older version left is still found,
  sent and counted. An app that is to record gets a prefix of its own first.
- **An app never gets audio.** Not a clip, a token, or the signed-out demo's queue, which the host keeps to itself. It
  gets words, counts, loudness, and a yes or no about consent.
- **The consent question is Context's.** The app says where to draw it and what to do after. It can't word it or answer it.
- **This holds apps we ship to the contract.** They run in the same page as Context, so it stops mistakes and shortcuts,
  not code set on breaking out.
- **Forgetting audio is for a discard the person confirmed.** There is no other reason to give.
- **An app that is switched off loses nothing.** Its kept audio stays on the device, unsent, until the app is back, the
  person signs out (which counts it and says so first) or they turn cloud transcription off. Nothing here deletes audio
  because an app went away.

What a "simplification" costs:

- Storing the app's name beside each clip instead of reading the id leaves every clip already on a device with no owner,
  so it would never be sent. The checks are in `recordingsUpgrade.test.ts`.
- Handing an app the recorder as it is gives it the demo's queue, which can read audio back. The check is `its audio
  stays with Context`, in `recordingsOffer.test.ts`.
