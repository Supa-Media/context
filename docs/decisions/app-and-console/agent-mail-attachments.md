# What an Agent Mail reply carries besides words (SUPA-290, 2026-12-23)

Dev asked for three things: to pick words out of a message and answer them, to paste or attach pictures and files, and
to dictate.

## A message stays one piece of Markdown

A reply's quotes and files are chips over the words while it is written, and one Markdown text when it is sent
(`agentMail/data/compose.ts`): each quote as `> its words` with the note written on it under it, then the message, then
one `![[name|what the person called it]]` line a file. So a bot reads the quote with its note, nothing about mail's
format or its 4,000 characters changed, and a message from before draws as it did. A list shows a message by its own
first words, past what it quotes and attaches (`excerptOf`).

Structured fields beside the text were the other way. Every reader of mail (the rows, the note, the bots' own reads,
Tex's copy) would have had to learn them, and a note edited by hand could lose them.

## A file has no visibility of its own

A file goes to the pictures' opaque store, named from its bytes (`file-<hash>.pdf`), and opens only through a note its
reader may see that names it: `openEmbedded` in `tools/readImage.js`, the one gate for pictures and files, for the app
and for bots. A path in the tree would have needed a folder, and that folder's visibility would have been a second
answer to "who may see this", free to disagree with the mail's.

- `POST /files/attachment` stores and opens (`live/attachmentRoute.js`). The app's own client only, for a person who may
  write. Every refusal to open is the same answer.
- The bytes decide what a file is. A kind is kept only where a bot can read its words: PDF, Word, Excel, OpenDocument,
  CSV, TSV and plain text. Markdown and JSON are kept as `.txt`, so an attached `notes.md` is never taken for a note.
  Anything else is refused with "Save it as a PDF". SVG is never stored.
- Only a picture is served as what it is. A file is a download (`application/octet-stream`, `nosniff`).
- A bot opens either with `fetch <note>` and `args { image: "<name>" }`, and gets a file's words marked as a quotation.
  A read of the mail lists the names and says how (`attachedLine`).

A file whose message was never sent stays in the store unnamed, where nothing can open it, as a pasted picture does.

## Where it works

Selecting, attaching and dictating are the browser's and the desktop app's. The phone app draws quotes and pictures;
it has the keyboard's own microphone, no selection to read, and no attach key yet.

Tests: `apps/mcp/test/attachmentRoute.test.mjs` fails if a file opens past the gate, and
`apps/mobile/__tests__/agentMail/carries.test.ts` fails if a message goes without its file or a quote takes in the next
message.
