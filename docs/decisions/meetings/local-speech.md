# Local speech on Mac and iPhone

The meeting page uses Apple Speech first when the installed native host reports on-device recognition for the current locale. The shared implementation is `packages/recordings/ios/MeetingSpeech.swift` in the recording SDK. The Tauri recorder links it on macOS. The host checks for the speech usage description before advertising support. A probe never asks for access. Record requests Apple speech permission and the recorder still needs microphone permission.

With Xcode 26 and iOS or macOS 26, the host checks the current locale in the background when the meetings service or Expo module opens. Apple's AssetInventory installs the SpeechTranscriber assets on supported hardware. A capability check can retry after five minutes. There is no microphone request during setup. The OS controls availability and eviction. A first offline launch without an installed model cannot download one.

On Apple silicon Macs from macOS 14, the signed app includes an optional FluidAudio library. Local capture warms the selected Parakeet model after speech authorization. The menu bar offers multilingual v3, English v2 and Apple Speech. The model is downloaded separately and local audio never goes to the model host. The SDK revises each open channel from in-memory checkpoints. These drafts are temporary and cannot acknowledge a clip. A natural pause closes a clip after two seconds, with a ten-second cap when Parakeet is loaded and three seconds otherwise. Dictate keeps Apple partials and refines the final draft with Parakeet on stop.

The phone cuts its PCM into pieces of five to ten seconds, each ending in a pause ([why](#a-phones-pieces-end-in-a-pause)). [Parakeet](#the-phone-runs-the-macs-model) hears them first when it is loaded, then SpeechAnalyzer when its model is ready. Older builds, unsupported devices and analyzer failures use SFSpeechRecognizer with requiresOnDeviceRecognition enabled when available. Stop flushes a shorter final slice. The text that appears is final for that slice. Latency includes recording the slice and running recognition. Test throughput with both Mac channels active.

## A phone's pieces end in a pause

From Dec 29 to 31, 2026 (context#2567) an iPhone cut every three seconds wherever that fell. Each piece became words alone, so words were
split, and the cloud model guessed the language again for every piece: one meeting came back in English, Portuguese,
German, Spanish and Dutch. Measured on a computer with LibriSpeech dev-clean, clean speech passed through a simulated
phone and room (48 seconds or more a speaker; not a real iPhone):

| Words wrong | 3 s pieces | Pieces ending in a pause |
|---|---|---|
| Whisper large v3 turbo, near the phone, 2 speakers | 16% | 6% |
| Parakeet v3, near, 6 speakers | 37% | 3% |
| Parakeet v3, far, in noise, 6 speakers | 35% | 8% |

So the Mac's model alone would not have helped. `packages/recordings/pauseCut.ts` takes the first quarter-second pause
after five seconds, or the quietest spot once ten have passed. Only the sound decides, never when it was looked at,
because recovery must cut where the recorder did (`recordingsPieces.test.ts`). Words now appear after five to ten
seconds, not three.

## The phone runs the Mac's model

Dev2 asked for the Mac's model on the iPhone (Dec 31, 2026). `packages/recordings/ios/Parakeet.swift` runs Parakeet v3
through the engine and commit the Mac pins (`phoneSpeechPlugin.test.js` keeps them and their languages the same).
Recognition order on the phone: Parakeet, then SpeechAnalyzer, then SFSpeechRecognizer. Parakeet answers only when it is
loaded, so a missing model costs quality, never words.

- **The app needs iOS 17**, because the engine does. A framework that asks for more than its app is refused by the App
  Store, so the minimum rises for the whole app. Installed copies on iOS 15 and 16 keep working and keep getting
  updates over the air, but no new versions from the store.
- **An empty answer goes on to Apple.** The model is known to miss some speech, and an empty answer deletes the sound.
- **The files, about 500 MB, come over Wi-Fi only.** Leaving Wi-Fi stops the download, and the next try goes on from
  there. It starts with the first meeting recorded on the phone, never for dictation alone, and only with 1.5 GB free.
  The files are left out of iCloud backups. The request goes to the model's host, as on the Mac; no sound does. The
  engine's own loading calls are not used, because they fetch everything again over any network when a file won't load.
- **Phones with 4 GB of memory or less keep Apple's recognizer** (iPhone 12 and 13, and older), because running out would
  end the recording. Nobody has measured one yet.
- **It leaves memory** three minutes after the last piece, and for five minutes after a memory warning or an answer that
  took over eight seconds. Three loads in a row that fail or end the app, with no answers between, stop it until the
  next app version.
- **It can be turned off without a new app**: `turnVoiceModel(false)` stops it and deletes the files. No app code calls
  it yet, so that takes an update over the air.

`.github/workflows/phone-speech.yml` compiles the whole app for a phone and hears a sentence in a
simulator, by hand and after a merge that touches this. A simulator has no Neural Engine, so speed, memory, heat and a locked screen need a real phone.

## Connection and fallback

A local Record press in the Mac page needs no machine grant. The page uses the signed-in editor writer for the resulting note, including offline persistence. The blocklist still applies. Menu-bar and automatic capture retain the machine settings gate. The older Electron shell does not advertise local recognition.

When local recognition is unavailable at setup, the existing cloud path requires consent and, on desktop, a machine connection. A permission refusal during startup stops that attempt. Check permissions and reopen the app to refresh capabilities. Recognition errors during local capture keep pending audio local. An iPhone spool entry uses the localwav extension and the Mac stores the choice in its meeting metadata. Neither retry should upload those bytes. Text sync and remote summarization remain separate from speech recognition.

## Release verification

Both hosts need new native builds and the updated console. Check a signed Mac and physical iPhone in airplane mode before promotion. Test an installed language, an unsupported locale, denied permission, loss of the model, a call interruption and a locked phone. Verify speech from both sides of a Mac call and the last phrase before Stop. Check that a reconnect syncs the transcript without audio requests.

## Recovery

Mac writes an encrypted snapshot of each open channel on a 100 ms target interval. The complete slice takes precedence over a leftover checkpoint. Launch promotes interrupted snapshots before the retry worker runs. This requires writable storage and the keychain. A blocked recorder thread or an in-flight write can increase the loss window.

On a signed-in iPhone the native module creates a hard link from the continuous WAV to an account-owned meeting directory before recording. The link follows writes even with JavaScript suspended. After each durable slice the app renames the link to record the next index, offset and byte cursor. Startup cleanup can unlink the cache name safely. Restore checks ownership, skips active files and uses complete PCM frames from the file size, since a crash can leave a stale WAV header. It checks for a completed slice if the process died before updating the cursor. Clean shutdown removes the link. Audio buffered by the OS before it reaches the file can still be lost. Where linking fails, as in an app from before that module, the newest seconds are copied beside the meeting's pieces every two seconds and again right after each piece, so a crash costs about three at most.

There is one more boundary after recognition. On Mac an emitted segment and its page write are separate operations. Closing the page during delivery or while local recognition is stalled needs special attention. Native emission does not confirm durable storage in the page.

## Shared recording SDK

The recording runtime lives in `@context/recordings`. The public factory is
exported from `@context/sdk`. The phone and web clients share the recognition,
commit and confirmation ordering for live and recovered slices. Keep existing
meeting IDs, segment IDs and file layouts stable for recordings made before
the extraction. New hosts implement the recording contract described in
[the recording package](../../../packages/recordings/README.md).
