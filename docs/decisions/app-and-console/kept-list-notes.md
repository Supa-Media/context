# What the lists read out of the notes is kept between launches

**Decided 2026-12-24.** Code: `apps/mobile/features/offline/mirrorLists.ts`.

## The problem

Home, folder pages and folder lists draw titles, first lines, tags and
properties. The console has no server table of those, so they are read out of
each note on this device's copy (`offline-mirror-and-tree.md`). That reading
was held in memory only. Every launch, and every reload of the Mac app's
window, read and parsed every note on the device before Home could say one
title.

## The decision

What is read is also saved, as one record per clearance and workspace, in the
mirror's own store, in a `lists` slot beside the bodies it was read from. A
launch reads that one record, and then reads only the notes whose etag in the
index differs from the saved line.

## The rules it keeps

- **Clearance.** The record is filed at the clearance whose bodies it was read
  from, and read back only at that clearance. A `team` session never opens the
  `private` record.
- **Clears.** It lives under the mirror's own keys, so sign-out, leaving a
  workspace and "remove downloads" remove it with the notes. A pass that
  finds a clear ran while it was writing removes what it wrote.
- **A note removed.** The store removes the whole record in the same step as
  any note's body (`guardMirror`, `removeBody`), so a note that is sealed,
  deleted or sent back online-only leaves no title on disk even if the app
  closes before a list is read again. The next list read writes the record
  again from what it still holds, without reading the notes.
- **Sealed notes.** A note the index holds encrypted, or without its words, has
  no line in the record. One that becomes so loses its line on the next pass.
- **Staleness.** A saved line is used only while the index names that note at
  that etag. Anything unreadable in the record is treated as nothing kept, and
  the notes are read as before.

## What was not done

- **A column per note in the index.** The index is one JSON string rewritten on
  every change; adding first lines to it makes each of those writes larger.
- **A server table.** That is a different project and would not work offline.

## Not measured

The saving on a real device with a large workspace has not been measured. In
tests, a second launch reads no note bodies at all.
