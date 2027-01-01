# Signals between apps

A signal says something happened to a note. An app lists the signals it sends
in `emits` in its manifest. Another app can name one in `listens` without
either app calling the other. Both need `notes.read`. A sender that renames a
signal keeps its old names in `was` so existing listeners still hear it.

**Keep the words in the note.** The sender calls
`host.events.emit(type, {about, data, key})`. The `about` and `data` fields
carry only note IDs, never titles, paths or a person's words. A signal grants
no access. Before showing anything, even that a note exists, the listener
must check whether the reader can open each note it mentions.

**Save together, deliver later.** The workspace object records the signal
and who should hear it in one transaction. If the save rolls back, so does
the signal. The object's alarm calls each listener's `heard(event)` after the
save so a slow or failing listener cannot hold up the writer. Each listener
gets its own retries. Turning an app off ends its pending deliveries.

**Recognize repeats.** The object keeps each signal type and sender's key
for 30 days so a repeated save can reuse the key. A crash can still happen
after a listener has acted and before the object records success. The same
signal can then arrive twice. Use `event.id` to recognize work already done.

`scripts/sdkSignals.test.mjs` checks the manifest promises.
`apps/mcp/test/objectSignals.test.mjs` checks delivery, retries and restarts
in the [workspace object](./gateway-app-folders.md).
