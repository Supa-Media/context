# Local speech on Mac and iPhone

The meeting page uses Apple Speech first when the installed native host reports on-device recognition for the current locale. The shared implementation is MeetingSpeech.swift in the iOS Expo module. The Tauri recorder links it on macOS. The host checks for the speech usage description before advertising support. A probe never asks for access. Record requests Apple speech permission and the recorder still needs microphone permission.

Both apps collect three-second PCM slices and submit them with requiresOnDeviceRecognition enabled. Stop flushes a shorter final slice. The text that appears is final for that slice. Latency includes recording the slice and running recognition. Independent slices may split words. Test accuracy across boundaries and throughput with both Mac channels active.

## Connection and fallback

A local Record press in the Mac page needs no machine grant. The page uses the signed-in editor writer for the resulting note, including offline persistence. The blocklist still applies. Menu-bar and automatic capture retain the machine settings gate. The older Electron shell does not advertise local recognition.

When local recognition is unavailable at setup, the existing cloud path requires consent and, on desktop, a machine connection. A permission refusal during startup stops that attempt. Check permissions and reopen the app to refresh capabilities. Recognition errors during local capture keep pending audio local. An iPhone spool entry uses the localwav extension and the Mac stores the choice in its meeting metadata. Neither retry should upload those bytes. Text sync and remote summarization remain separate from speech recognition.

## Release verification

Both hosts need new native builds and the updated console. Check a signed Mac and physical iPhone in airplane mode before promotion. Test an installed language, an unsupported locale, denied permission, loss of the model, a call interruption and a locked phone. Verify speech from both sides of a Mac call and the last phrase before Stop. Check that a reconnect syncs the transcript without audio requests.

A crash can lose an unfinished slice. On Mac an emitted segment and its page write are separate operations. Closing the page during delivery or while local recognition is stalled needs special attention. Native emission does not confirm durable storage in the page.
