# Tex's notes live in Durable Objects, not the bucket

Decided by the owner, 2026-10-31: a person's Tex notes and each group chat's memory are kept in Durable Objects, one per personal workspace and one per group chat, and the file tree marks them as living there rather than in a bucket. The owner decided on 2026-11-02 that a person's Tex shares its workspace's object, and on 2026-11-28 where the code lives.

## What it is

Tex's own notes (its chats and transcripts, about-me, the jobs list, routines, dreams, handbacks, style, a group chat's memory) keep their text in a Durable Object. A person's are in their personal workspace's own object, and each group chat's in an object of its own. Each note still has its row in the file tree, with its id for a file name, as every note does. The row is marked as living in the object, so the app shows it, search finds it, other AI clients read and edit it, and Download as folders includes it, through the same paths as any note.

The mark is the row's key: `tex/<owner>/notes/<noteId>.md`, where the owner is `person:<workspaceId>` or `chat:<chatId>`. Every store routes a key of that form to its owner's object, so whatever holds a row's key reaches the right place without knowing about Tex. A key naming another workspace's owner is refused. With no way to reach the object, the key is refused rather than looked for in the bucket.

Notes Tex writes for the person (a packing list, a meeting's notes) are ordinary notes in their bucket.

The control plane reaches the objects only through the gateway's door, with the gateway secret plus a five-minute ticket signed for one workspace's own objects ([signed tickets](../storage-and-credentials/credential-basics.md)). The secret alone opens nothing.

## One object for a person's workspace and their Tex

A person's Tex (its notes and records, its one-to-one ledger, its page sockets and its routine alarms) lives in their personal workspace's object. Its notes sit in tables of their own, never among the workspace's own notes, so no workspace read, listing, fact or copy check sees them. A call for a person's Tex names its owner, and the object answers only that one person; it refuses every call made for another owner.

**What a reversal would cost:** a person's turn calls two objects again, and the 10 GB ceiling of one object is shared by the workspace's notes and its Tex, so a heavy Tex user reaches it sooner.

## The non-negotiables

- **#1**: a note body lives in the workspace's object (or its bucket, until switched over), except a note whose row says it lives in Tex's store. Leaving still takes everything: export reads these as it reads any note.
- **#2**: the account that holds customer data also holds these objects, beside the buckets. Still nothing of ours.
- **#3**: these notes are plain Markdown through every read and export.

## Which object a turn may reach

A store is built with the one object key its session carries, so a person's turn reaches no chat's object and one chat's turn reaches no other's. A person reading a chat's home from an AI client or the app reaches that chat's object only when the control plane says that home is in the workspace they read. Which notes they see is still each row's access. See [chat-homes](./chat-homes.md).

## Wiped with what owns them

A person's object is wiped when their personal workspace is deleted with their account. A group chat's is wiped when the chat ends. Unlinking a phone wipes nothing: the notes are rows in the person's own workspace, still read, searched and exported like any note, and an unlink is texted from the phone, so whoever holds the number could send it. Cloudflare encrypts Durable Object storage at rest. The object decides no access; the gateway has already checked who is asking before it calls.

## Stores move to Tex's own objects (Dev2, 2026-12-30)

Dev2: "migrate everything to stay in tex". A group chat's store moves out of the object described above and into the one
in Tex's Worker that runs the chat, so a reply reads its history without leaving the object. Staff chats go first. A
person's Tex notes follow ("move everything", Dev2, 2026-12-31): the next section.

- **The way in stays.** Every reader names an owner (`chat:<key>`). A store that was handed over passes each call on to the chat's object, so the app, search, Download as folders, the thread closer and a wipe need no change.
- **Nothing is final until the copy is proved.** From `hand_out` the store holds writes back, still reads out its notes and ledger, and waits 30 seconds at most. The copy is compared entry by entry, and only `hand_done` switches; the held writes then land in the new home. A failed or late copy changes nothing and they land here. Each try has its own name, so a late end never settles a newer try. A store with a routine running, or a gateway that can't reach the chat's object, hands nothing over.
- **The old copy stays**, read by nothing, until the chat's store is wiped or Dev2 says to delete it.
- **Who may ask:** the chat's own grant, for that one chat, with write scope, on production's binding. Tex's flag (`TEX_CHATS_IN_TEX`) says which chats move: staff's first, then every group (Dev2, 2026-12-30). Whether a row may be read is still decided here, before any call.

What a simplification costs: with no time limit, a copy that stops half way leaves a chat that can't write. With no refusal of a late `hand_done`, two stores each take part of the history. With writes refused rather than held, a line said during the copy is lost: the ledger's writer drops what is refused. Tests: `apps/mcp/test/texStoreHand.test.mjs`.

## A person's Tex moves too, and their workspace's object keeps a list for search (Dev2, 2026-12-31)

Dev2: "move everything". It replaces the 2026-11-02 decision above for each person whose Tex has moved. The Tex object that
runs the person's chat takes the store the way a group's is taken. Nobody's moves until Tex asks for it.

- **The rows stay.** The workspace's object still holds each Tex note's row, so who may see one is decided there as before, and every call still comes in there and is passed on.
- **It keeps a list, not the text** (`tex_away`): each note's key, etag, size and whether it is encrypted. Search uses it to learn what changed and who may see a result, and asks Tex for the text of a note it has to read again.
- **A write marks its note first.** The note's etag is blanked before the write is passed on and set from the answer. If the answer is lost, the note is in no result under its old text until it has been read again. Writes to one note go one at a time.
- **Only where the search copy serves** (`CONTEXT_SEARCH_SPLIT_SERVE = "on"`): the older indexes read the text beside them. Once a person has moved, those let go of every Tex note and never read the copy left here, so where they answer instead (a search copy too far behind) Tex notes are missing, never old.
- **The old copy stays** in the workspace's object, read by nothing, until the person's Tex is wiped or Dev2 says to delete it. A wipe empties Tex's copy first, then this one and the list.
- **Who may ask:** the person's own texting grant, with write scope, pinned to the personal workspace they own.

What a simplification costs: with no list, search either loses a person's Tex notes or shows old text. With the etag left alone during a write, a lost answer leaves search serving text that is no longer there. Tests: `apps/mcp/test/texAway.test.mjs`.

## Routine alarms

A routine's time is kept in the object that keeps its notes: one row per routine, with the time it is due and the payload needed to find the run again. The object holds one runtime alarm, armed at the earliest row. When it fires, each due row is handed on, and a row that ran is removed.

The control plane's due list stays the source of truth, and the once-a-minute cron stays as the backstop. The alarm only makes a run happen on time. A claim hands each run out once, so the alarm and the cron cannot both run it. The object never holds a grant or any other credential: the run's Worker fetches the run and its token from the control plane. The alarm reaches the Worker through a named entrypoint on a service binding, which has no HTTP route.

## Tex's own live state is not here

Tex's chats, its background jobs and its credit records are Tex's own state, and run in Tex's own Worker. Context's `TexStore` holds only Tex's notes, because notes are notes (non-negotiable 1).

## Where the code lives

The store's Durable Object classes, their engine and their answering side live in `apps/mcp/src/texStore/`, bound in `apps/mcp/wrangler.toml`. Tex reaches them only through a client over the `@supa-media/tex-contract` package, and Tex's code lives in its own repository, so it cannot import the store's modules.

**What a reversal would cost:** Tex's state goes back to many bucket reads per turn, which is what made a greeting take a minute before the warm copy.

Tests: `apps/mcp/test/texStore.test.mjs`, `apps/mcp/test/texAlarms.test.mjs`.

## Staff close a group chat's thread through one narrow path (2026-12-01, Billy and Seyi)

_Removed 2026-12-31 with its workflow. Tex finishes its own threads, and there is still no ad hoc
production access to a chat's object._

## A page load reads a bounded part of the chat log (2026-12-25)

A person's Tex shares its workspace's object, which has 128 MB for everything. On 2026-12-25 an open Tex page kept
one such object running out of memory and restarting. Each load read the chat log several times: a rare kind of entry
(an email check, a `members` step) walked the whole log, and up to 2,000 entries were loaded with their tool results
before those were dropped. The restart closed the page's socket, the page came back after half a second, and loaded
again. In a made-up log of 3,000 turns with 100 KB tool results, one load held about 300 million characters.

- One kind of entry, and one step's name, are read from their own indexes (`ledger_by_kind`, `ledger_by_step`).
- A slim read's leaving out happens in SQLite, a row at a time, never in JavaScript after loading.
- The chat's history file is loaded 25 entries at a time and stops once it is full; the Pages list leaves results out.
- Tex's statements in a workspace object run on its counted SQL, so its `cost` points name what Tex read.
- The page's socket waits longer after each connection that drops within a minute, up to 30 seconds.

What a simplification costs: any one of the first two put back lets a long chat take its whole workspace down. Tests:
`apps/mcp/test/texPageLoad.workerd.test.mjs` (rows and characters, on the Workers runtime), `texLedger.test.mjs`,
`texMerge.test.mjs` and `apps/mobile/__tests__/texPage.test.ts`.
