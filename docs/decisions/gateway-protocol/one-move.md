# Gateway protocol: one move for notes and folders, one or many

Decided by Dev, 2026-12-13. `manage` action `move` moves notes and folders, one
or up to 100 mixed in one call (`args.moves`). `move_many` (notes only) and
`move_folder` (one folder) keep answering for clients that learned them.

Why: Tex archived 29 finished project folders with 29 `move_folder` calls, one
model step each, and took two and a half minutes for something every folder
move already does in about a second (a keyed folder moves as row changes,
nothing copied). Dev: "why not one unified tool, move folders and notes, and
whatever in one go".

How it works (`apps/mcp/src/tools/v2/moveItems.js`): `move` stays carried by
`move_note`, whose schema now takes `moves`, a folder source, `kind` and
`dry_run`, so every client and Tex's guards keep one carrier name. One note
moved for real runs as `move_note` always did. A list, a folder or a dry run is
fanned out in `callToolForSession`: each item goes back through it as the
ordinary call it stands for, the notes as one `move_notes` and each folder as
one `move_folder`, and those inner calls are never fanned out again. Every gate
(scope, argument validation, egress and widening, bots-folder and
built-in-folder refusals, audit, a group chat's home-only check, which reads
`move_note`'s `moves` too) sees ordinary moves, as `save_many` does for saves.
A list is checked whole first by dry runs; if anything cannot move, nothing
moves. Then the notes move as one all-or-none batch and the folders one at a
time, in order, never together. A path ending in `.md` is a note, a last part
with another extension is a file (moved on its own, not in a list), and
anything else a folder; `kind` says which when the name cannot.

What a simplification would cost: running a list straight in the move
handlers skips the per-item gates, and a read-only grant would move
folders; `apps/mcp/test/bulkMove.test.mjs` fails. Moving folders concurrently
races link rewrites in a note two moves both touch. The folders of a list
now move as one storage transaction where the workspace's object takes them
(SUPA-220, below).

Folders in one transaction (Dev, 2026-12-13, SUPA-220): after every folder's
`move_folder` dry run passes, the fan-out asks `move_folders`, a name never
listed and refused to any caller but the fan-out itself (`folderBatch`, set
only in `callToolForSession`), which hands the list to the object's
`ws.write.moveMany` (`storage-and-credentials/object-row-writes.md`): all or
nothing, judged again as the caller inside the transaction, one round of
bookkeeping. A workspace not on its object, or a list the object leaves to the
control plane, answers `batched: false` and the folders move one at a time as
above. Letting a client call `move_folders` would skip the per-folder gates the
dry runs stand for; `bulkMove.test.mjs` fails.

After QA (Bug Basher, t_o45j, 2026-12-14): a batch call that throws is never
walked one at a time, because it may have thrown after the object committed;
the old walk then answered "not found" for every folder and wrote no
forwarding rows, so old links broke. It answers "could not confirm; re-read
the sources before retrying" (`objectMove.js` `UNCONFIRMED_BATCH`). A mixed
list is two transactions, notes then folders; when the folder batch is refused
after the notes moved, its lines say so rather than "nothing was moved". An
item the object answers with no destination gets no forwarding row. Returning
`null` on a throw, or answering the folder refusal as is, fails
`objectMoveBatch.test.mjs` and `bulkMove.test.mjs`.
