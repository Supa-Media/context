# Captured prompt words show only in a developer's `tex_dev` read (2026-12-24)

To debug a turn, Tex can keep the whole prompt of a developer's own one-to-one turn for 30 days. The words sit on the turn's `reply` entry in the chat's ledger, in `timing.rounds[].capture` as `{ until, words, over? }`, up to 96,000 characters a turn. Privacy & Security allowed it on 2026-12-16 for the chat's own ledger only.

**Two reads show them, and only until their date:** `tex_ledger` (the session's own chat) and `tex_lab_ledger` (a chat its people shared with developers), which only Tex's own code calls, for `tex_dev` with `full: true`. After `until`, or with no date, they answer the capture with no words.

**Every other read that hands back whole entries leaves the capture out**, in date or not: the person's history file and a group chat's, the Tex page, Download as folders, and what the gateway hands Tex's Worker to render or replay.

**A history page is never a dead end.** A page holds 60,000 characters. When the newest entry alone is longer, the page is empty, `view.tooLong` names that entry, and `view.before` pages past it.

**Not built yet:** leaving expired words out of a read does not delete them. The stored rows need a sweep, live by January 15, 2027, before the first capture is 30 days old.

**What a simplification would cost:** a reader that takes the ledger as it is shows words past their 30 days, and a history file with one capture in it answers no entries at all. Test: `apps/mcp/test/capturedPrompt.test.mjs`. A new reader of whole entries adds its row there.
