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
- **An app that is switched off loses nothing.** Saving carries on with its pages gone: the controller and the pill stay
  mounted by the signed-in app (`app/(app)/_layout.tsx`), never behind an app's switch. What can't be finished is named
  in Settings › Apps, under the app that was turned off, with Send now, Copy where sending can't help, and Delete, which
  asks first and touches no saved note (`meetings/leftWaiting.ts`, `console/plugins/appsWaiting.ts`). It is each
  device's own: a phone names only what the phone holds. One device keeps every workspace's meetings together, so a
  workspace's page names, sends and deletes only the ones bound for it. Nothing deletes audio because an app went away.

What a "simplification" costs:

- Storing the app's name beside each clip instead of reading the id leaves every clip already on a device with no owner,
  so it would never be sent. The checks are in `recordingsUpgrade.test.ts`.
- Handing an app the recorder as it is gives it the demo's queue, which can read audio back. The check is `its audio
  stays with Context`, in `recordingsOffer.test.ts`.
- Taking the line away, or stopping the controller with the switch, leaves audio on a device that nobody is told of. The
  checks are in `meetingsController/leftWaiting.test.ts` and `appsPanel.test.ts`.

## The recorders before this one are deleted (2026-12-31)

`features/meetings/capture/` held a recorder of Meetings' own for the phone, the browser and the Mac app
(`audio.ts`, `audio.web.ts`, `desktop.ts`, `audioWeb/`, `phoneAudio/`). `features/recordings/appRecorder.ts` replaced
all three, and older notes in this folder that name them describe that code. What they promised was checked against the
recorder people use before they went: `__tests__/recordingsLive/`, `meetingsCaptureWeb/` and `meetingsDesktop/` drive it.
Two of their rules were replaced, not lost: a send that falls behind keeps its clip on the device instead of dropping
it, and a second Record on the same meeting is refused instead of ignored.

### What the recorder says about words that do not come

One line at a time, and it goes when it stops being true, or when the recording is paused or ends. A clip the cloud did not take says it is kept and will be sent
later, only where that is true: never without the person's yes to the cloud, and never in the signed-out demo. A pause
says nothing, because a line per pause teaches people to ignore the line that matters; 20 seconds of it does. Neither
takes the place of "Something else took the microphone", which stays until it is back. The words are in
`features/recordings/messages.ts`, held by `recordingsLive/web.test.ts`.
